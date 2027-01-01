-- Public reservation links only show terms. The old opt-in endpoint is retired.
drop function if exists village.request_return_offer(text,text);
-- Return only the terms on a signed reservation. A preview has no monetary value.
create or replace function village.return_offer_for_booking(p_trade text) returns jsonb
language sql stable security invoker set search_path='' as $$
  with target as (
    select r.*, c.rental_count, c.milestones, c.legacy_count, c.history, village.customer_summary(c) card,
      t.contract_status,t.amount
    from village.customer_rentals r join village.customer_profiles c using(subject)
      join village.trades t using(trade_id)
    where r.trade_id=p_trade and village.customer_key(t.customer_name,t.customer_phone)=r.subject
  ), offer as (
    select jsonb_build_object('state',b->>'state','rate',b->'rate','min',b->'min','cap',b->'cap','until',b->'until') details
    from target r cross join lateral jsonb_array_elements(r.card->'benefits') b
    where (r.card->>'missed')::boolean is false
      and b->>'state' in ('available','applying','applied') and b->>'n'='1' and (b->>'state'='available' or b->>'trade'=p_trade or r.milestones->0->>'source'=p_trade)
    union all
    select jsonb_build_object('state','preview','rate',10,'min',0,'cap',20000,'until',null)
    from target r where r.rental_count=0 and not r.history and r.legacy_count=0 and r.amount>0
      and (r.card->>'missed')::boolean is false and r.contract_status in ('예약','반출')
      and r.returned is null and r.scheduled>=timestamptz '2027-01-01 00:00+09'
      and not exists(select from village.customer_rentals x where x.subject=r.subject and x.trade_id<>p_trade
        and (x.visit_day is not null or (x.scheduled,x.trade_id)<(r.scheduled,r.trade_id)))
  )
  select details from offer limit 1
$$;
revoke all on function village.return_offer_for_booking(text) from public,anon,authenticated;
grant execute on function village.return_offer_for_booking(text) to service_role;

-- Reuse the unique subject, mobile and source-booking keys for both transports.
-- No historical consent rows are treated as authorization for automatic sends.
alter table village.return_offer_requests drop constraint return_offer_requests_state_check;
alter table village.return_offer_requests alter column state set default 'queued',
  add column route_reason text,
  add column room_key text,
  add column channel_at timestamptz,
  add column last_check timestamptz,
  add column dispatch_id uuid default gen_random_uuid() not null unique,
  add constraint return_offer_requests_state_check check(state in
    ('requested','queued','sending','delivered','failed','unknown','void',
     'channel_ready','channel_sending','channel_delivered','held','blocked'));
alter table village.return_offer_gate add column template_state text not null default 'unknown'
  check(template_state in ('pending','approved','rejected','unknown'));
update village.return_offer_gate set enabled=false,code=null,checked_at=null;
grant update(template_state) on village.return_offer_gate to service_role;
create index return_offer_pending on village.return_offer_requests(state,requested_at);

-- This view has no user parameters. Read just the current earned first-rental
-- projection and reconcile the exact source and payment before either send.
create view village.return_offer_audience with (security_invoker=true) as
select r.subject,r.mobile_key,r.trade_id,mobile.phone,t.customer_name,
       (c.milestones->0->>'until')::date as expires,t.return_done_at
from village.customer_profiles c join village.customer_rentals r
  on r.subject=c.subject and r.trade_id=c.milestones->0->>'source'
join village.trades t using(trade_id)
join village.payment_account_balances a using(trade_id)
cross join lateral (select village.rental_mobile(t.customer_phone) as phone) mobile
where c.milestones<>'[]'::jsonb and c.rental_count=1 and c.legacy_count=0
  and (c.milestones->0) @> '{"rate":10,"n":1,"cap":20000}'
  and r.completed and r.proof is not null and r.returned>=date '2027-01-01'
  and t.return_done and t.return_done_at>=timestamptz '2027-01-01 00:00+09' and t.return_done_at<=now()
  and t.contract_status<>'취소' and t.deposit_status='입금완료' and t.amount>0
  and a.billed_amount=t.amount and a.paid_amount>=a.billed_amount and a.balance=0
  and a.status='입금완료' and a.review_required is false and a.needs_projection is false
  and t.trade_id ~ '^[0-9]{6}-[0-9]{3}$' and t.customer_name !~* '테스트|test|가상고객'
  and concat_ws(' ',t.note_checkout,t.note_checkin) !~ '(수신|광고|연락|메시지|메세지|카톡|혜택|알림톡)\s*(차단|거부|금지|제외|중지|중단|취소|하지\s*마)'
  and mobile.phone is not null and c.mobile_key=r.mobile_key
  and village.customer_key(t.customer_name,t.customer_phone)=r.subject
  and village.customer_mobile_key(t.customer_phone)=r.mobile_key
  and village.return_offer_for_booking(r.trade_id) @> '{"state":"available"}'
  and not exists(select from village.customer_redemptions d where d.subject=r.subject and d.state in ('applying','applied'));
revoke all on village.return_offer_audience from public,anon,authenticated;
grant select on village.return_offer_audience to service_role;

-- Only the local worker can run this. Never infer a rejection from a missing
-- template, failed HTTP request or missing receipt. Pending stays queued.
create function village.offer_delivery_hours() returns boolean language sql stable
security invoker set search_path='' as $$
  select (now() at time zone 'Asia/Seoul')::time >= time '09:00'
     and (now() at time zone 'Asia/Seoul')::time < time '20:00'
$$;
create or replace function village.next_return_offer_notice(p_code text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  q village.return_offer_requests;
  gate village.return_offer_gate;
  target village.return_offer_audience;
  current_mobile text;
  action text;
begin
  select * into strict gate from village.return_offer_gate where singleton;
  if gate.enabled then
    insert into village.return_offer_requests(subject,mobile_key,trade_id,expires,state)
      select subject,mobile_key,trade_id,expires,'queued' from village.return_offer_audience
      on conflict do nothing;
  end if;
  -- Even when paused, reconcile an existing attempt without sending again.
  select * into q from village.return_offer_requests
    where state='sending' and attempted_at<now()-interval '45 seconds'
      and (last_check is null or last_check<now()-interval '45 seconds')
    order by last_check nulls first,attempted_at limit 1 for update skip locked;
  if found then
    select village.rental_mobile(t.customer_phone) into current_mobile from village.trades t
      where t.trade_id=q.trade_id and village.customer_key(t.customer_name,t.customer_phone)=q.subject
        and village.customer_mobile_key(t.customer_phone)=q.mobile_key;
    if current_mobile is null or q.attempted_at<now()-interval '24 hours' then
      update village.return_offer_requests set state='unknown',finished_at=now() where subject=q.subject;
      return null;
    end if;
    update village.return_offer_requests set last_check=now() where subject=q.subject;
    action:='status';
  else
    if not gate.enabled or not village.offer_delivery_hours() then return null; end if;
    update village.return_offer_requests set state='void',finished_at=now()
      where state in ('queued','channel_ready') and expires<(now() at time zone 'Asia/Seoul')::date;
    if gate.checked_at is null or gate.checked_at < now()-interval '15 minutes' then return null; end if;
    if gate.template_state='rejected' and gate.code='027010000030' then
      update village.return_offer_requests set state='channel_ready',route_reason='template_rejected'
        where state='queued';
      return null;
    end if;
    if gate.template_state<>'approved' or gate.code is distinct from '027010000030' or p_code is distinct from gate.code then
      return null;
    end if;
    select j.* into q from village.return_offer_requests j
      join village.return_offer_audience a using(subject,mobile_key,trade_id,expires)
      where (j.state='queued' or (j.state='channel_ready' and j.route_reason='template_rejected'))
        and a.return_done_at<=now()-interval '2 minutes'
      order by j.requested_at limit 1 for update of j skip locked;
    if not found then return null; end if;
    select * into target from village.return_offer_audience a where a.subject=q.subject and a.mobile_key=q.mobile_key
      and a.trade_id=q.trade_id and a.expires=q.expires;
    if not found then return null; end if;
    update village.return_offer_requests set state='sending',attempted_at=now(),code=p_code,route_reason=null
      where subject=q.subject returning * into q;
    current_mobile:=target.phone;
    action:='send';
  end if;
  return jsonb_build_object('op',action,'trade',q.trade_id,'phone',current_mobile,'until',q.expires,
    'code',q.code,'request','VO1-'||q.trade_id,'receipt',q.receipt,'kind','revisit');
end $$;

-- The fallback agent receives a job only for the rejected template or a
-- verified per-recipient non-delivery. A sending/unknown ATS never qualifies.
create view village.return_offer_channel_jobs with (security_invoker=true) as
select j.dispatch_id,j.trade_id,j.route_reason,j.expires,a.customer_name,a.phone
from village.return_offer_requests j join village.return_offer_audience a using(subject,mobile_key,trade_id,expires)
cross join village.return_offer_gate g
where g.enabled and j.state='channel_ready' and village.offer_delivery_hours()
  and a.return_done_at<=now()-interval '2 minutes'
  and ((j.route_reason='template_rejected' and g.template_state='rejected'
        and g.code='027010000030' and g.checked_at>=now()-interval '15 minutes'
        and j.attempted_at is null and j.receipt is null)
    or (j.route_reason='delivery_failed' and j.code='027010000030' and j.attempted_at is not null));

create function village.claim_return_offer_channel(p_dispatch uuid,p_room text) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
  if p_room is null or p_room !~ '^chat:[0-9]{5,26}$' then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_room,371));
  if exists(select from village.return_offer_requests where room_key=p_room) then return false; end if;
  update village.return_offer_requests j
    set state='channel_sending',room_key=p_room,channel_at=now()
    where j.dispatch_id=p_dispatch and j.state='channel_ready'
      and exists(select from village.return_offer_channel_jobs v where v.dispatch_id=p_dispatch);
  return found;
end $$;
revoke all on village.return_offer_channel_jobs from public,anon,authenticated;
grant select on village.return_offer_channel_jobs to service_role;
revoke all on function village.next_return_offer_notice(text),village.offer_delivery_hours(),
  village.claim_return_offer_channel(uuid,text) from public,anon,authenticated;
grant execute on function village.next_return_offer_notice(text),village.offer_delivery_hours(),
  village.claim_return_offer_channel(uuid,text) to service_role;
