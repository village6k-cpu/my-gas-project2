-- Return only the terms on a signed reservation. A preview has no monetary value.
create or replace function village.return_offer_for_booking(p_trade text) returns jsonb
language sql stable security invoker set search_path='' as $$
  with target as (
    select r.*, c.rental_count, c.milestones, c.legacy_count, c.history, village.customer_summary(c) card,
      t.contract_status,t.amount,t.deposit_status
    from village.customer_rentals r join village.customer_profiles c using(subject)
      join village.trades t using(trade_id)
    where r.trade_id=p_trade and village.customer_key(t.customer_name,t.customer_phone)=r.subject
  ), offer as (
    select r.subject, r.mobile_key,
      (r.milestones->0->>'source'=p_trade and r.completed and r.returned is not null
        and r.proof is not null and r.amount>0 and r.deposit_status='입금완료') as source,
      jsonb_build_object('state',b->>'state','rate',b->'rate','min',b->'min','cap',b->'cap','until',b->'until') details
    from target r cross join lateral jsonb_array_elements(r.card->'benefits') b
    where (r.card->>'missed')::boolean is false
      and b->>'state' in ('available','applying','applied') and b->>'n'='1' and (b->>'state'='available' or b->>'trade'=p_trade or r.milestones->0->>'source'=p_trade)
    union all
    select r.subject, r.mobile_key,false, jsonb_build_object('state','preview','rate',10,'min',0,'cap',20000,'until',null)
    from target r where r.rental_count=0 and not r.history and r.legacy_count=0 and r.amount>0
      and (r.card->>'missed')::boolean is false and r.contract_status in ('예약','반출')
      and r.returned is null and r.scheduled>=timestamptz '2027-01-01 00:00+09'
      and not exists(select from village.customer_rentals x where x.subject=r.subject and x.trade_id<>p_trade
        and (x.visit_day is not null or (x.scheduled,x.trade_id)<(r.scheduled,r.trade_id)))
  )
  select details||jsonb_build_object('notice', case
      when source is not true or details->>'state'<>'available' then null
      when q.trade_id=p_trade and q.state in ('requested','sending','delivered') then q.state
      when q.subject is null and p_trade ~ '^[0-9]{6}-[0-9]{3}$'
        and exists(select from village.return_offer_gate where enabled and code is not null and checked_at>now()-interval '15 minutes')
        then 'optional' end)
    from offer o left join village.return_offer_requests q on o.subject=q.subject or o.mobile_key=q.mobile_key
    limit 1
$$;

-- Recheck the source booking, entitlement and registered mobile in the same
-- statement as the insert. No POST can turn a preview into an opt-in.
create or replace function village.request_return_offer(p_trade text,p_mobile text) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
  insert into village.return_offer_requests(subject,mobile_key,trade_id)
    select r.subject,r.mobile_key,r.trade_id from village.customer_rentals r
    where r.trade_id=p_trade and p_mobile ~ '^010[0-9]{8}$'
      and r.mobile_key=village.customer_mobile_key(p_mobile)
      and village.return_offer_for_booking(p_trade) @> '{"state":"available","notice":"optional"}'::jsonb
    on conflict do nothing;
  return found;
end $$;

revoke all on function village.return_offer_for_booking(text),village.request_return_offer(text,text)
  from public,anon,authenticated;
grant execute on function village.return_offer_for_booking(text),village.request_return_offer(text,text)
  to service_role;
