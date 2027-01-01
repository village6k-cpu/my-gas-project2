-- Retain paid count and verification history without repeated coupons.
create or replace function village.refresh_customer(p_key bytea) returns void language plpgsql
security invoker set search_path='' as $$
declare
  m bytea;
  issue timestamptz;
  recent jsonb;
begin
  if p_key is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(encode(p_key,'hex'),1239));
  select mobile_key into m from (
    select mobile_key from village.customer_rentals where subject=p_key
    union all select mobile_key from village.pickup_history where subject=p_key
  ) a limit 1;
  if m is null then
    delete from village.customer_profiles where subject=p_key;
    return;
  end if;
  select max(opened_at) into issue from village.pickup_identity_alerts where subject=p_key;
  select proof into recent from village.customer_rentals where subject=p_key and proof is not null
    order by (proof->>'at')::timestamptz desc limit 1;
  with archive as (
    select h.source_ref, h.rental_day, h.legacy_count
    from village.pickup_history h left join village.trades t on t.trade_id=h.source_ref
    where h.subject=p_key and (t.trade_id is null or
      (t.contract_status<>'취소' and village.customer_key(t.customer_name,t.customer_phone)=p_key
       and (t.checkout_at at time zone 'Asia/Seoul')::date=h.rental_day))
  ), activity as (
    select r.trade_id as id, r.visit_day as d,r.observed,r.returned as finished, r.completed as counted,
      case when r.eligible then r.scheduled end as prior, r.proof
    from village.customer_rentals r where r.subject=p_key
    union all
    select source_ref,rental_day,false,null,true,rental_day::timestamp at time zone 'Asia/Seoul',null
      from archive where source_ref<>'visits' and not exists(
        select 1 from village.customer_rentals r where r.trade_id=archive.source_ref and r.visit_day is not null)
  ), totals as (
    select count(distinct id) filter(where counted) n, min(d) as earliest, max(d) as latest, min(prior) as first_at,
      coalesce(jsonb_object_agg(id,proof) filter(where proof is not null),'{}'::jsonb) proofs
    from activity
  ), old as (
    select coalesce(max(legacy_count) filter(where source_ref='visits'),0) n, count(*)>0 has_history from archive
  ), ranked as (
    select r.trade_id as id,r.returned as earned,r.proof is not null as checked
    from village.customer_rentals r join village.trades t using(trade_id)
    where r.subject=p_key and r.completed and t.amount>0 and t.deposit_status='입금완료'
      and r.returned>=date '2027-01-01' and r.visit_day>=date '2027-01-01'
      and r.scheduled>=timestamptz '2027-01-01 00:00+09'
  ), tiers as (
    select count(*)::int points,coalesce(jsonb_agg(jsonb_build_object(
      'n',1,'rate',10,'cap',20000,'earned',earned,'source',id,'min',0,'from',earned,'until',earned+30))
      filter(where checked and earned is not null and (select n from old)=0
        and (select earliest from totals)>=date '2027-01-01' and (select n from totals)=1
        and not exists (select from village.customer_rentals x where x.subject=p_key and x.trade_id<>id
          and x.visit_day is not null)),'[]'::jsonb) as items from ranked
  )
  insert into village.customer_profiles(subject,mobile_key,rental_count,legacy_count,earliest_day,observed,milestones,reward_count,last_day,first_eligible,
    history,incident,proofs,verified)
  select p_key,m,(z.n+old.n)::int,old.n,z.earliest,
    exists(select from activity where d=z.earliest and observed),tiers.items,tiers.points,z.latest,z.first_at,old.has_history,issue,z.proofs,recent
    from totals z cross join old cross join tiers
  on conflict(subject) do update set
    rental_count=excluded.rental_count,legacy_count=excluded.legacy_count,earliest_day=excluded.earliest_day,
    reward_count=excluded.reward_count,observed=excluded.observed,milestones=excluded.milestones,last_day=excluded.last_day,first_eligible=excluded.first_eligible,history=excluded.history,incident=excluded.incident,
    proofs=excluded.proofs,verified=excluded.verified,updated_at=clock_timestamp();
end $$;


do $$ declare k bytea; begin
  for k in select subject from village.customer_profiles where milestones<>'[]'::jsonb
    union select subject from village.customer_rentals where returned>=date '2027-01-01'
  loop perform village.refresh_customer(k); end loop;
end $$;


create or replace function village.customer_summary(p village.customer_profiles) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  doc jsonb:=p.verified;
  today date:=(now() at time zone 'Asia/Seoul')::date;
  benefits jsonb;
begin
  if p.subject is null then return null; end if;
  if exists(select 1 from village.customer_profiles c where c.mobile_key=p.mobile_key and c.subject<>p.subject) then
    return '{"shared":true}'::jsonb;
  end if;
  if p.incident is not null then
    select value into doc from jsonb_each(p.proofs)
    where (value->>'at')::timestamptz>=p.incident and value->>'proof'<>'not_student'
    order by (value->>'at')::timestamptz desc limit 1;
  end if;
  select coalesce(jsonb_agg((b-'source')||jsonb_build_object('state',
      case when r.state in ('applying','applied') then r.state
           when today<(b->>'from')::date then 'later' else 'available' end,'trade',r.trade_id,'final',r.final_amount,'original',r.original_amount)
      order by b->>'until', (b->>'n')::int),'[]'::jsonb)
    into benefits from jsonb_array_elements(p.milestones) b
      left join village.customer_redemptions r on r.subject=p.subject and r.milestone=(b->>'n')::int
      where (today between (b->>'earned')::date and (b->>'until')::date and (p.incident is null or doc is not null))
         or r.state in ('applying','applied');
  -- Preserve the used marker in the staff ledger after a second handover.
  if benefits='[]'::jsonb then
    select coalesce(jsonb_agg(jsonb_build_object('state',r.state,'n',1,'rate',10,'cap',20000,
      'min',0,'trade',r.trade_id,'final',r.final_amount,'original',r.original_amount)),'[]'::jsonb)
    into benefits from village.customer_redemptions r where r.subject=p.subject and r.milestone=1 and r.state in ('applying','applied');
  end if;
  return jsonb_build_object('rentals',p.rental_count,'points',p.reward_count,'undated',p.legacy_count,'earliest',p.earliest_day,
    'observed',p.observed,'last',p.last_day,'proof',doc->>'proof','at',doc->>'at','staff',doc->>'staff',
    'missed',p.incident is not null and doc is null,
    'benefits',benefits);
end $$;

-- Authenticated internal sheet export only. No names, phone numbers or proof details.
create or replace function village.customer_export(p_previous text) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare v text; count_rows int; rows jsonb;
begin
  select count(*),concat(count(*),':',extract(epoch from max(updated_at)),':',(now() at time zone 'Asia/Seoul')::date,
    ':',(select max(extract(epoch from changed_at)) from village.customer_redemptions))
    into count_rows,v from village.customer_profiles;
  if v=p_previous then return jsonb_build_object('unchanged',true,'version',v); end if;
  select jsonb_object_agg(encode(subject,'hex'),village.customer_summary(c)-'staff')
    into rows from village.customer_profiles c;
  return jsonb_build_object('version',v,'count',count_rows,'rows',rows);
end $$;

create or replace function village.customer_card(p_actor uuid,p_trade text,p_name text,p_phone text) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  k bytea:=village.customer_key(p_name,p_phone);
  t village.trades;
  card jsonb;
begin
  if not exists(select from village.dashboard_members d join village.return_staff s on s.auth_id=d.user_id
    where d.user_id=p_actor and s.active) then raise insufficient_privilege; end if;
  if k is null then return '{"shared":true}'::jsonb; end if;
  if p_trade is not null then
    select * into t from village.trades where trade_id=p_trade and contract_status<>'취소'
      and village.customer_key(customer_name,customer_phone)=k;
    if not found then return '{"shared":true}'::jsonb; end if;
  end if;
  select village.customer_summary(c) into card from village.customer_profiles c where subject=k;
  if card is null or card ? 'shared' then return card; end if;
  return card||jsonb_build_object('amount',t.amount,
    'canApply',coalesce(t.contract_status='예약' and not t.setup_done and not t.return_done
      and coalesce(t.deposit_status,'') in ('','미입금') and coalesce(t.issue_status,'')=''
      and coalesce(t.payment_method,'')='' and t.amount>=100 and not coalesce(t.contract_regen_pending,false)
      and nullif(t.contract_url,'') is not null and not exists(select from village.customer_redemptions u where u.trade_id=p_trade),false));
end $$;


-- Lock the exact unpaid contract before contacting the spreadsheet.
-- A second click cannot use the same entitlement or stack another one.
create or replace function village.customer_claim(p_actor uuid,p_trade text,p_name text,p_phone text,p_n int,p_expected bigint)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  k bytea:=village.customer_key(p_name,p_phone);
  t village.trades;
  c village.customer_profiles;
  card jsonb;
  b jsonb;
  r village.customer_redemptions;
  retry boolean:=false;
begin
  select * into strict t from village.trades where trade_id=p_trade for update;
  select * into strict c from village.customer_profiles where subject=k for update;
  card:=village.customer_card(p_actor,p_trade,p_name,p_phone);
  select value into b from jsonb_array_elements(c.milestones) where (value->>'n')::int=p_n and p_n=1;
  select * into r from village.customer_redemptions where subject=k and milestone=p_n for update;
  if not coalesce(card ? 'rentals',false) or b is null or p_expected is null then raise exception 'customer'; end if;
  if r.state='applying' and r.trade_id=p_trade and r.original_amount=p_expected and r.contract=t.contract_url
      and r.changed_at<clock_timestamp()-interval '90 seconds' then
    -- A timed-out write may already have succeeded. Only read back this same order.
    retry:=true;
  else
    if r.state in ('applying','applied') or (card->>'canApply')::boolean is not true
       or p_expected is distinct from t.amount or p_expected<(b->>'min')::int or b->>'source'=p_trade or (card->>'missed')::boolean
       or (t.checkout_at at time zone 'Asia/Seoul')::date < (b->>'earned')::date
       or (now() at time zone 'Asia/Seoul')::date not between (b->>'from')::date and (b->>'until')::date
       or not exists(select from village.payment_account_balances a where a.trade_id=p_trade and a.billed_amount=p_expected
         and a.paid_amount=0 and a.balance=p_expected and not a.review_required and a.status='미입금')
       or exists(select from village.payment_receipt_balances where explicit_trade_id=p_trade and status='active')
    then raise exception 'unavailable'; end if;
    insert into village.customer_redemptions(subject,milestone,source_id,actor,state,trade_id,original_amount,contract)
    values(k,p_n,b->>'source',p_actor,'applying',p_trade,p_expected,t.contract_url)
    on conflict(subject,milestone) do update set state='applying',trade_id=p_trade,source_id=excluded.source_id,
      claim_id=excluded.claim_id,actor=p_actor,changed_at=clock_timestamp(),original_amount=p_expected,contract=excluded.contract
      where village.customer_redemptions.state='available'
    returning * into strict r;
  end if;
  return jsonb_build_object('claim',r.claim_id,'subject',encode(k,'hex'),'trade',p_trade,'amount',p_expected,
     'rate',(b->>'rate')::int,'cap',(b->>'cap')::int,'contract',t.contract_url,'checkOnly',retry);
end $$;

create or replace function village.customer_approve(p_trade text,p_claim uuid,p_amount bigint)
returns boolean language plpgsql security invoker set search_path='' as $$
declare t village.trades; r village.customer_redemptions; expected numeric;
begin
  select * into strict t from village.trades where trade_id=p_trade for update;
  select * into strict r from village.customer_redemptions where trade_id=p_trade and claim_id=p_claim for update;
  if r.state='applied' then return r.final_amount=p_amount; end if;
  if r.state<>'applying' then return false; end if;
  -- Null is only accepted from a server-verified no-write result.
  if p_amount is null then
    update village.customer_redemptions set state='available',trade_id=null,original_amount=null,contract=null,changed_at=clock_timestamp()
      where subject=r.subject and milestone=r.milestone;
    return false;
  end if;
  expected:=greatest(r.original_amount*0.90,r.original_amount-20000);
  if r.milestone<>1 or r.original_amount-p_amount>20000 or abs(p_amount-expected)>10 or p_amount>=r.original_amount
     or village.customer_key(t.customer_name,t.customer_phone) is distinct from r.subject
     or t.contract_url is distinct from r.contract or t.contract_status='취소'
     or t.amount is null or t.amount not in (r.original_amount,p_amount)
     or not exists(select from village.payment_account_balances where trade_id=p_trade and billed_amount=p_amount
       and paid_amount=0 and balance=p_amount and not review_required and status='미입금')
     or exists(select from village.payment_receipt_balances where explicit_trade_id=p_trade and status='active')
  then raise exception 'check_contract'; end if;
  update village.trades set amount=p_amount where trade_id=p_trade and amount=r.original_amount;
  update village.customer_redemptions set state='applied',final_amount=p_amount,changed_at=clock_timestamp()
    where subject=r.subject and milestone=r.milestone;
  return true;
end $$;

revoke all on function village.customer_summary(village.customer_profiles),village.customer_export(text),
  village.customer_card(uuid,text,text,text),village.customer_claim(uuid,text,text,text,int,bigint),
  village.customer_approve(text,uuid,bigint) from public,anon,authenticated;
grant execute on function village.customer_summary(village.customer_profiles),village.customer_export(text),
  village.customer_card(uuid,text,text,text),village.customer_claim(uuid,text,text,text,int,bigint),
  village.customer_approve(text,uuid,bigint) to service_role;

create or replace function village.pickup_identity_state(t village.trades)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  k bytea := village.customer_key(t.customer_name,t.customer_phone);
  p village.customer_profiles;
  shared boolean := true;
  prior boolean := false;
  rev text := village.pickup_revision(t);
  own jsonb;
  summary jsonb;
  student boolean;
begin
  if t.trade_id is null or t.contract_status='취소' then return null; end if;
  select * into p from village.customer_profiles where subject=k;
  if found then
    shared := exists(select 1 from village.customer_profiles c where c.mobile_key=p.mobile_key and c.subject<>k);
    prior := not shared and (
      (p.legacy_count>0 and t.checkout_at>=timestamptz '2027-01-01 00:00+09') or
      coalesce(p.first_eligible<least(t.checkout_at,now()),false));
    own := p.proofs->t.trade_id;
    if own->>'revision' is distinct from rev then own:=null; end if;
  else
    -- A customer with no usable phone can verify this booking only.
    select jsonb_build_object('proof',c.student_proof,'at',c.verified_at,'staff',s.display_name)
      into own from village.pickup_identity_checks c left join village.return_staff s on s.auth_id=c.verified_by
      where c.revision=rev;
  end if;
  student:=p.incident is not null or coalesce(t.discount_type like '%학생%',false);
  if p.incident is not null then
    if (own->>'at')::timestamptz<p.incident or own->>'proof'='not_student' then own:=null; end if;
    if own is null and not shared then
      select v into own from jsonb_each(p.proofs) as x(id,v)
        where (v->>'at')::timestamptz>=p.incident and v->>'proof'<>'not_student'
          and (v->>'scheduled')::timestamptz<=least(t.checkout_at,now())
        order by (v->>'at')::timestamptz desc limit 1;
    end if;
  end if;
  summary:=case when shared then '{}'::jsonb else jsonb_build_object(
    'rentals',p.rental_count,'points',p.reward_count,
    'offer',(select max((value->>'rate')::int) from jsonb_array_elements(village.customer_summary(p)->'benefits')
      where value->>'state'='available' and t.amount >= (value->>'min')::int and coalesce(t.deposit_status,'') in ('','미입금')
        and not exists(select from village.customer_redemptions a where a.trade_id=t.trade_id)),
    'firstDay',case when p.legacy_count=0 then p.earliest_day end,
    'undated',p.legacy_count>0,'lastDay',p.last_day) end;
  if own is not null then
    return summary||jsonb_build_object('status','verified','proof',own->>'proof','at',own->>'at','staff',own->>'staff');
  end if;
  if p.incident is null and (prior or (t.checkout_at<timestamptz '2027-01-01 00:00+09'
      and (t.setup_done or t.contract_status='반출'))) then
    return summary||jsonb_build_object('status','repeat','history',coalesce(p.history,false));
  end if;
  return summary||jsonb_build_object('status','pending','revision',rev,'student',student,
    'missed',p.incident is not null,'uncertain',shared);
end $$;

-- Disabled until the owner opts in and the existing Popbill worker verifies the exact approved template.
create table village.return_offer_gate (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  code text check(code ~ '^[0-9]{12}$'), checked_at timestamptz
);
insert into village.return_offer_gate(singleton) values(true);
create table village.return_offer_requests (
  subject bytea primary key, mobile_key bytea unique not null, trade_id text unique not null,
  requested_at timestamptz not null default now(), state text not null default 'requested'
    check(state in ('requested','sending','delivered','unknown','failed','void')),
  attempted_at timestamptz, expires date, code text, receipt text, finished_at timestamptz
);
alter table village.return_offer_gate enable row level security;
alter table village.return_offer_requests enable row level security;
revoke all on village.return_offer_gate,village.return_offer_requests from public,anon,authenticated,service_role;
grant select,update(code,checked_at) on village.return_offer_gate to service_role;
grant select,insert,update on village.return_offer_requests to service_role;

-- Return only the terms on a signed reservation. A preview has no monetary value.
create function village.return_offer_for_booking(p_trade text) returns jsonb
language sql stable security invoker set search_path='' as $$
  with target as (
    select r.*, c.rental_count, c.milestones, c.legacy_count, c.history, village.customer_summary(c) card,
      t.contract_status,t.amount
    from village.customer_rentals r join village.customer_profiles c using(subject)
      join village.trades t using(trade_id)
    where r.trade_id=p_trade and village.customer_key(t.customer_name,t.customer_phone)=r.subject
  ), offer as (
    select r.subject, r.mobile_key, r.milestones->0->>'source'=p_trade as source,
      jsonb_build_object('state',b->>'state','rate',b->'rate','min',b->'min','cap',b->'cap','until',b->'until') details
    from target r cross join lateral jsonb_array_elements(r.card->'benefits') b
    where (r.card->>'missed')::boolean is false
      and b->>'state' in ('available','applying','applied') and b->>'n'='1' and (b->>'state'='available' or b->>'trade'=p_trade or r.milestones->0->>'source'=p_trade)
    union all
    select r.subject, r.mobile_key,true, jsonb_build_object('state','preview','rate',10,'min',0,'cap',20000,'until',null)
    from target r where r.rental_count=0 and not r.history and r.legacy_count=0 and r.amount>0
      and (r.card->>'missed')::boolean is false and r.contract_status in ('예약','반출')
      and r.returned is null and r.scheduled>=timestamptz '2027-01-01 00:00+09'
      and not exists(select from village.customer_rentals x where x.subject=r.subject and x.trade_id<>p_trade
        and (x.visit_day is not null or (x.scheduled,x.trade_id)<(r.scheduled,r.trade_id)))
  )
  select details||jsonb_build_object('notice', case
      when q.trade_id=p_trade and q.state in ('requested','sending','delivered') then q.state
      when source and q.subject is null and details->>'state' in ('available','preview')
        and exists(select from village.return_offer_gate where enabled and code is not null and checked_at>now()-interval '15 minutes')
        then 'optional' end)
    from offer o left join village.return_offer_requests q on o.subject=q.subject or o.mobile_key=q.mobile_key
    limit 1
$$;

create function village.request_return_offer(p_trade text,p_mobile text) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
  if p_mobile is null or p_mobile !~ '^010[0-9]{8}$' or
     village.return_offer_for_booking(p_trade)->>'notice' is distinct from 'optional' then return false; end if;
  insert into village.return_offer_requests(subject,mobile_key,trade_id)
    select subject,mobile_key,trade_id from village.customer_rentals
    where trade_id=p_trade and mobile_key=village.customer_mobile_key(p_mobile)
    on conflict do nothing;
  return found;
end $$;

-- A claim always precedes the external call. After an ambiguous response, only
-- the original provider request number may be queried, never sent again.
create function village.next_return_offer_notice(p_code text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  q village.return_offer_requests;
  current_mobile text;
  offer jsonb;
  enabled_now boolean;
  action text;
begin
  select enabled and code=p_code and checked_at>now()-interval '15 minutes'
    and (now() at time zone 'Asia/Seoul')::time between time '09:00' and time '19:59'
    into enabled_now from village.return_offer_gate where singleton;
  select j.* into q from village.return_offer_requests j
    where (j.state='sending' and j.attempted_at<now()-interval '45 seconds')
       or (j.state='requested' and enabled_now and (j.requested_at<now()-interval '180 days'
          or not exists(select from village.customer_rentals r where r.trade_id=j.trade_id and r.subject=j.subject)
          or exists(select from village.customer_profiles c where c.subject=j.subject
            and c.milestones->0->>'source'=j.trade_id)))
    order by (j.state='sending'),j.requested_at limit 1 for update skip locked;
  if not found then return null; end if;
  select village.rental_mobile(t.customer_phone) into current_mobile from village.trades t
    where t.trade_id=q.trade_id and village.customer_key(t.customer_name,t.customer_phone)=q.subject
      and village.customer_mobile_key(t.customer_phone)=q.mobile_key and t.customer_name !~* '테스트|test|가상고객';
  if q.state='sending' then
    if current_mobile is null or q.attempted_at<now()-interval '24 hours' then
      update village.return_offer_requests set state='unknown',finished_at=now() where subject=q.subject;
      return null;
    end if;
    action:='status';
  else
    offer:=village.return_offer_for_booking(q.trade_id);
    if current_mobile is null or q.requested_at<now()-interval '180 days'
       or offer->>'state' is distinct from 'available' or offer->>'notice' is distinct from 'requested'
       or not exists(select from village.customer_profiles c where c.subject=q.subject
         and c.milestones->0->>'source'=q.trade_id)
    then
      update village.return_offer_requests set state='void',finished_at=now() where subject=q.subject;
      return null;
    end if;
    update village.return_offer_requests set state='sending',attempted_at=now(),
      code=p_code,expires=(offer->>'until')::date where subject=q.subject returning * into q;
    action:='send';
  end if;
  return jsonb_build_object('op',action,'trade',q.trade_id,'phone',current_mobile,'until',q.expires,
    'code',q.code,'request','VO1-'||q.trade_id,'receipt',q.receipt,'kind','revisit');
end $$;
revoke all on function village.return_offer_for_booking(text),village.request_return_offer(text,text),
  village.next_return_offer_notice(text) from public,anon,authenticated;
grant execute on function village.return_offer_for_booking(text),village.request_return_offer(text,text),
  village.next_return_offer_notice(text) to service_role;
