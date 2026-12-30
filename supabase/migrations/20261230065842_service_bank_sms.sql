-- Short-lived mirror of trusted incoming SMS from the Studio Mac, separate
-- from tax and settlement. Only the local authenticated DB job can populate it.
create unlogged table village.service_bank_sms_cache (
  proof bytea primary key,
  bank_key bytea not null,
  bank_minute timestamptz not null,
  received_at timestamptz not null,
  amount bigint not null check(amount>0),
  sender text not null check(length(sender) between 1 and 64)
);
create unlogged table village.service_bank_sms_health (
  singleton boolean primary key default true check(singleton), checked_at timestamptz not null
);
alter table village.service_bank_sms_cache enable row level security;
alter table village.service_bank_sms_health enable row level security;
revoke all on village.service_bank_sms_cache,village.service_bank_sms_health from public,anon,authenticated,service_role;

-- On-site evidence only. No receipt IDs, raw messages, account balances or
-- write paths cross this boundary. Match the bank's own minute, not import time.
create function village.service_bank_sms(p_actor uuid,p_trade text,p_sender text)
returns jsonb language plpgsql stable security definer set search_path='' as $body$
declare
  t record; mask text; bank bytea; rows jsonb; requested text:=village.bank_name(p_sender);
begin
  if not exists(
    select from village.return_staff s join village.dashboard_members m on m.user_id=s.auth_id
    cross join village.service_shift(now()) sh
    where s.active and s.auth_id=p_actor and (s.manager or
      (s.staff_key=sh.staff and sh.begins<=now() and now()<sh.ends))
  ) then raise insufficient_privilege; end if;

  select right(split_part(bank_prefix,':',2),6),sha256(convert_to(bank_prefix,'UTF8')) into mask,bank
    from village.service_bank_policy where enabled_at<=now();
  if mask is null then raise exception 'SMS_DISABLED'; end if;
  -- A just-created reservation can precede its first payment-account refresh.
  select b.trade_id,b.customer_name,b.created_at,b.amount,b.deposit_status,b.payment_warning,
    a.balance,a.payer_name,a.consistent
  into t from village.trades b left join village.service_bank_trades a using(trade_id)
    cross join village.service_policy p
  where b.trade_id=p_trade and b.contract_status not in ('취소','계약누락','')
    and b.return_at>p.settlement_cutover
    and not exists(select from village.service_legacy_settlements x where x.trade_id=b.trade_id);
  if not found then return null; end if;

  -- Deduplicate the same alert on both delivery paths by a digest that includes the
  -- ending balance, never returned to clients. Different deposits can share a minute.
  with candidates as materialized (
    select s.received_at,s.raw_text,
      regexp_match(s.raw_text,$sms$^\s*(?:\[Web발신\]\s*)?우리\s*([0-9]{2}/[0-9]{2}\s+[0-9]{2}:[0-9]{2})\s*\*([0-9]{6})\s*입금\s*([0-9,]+)원\s*([^\r\n]+?)\s*잔액\s*(-?[0-9,]+)원\s*$$sms$) as m,
      f.amount
    from finance.sms_inbox s join finance.transactions f on f.id=s.txn_id
    where s.status='parsed' and f.source='bank' and f.source_subtype='SMS속보'
      and s.received_at between now()-interval '30 minutes' and now()
      and f.amount>0 and strpos(s.raw_text,'*'||mask)>0
  ), bank_minutes as (
    select at_time,to_char(at_time at time zone 'Asia/Seoul','MM/DD HH24:MI') as stamp
    from generate_series(date_trunc('minute',now())-interval '29 minutes',
                         date_trunc('minute',now()),interval '1 minute') at_time
  ), alerts as (
    select c.received_at,b.at_time,c.amount,trim(c.m[4]) as sender,
      sha256(convert_to(b.stamp||'|'||c.amount::text||'|'||replace(c.m[5],',',''),'UTF8')) as proof,
      true as direct
    from candidates c join bank_minutes b on b.stamp=regexp_replace(c.m[1],'\s+',' ','g')
    where c.m[2]=mask and replace(c.m[3],',','')=c.amount::text
    union all
    select c.received_at,b.at_time,c.amount,c.sender,c.proof,false
    from village.service_bank_sms_cache c join bank_minutes b on b.at_time=c.bank_minute
    where c.bank_key=bank and c.received_at between now()-interval '30 minutes' and now()
  ), matching as (
    select distinct on (proof) received_at as received,at_time,amount,sender,
      village.bank_name(sender) as name
    from alerts
    where at_time<=received_at and received_at>=t.created_at
      and at_time>=date_trunc('minute',t.created_at)
      and length(village.bank_name(sender)) between 2 and 64
      and (village.bank_name(sender) in (village.bank_name(t.customer_name),village.bank_name(t.payer_name))
        or (village.bank_name(sender)=requested and amount=coalesce(t.balance,t.amount)))
    order by proof,direct desc,received_at
  ), checked as (
    select x.*,
      x.name in (village.bank_name(t.customer_name),village.bank_name(t.payer_name)) as named,
      exists(select from village.trades other left join village.payment_accounts oa using(trade_id) where other.trade_id<>p_trade
        and other.contract_status<>'취소' and other.amount=x.amount
        and other.checkout_at<=now()+interval '14 days' and other.return_at>=now()-interval '14 days'
        and x.name in (village.bank_name(other.customer_name),village.bank_name(oa.payer_name))) as overlap,
      (select case
         when bool_or(l.trade_id<>p_trade) then 'other'
         when bool_or(l.trade_id=p_trade) then 'linked'
         when count(*)>0 then 'ledger' else 'sms' end
       from village.payment_receipts r left join village.payment_allocations l on l.receipt_id=r.id
       cross join village.service_bank_policy policy
       where r.source='bank' and starts_with(r.source_id,policy.bank_prefix)
         and r.amount=x.amount and r.occurred_at>=x.at_time and r.occurred_at<x.at_time+interval '1 minute'
         and village.bank_name(r.raw->>'remark1')=x.name) as stage
    from matching x order by x.at_time desc,x.received desc limit 4
  )
  select coalesce(jsonb_agg(jsonb_build_object('at',at_time,'received',received,'amount',amount,
     'sender',sender,'named',named,'overlap',overlap,'stage',stage)
     order by at_time desc,received desc),'[]'::jsonb)
    into rows from checked;
  return jsonb_build_object('trade',p_trade,'name',t.customer_name,'checked',now(),
    'balance',t.balance,'rows',rows,
    'mirror',exists(select from village.service_bank_sms_health where checked_at>now()-interval '150 seconds'),
    'review',not coalesce(t.consistent,false));
end $body$;
revoke all on function village.service_bank_sms(uuid,text,text) from public,anon,authenticated;
grant execute on function village.service_bank_sms(uuid,text,text) to service_role;
notify pgrst,'reload schema';
