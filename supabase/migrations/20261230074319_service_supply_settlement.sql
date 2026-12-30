-- Closing the collectible balance does not create a receipt, change VAT, or
-- discount the original contract. Only a single, intact bank payment qualifies.
alter table village.service_bank_policy add column supply_enabled_at timestamptz;

create table village.payment_supply_settlements(
  trade_id text primary key references village.payment_accounts,
  receipt_id uuid not null unique references village.payment_receipts,
  receipt_revision bigint not null,
  billed bigint not null, received bigint not null,
  check(received>0 and received::numeric*11=billed::numeric*10),
  actor text not null, closed_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz, reason text
);
alter table village.payment_supply_settlements enable row level security;
revoke all on village.payment_supply_settlements from public,anon,authenticated,service_role;
grant select on village.payment_supply_settlements to service_role;

create function village.is_supply_amount(gross bigint, paid bigint) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(paid>0 and paid::numeric*11=gross::numeric*10,false)
$$;

-- Preserve the original view contract. In particular paid_amount and credit
-- always reflect real money. The adjustment expires with its supporting facts.
create or replace view village.payment_account_balances with(security_invoker=true) as
with totals as (
  select a.trade_id,coalesce(sum(a.amount) filter(where r.status='active'),0)::bigint allocated_amount,
    string_agg(distinct case when r.source='bank' then '계좌이체' else '카드' end,'+')
      filter(where r.status='active' and a.amount>0) payment_method
  from village.payment_allocations a join village.payment_receipts r on r.id=a.receipt_id group by a.trade_id
), paid as (
  select a.*,coalesce(t.allocated_amount,0)::bigint allocated_amount,
    (a.opening_paid+coalesce(t.allocated_amount,0))::bigint paid_amount,t.payment_method
  from village.payment_accounts a left join totals t using(trade_id)
), valid as (
  select s.trade_id,s.billed,s.received from village.payment_supply_settlements s
  join village.payment_receipts r on r.id=s.receipt_id and r.status='active' and r.source='bank'
    and r.review_reason is null and r.amount=s.received and r.revision=s.receipt_revision
  join village.payment_allocations l on l.trade_id=s.trade_id and l.receipt_id=s.receipt_id and l.amount=s.received
  where s.revoked_at is null
)
select p.*,case when billed_amount is null then null when s.trade_id is not null then 0::bigint
  else greatest(billed_amount-paid_amount,0) end::bigint balance,
  case when billed_amount is null then null else greatest(paid_amount-billed_amount,0) end::bigint credit,
  case when review_required then '확인필요' when billed_amount is null then '금액확인필요'
    when contract_status='취소' then '취소' when paid_amount>=billed_amount or s.trade_id is not null then '입금완료'
    when paid_amount>0 then '부분입금' else '미입금' end status,
  projected_revision<revision as needs_projection, coalesce(s.billed-s.received,0)::bigint as supply_adjustment
from paid p left join valid s on p.trade_id=s.trade_id and p.billed_amount=s.billed and p.paid_amount=s.received
  and p.opening_paid=0 and not p.review_required and p.contract_status not in ('취소','계약누락','');

-- An edit followed by a correction back to the old amount must not silently
-- reactivate the old decision. Ordinary deposit status projections are harmless.
create function village.expire_supply_settlement() returns trigger language plpgsql security definer set search_path='' as $$
declare k text; why text;
begin
  if tg_table_name='payment_accounts' then
    k:=new.trade_id;
    if new.billed_amount is not distinct from old.billed_amount and new.opening_paid=old.opening_paid
      and new.payer_name is not distinct from old.payer_name and new.customer_name is not distinct from old.customer_name
      and not new.review_required and new.contract_status not in ('취소','계약누락','') then return new;end if;
    why:='청구액 또는 수납 기준 변경';
  else
    k:=old.trade_id; why:='입금 연결 변경';
  end if;
  update village.payment_supply_settlements set revoked_at=clock_timestamp(),reason=why
    where trade_id=k and revoked_at is null;
  if found then
    insert into village.payment_events(trade_id,actor,event_type,note) values(k,'system','supply_revoked',why);
  end if;
  return null;
end $$;
create trigger expire_supply_account after update of billed_amount,opening_paid,payer_name,customer_name,review_required,contract_status
  on village.payment_accounts for each row execute function village.expire_supply_settlement();
create trigger expire_supply_allocation after delete or update on village.payment_allocations
  for each row execute function village.expire_supply_settlement();

-- Only authoritative business receipts are eligible. Check requests both before
-- automatic allocation and when closing an already linked payment.
create function village.supply_needs_review(p_trade text) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare t village.trades; notes text;
begin
  select * into t from village.trades where trade_id=p_trade;
  if not found or t.contract_status not in ('예약','반출','반납완료') or t.payment_warning is distinct from false
    or coalesce(trim(t.proof_type),'') not in ('','안함','미발행','없음')
    or coalesce(trim(t.issue_status),'') not in ('','미발행','없음','안함')
    or coalesce(trim(t.billing_company),'')<>'' or coalesce(trim(t.payment_method),'') not in ('','계좌','계좌이체','미정','무통장입금')
    or exists(select from village.service_invoice_attempts where trade_id=p_trade)
    or exists(select from village.service_tasks q where q.trade_id=p_trade and
         (q.kind='tax_invoice' or (q.phase<>'closed' and q.lane in ('decision','legacy'))))
    or exists(select from public.work_items_v2 w where w.work_type='tax_invoice' and w.state<>'dismissed'
         and strpos(concat_ws(' ',w.title,w.summary,w.payload::text,w.resolution_evidence::text),p_trade)>0)
    then return true;end if;
  select concat_ws(' ',t.note_checkout,t.note_checkin,t.packing_manifest->>'note',
    (select request_note from village.rental_preferences where customer_key=
      sha256(convert_to(village.rental_mobile(t.customer_phone)||':'||btrim(t.customer_name),'UTF8'))),
    (select string_agg(concat_ws(' ',i.memo_checkout,i.memo_checkin),' ') from village.schedule_items i
        where i.trade_id=p_trade and i.removed_at is null),
    (select string_agg(concat_ws(' ',q.title,q.detail,q.reason),' ') from village.service_tasks q
        where q.trade_id=p_trade and q.phase<>'closed' and q.origin<>'bank')) into notes;
  return regexp_replace(notes,'[[:space:]]','','g') ~*
    '(계산서|현금영수|증빙|세금계|후불|외상|월말|월정산|월단위|월마감|합산|한꺼번에|모아서|일괄|묶음|익월|다음달|다음주|후정산|추후|분할|나눠|나누어|잔금|선금|예약금|계약금|일부입금|부분입금|별도입금|추가입금|대납|나중에|환불|보류|금액변경|부가세(는)?(추가|나중|입금)|VAT(추가|입금|나중))';
end $$;

create function village.close_supply_receipt(p_trade text,p_receipt uuid,p_revision bigint,p_actor text)
returns boolean language plpgsql security definer set search_path='' as $$
declare a record; b village.payment_receipts; policy village.service_bank_policy;
begin
  perform pg_advisory_xact_lock(20261020,90000);
  perform 1 from village.trades where trade_id=p_trade for update;
  select * into policy from village.service_bank_policy where enabled_at<=now();
  if not found or p_actor is null or p_actor not in ('automatic','owner_confirmed') then return false;end if;
  select * into a from village.service_bank_trades where trade_id=p_trade;
  if not found or a.revision is distinct from p_revision or a.opening_paid<>0 or (a.needs_projection and p_actor<>'automatic')
      or a.billed_amount is distinct from a.amount or a.review_required or a.projection_error is not null
      or a.credit<>0 or a.status is distinct from '부분입금' or a.balance<=0
      or (p_actor='owner_confirmed' and a.consistent is distinct from true)
      or a.customer_name is distinct from a.booked_name
      or a.observed_at not between now()-interval '30 min' and now()+interval '1 min'
      or not village.is_supply_amount(a.billed_amount,a.paid_amount)
      or village.supply_needs_review(p_trade) then return false;end if;
  select * into b from village.payment_receipts where id=p_receipt for update;
  if not found or b.source<>'bank' or b.status<>'active' or b.review_reason is not null
      or b.amount<>a.paid_amount or b.occurred_at<a.booked or b.occurred_at>now()
      or b.source_id is distinct from policy.bank_prefix||(b.raw->>'tid') or nullif(btrim(b.raw->>'tid'),'') is null
      or b.raw->>'accIn' is distinct from b.amount::text or b.raw->>'accOut' is distinct from '0'
      or b.raw->>'trdt' is distinct from to_char(b.occurred_at at time zone 'Asia/Seoul','YYYYMMDDHH24MISS')
      or length(village.bank_name(b.raw->>'remark1'))<2
      or village.bank_name(b.raw->>'remark1')<>coalesce(nullif(village.bank_name(a.payer_name),''),village.bank_name(a.customer_name))
      or (p_actor='automatic' and (policy.supply_enabled_at is null or b.occurred_at<policy.supply_enabled_at
          or b.created_at<policy.supply_enabled_at or b.revision<>2 or a.observed_at<b.occurred_at))
      or not exists(select from village.payment_allocations where trade_id=p_trade and receipt_id=b.id and amount=b.amount)
      or exists(select from village.payment_allocations where trade_id=p_trade and receipt_id<>b.id)
    then return false;end if;
  insert into village.payment_supply_settlements(trade_id,receipt_id,receipt_revision,billed,received,actor)
    values(p_trade,b.id,b.revision,a.billed_amount,a.paid_amount,p_actor) on conflict do nothing;
  if not found then return false;end if;
  update village.payment_accounts set revision=revision+1,updated_at=clock_timestamp() where trade_id=p_trade;
  insert into village.payment_events(event_type,actor,trade_id,receipt_id,before_state,after_state,note)
    values('supply_settled',p_actor,p_trade,b.id,
      jsonb_build_object('billed',a.billed_amount,'paid',a.paid_amount,'balance',a.balance),
      jsonb_build_object('billed',a.billed_amount,'paid',a.paid_amount,'balance',0,'adjustment',a.balance),
      '공급가액 입금 정산 완료 · 원청구액 및 실수납액 유지');
  return true;
end $$;

create or replace function village.service_bank_sweep(p_auto boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r record; t record; sh record; matched int:=0; opened int:=0; settled int:=0; todo jsonb; supply_since timestamptz; supply boolean;
begin
 if not exists(select from village.service_bank_policy where enabled_at<=now()) then
   return jsonb_build_object('enabled',false,'project','[]'::jsonb); end if;
 perform pg_advisory_xact_lock(20261020,90000);
 select * into sh from village.service_shift(now());
 select supply_enabled_at into supply_since from village.service_bank_policy;
 if p_auto then
  -- A second ingest path may have linked the same bank original first.
  -- Only accept a verified automated link, never override a manual partial.
  for r in
    select b.id,b.occurred_at,b.amount,village.bank_name(b.raw->>'remark1') as name,
      a.trade_id,a.revision,a.billed_amount
    from village.payment_receipts b join village.payment_allocations l on l.receipt_id=b.id
    join village.service_bank_trades a on a.trade_id=l.trade_id
    where b.source='bank' and b.occurred_at>=supply_since and b.status='active' and b.revision=2
      and a.balance>0 and a.consistent and l.amount=b.amount and a.paid_amount=b.amount
      and village.is_supply_amount(a.billed_amount,b.amount)
      and exists(select from village.payment_events e where e.receipt_id=b.id
        and e.event_type='allocations_replaced' and e.actor='automatic_unique_candidate')
      and not exists(select from village.service_tasks q where q.trade_id=a.trade_id and q.kind='payment_check')
  loop
    if not exists(select from village.payment_account_balances other where other.trade_id<>r.trade_id
        and other.contract_status is distinct from '취소' and r.name in (village.bank_name(other.customer_name),village.bank_name(other.payer_name))
        and (other.balance>0 or other.review_required or (other.billed_amount in (r.amount,r.billed_amount)
          and abs(extract(epoch from other.checkout_at-r.occurred_at))<=14*86400)))
      and not exists(select from village.payment_receipts alt where alt.id<>r.id and alt.status='active'
        and abs(extract(epoch from alt.occurred_at-r.occurred_at))<=86400
        and ((alt.source='bank' and village.bank_name(alt.raw->>'remark1')=r.name)
          or (alt.source<>'bank' and alt.amount in (r.amount,r.billed_amount,r.billed_amount-r.amount))))
    then
      if village.close_supply_receipt(r.trade_id,r.id,r.revision,'automatic') then matched:=matched+1;end if;
    end if;
  end loop;
  -- Check the full batch under the ledger lock, including paid, old and disputed
  -- namesakes. Never split, undo or reapply a manually unlinked payment.
  for r in select * from village.service_bank_open order by occurred_at,id loop
    select * into t from village.service_bank_pairs where id=r.id and expected and consistent
      and (balance=amount or (occurred_at>=supply_since and village.is_supply_amount(billed_amount,amount)))
      and paid_amount=0 and observed_at>=occurred_at
      and coalesce(method,'') !~ '후불|합산|월말|일괄' limit 1;
    if not found then continue; end if;
    supply:=village.is_supply_amount(t.billed_amount,r.amount);
    perform 1 from village.trades where trade_id=t.trade_id for update;
    if supply and (village.supply_needs_review(t.trade_id)
      or exists(select from village.payment_supply_settlements s where s.trade_id=t.trade_id or s.receipt_id=r.id)
      or exists(select from village.payment_allocations l where l.trade_id=t.trade_id)
      or exists(select from village.payment_receipt_balances u
          where u.status='active' and u.source in ('front','toss') and u.remaining_amount>0
          and u.amount in (t.billed_amount,t.billed_amount-r.amount)
          and abs(extract(epoch from u.occurred_at-r.occurred_at))<=86400)
    ) then continue;end if;
    if exists(select from village.service_tasks q where q.identity_key='bank-receipt:'||r.id::text and (q.lane='decision' or q.phase<>'ready'))
    or not exists(select from village.service_bank_pairs where trade_id=t.trade_id and id=r.id
        and consistent and expected and (balance=amount or (supply and village.is_supply_amount(billed_amount,amount))) and paid_amount=0 and account_revision=t.account_revision)
    or exists(select from village.payment_account_balances a where a.trade_id<>t.trade_id
       and a.contract_status is distinct from '취소'
       and r.name in (village.bank_name(a.customer_name),village.bank_name(a.payer_name))
       and (a.balance>0 or a.review_required or ((a.billed_amount=r.amount or (supply and village.is_supply_amount(a.billed_amount,r.amount))) and
              abs(extract(epoch from a.checkout_at-r.occurred_at))<=14*86400)))
    or exists(select from village.payment_receipts b where b.id<>r.id and b.source='bank' and b.status='active'
       and b.occurred_at between r.occurred_at-interval '1 day' and r.occurred_at+interval '1 day'
       and village.bank_name(b.raw->>'remark1')=r.name)
    or exists(select from village.payment_receipt_balances b where b.source in ('front','toss')
        and b.status='active' and b.remaining_amount>0 and b.amount=r.amount
        and abs(extract(epoch from b.occurred_at-r.occurred_at))<=86400)
    or exists(select from village.service_tasks q where q.trade_id=t.trade_id and q.kind='payment_check'
       and (q.lane='decision' or q.phase in ('working','waiting') or (q.phase='closed' and q.origin='bank')))
    then continue; end if;
    if supply then
      -- The link and the adjustment either both commit or neither does.
      begin
        perform village.payment_set_allocations(r.id,jsonb_build_array(jsonb_build_object('trade_id',t.trade_id,'amount',r.amount)),
          1,'bank-supply:'||r.id::text,'bank_verified_supply','우리은행 단일 입금 · 공급가액 일치',false);
        if not village.close_supply_receipt(t.trade_id,r.id,t.account_revision+1,'automatic') then
          raise exception using errcode='PS001',message='공급가액 정산 조건 변경';
        end if;
      exception when sqlstate 'PS001' then continue;
      end;
    else
      perform village.payment_set_allocations(r.id,jsonb_build_array(jsonb_build_object('trade_id',t.trade_id,'amount',r.amount)),
        1,'bank-auto:'||r.id::text,'bank_verified_exact','우리은행 입금 원본·입금자·청구액·단일 미수 일치',false);
    end if;
    matched:=matched+1;
  end loop;
 end if;
 -- One internal check per trade, shared by incoming bank evidence and return follow-up.
 for t in
   with pairs as materialized (select id,trade_id,named,amount,billed_amount,occurred_at from village.service_bank_pairs where named),
   scope as materialized (select trade_id,return_done,return_done_at,return_at,balance,review_required,
          billed_amount,paid_amount,shown,status,updated_at from village.service_bank_trades)
   select a.trade_id,
    (village.is_supply_amount(a.billed_amount,a.paid_amount) or exists(select from pairs m where m.trade_id=a.trade_id
       and village.is_supply_amount(m.billed_amount,m.amount))) as supply_review
   from scope a where
    ((a.return_done and coalesce(a.return_done_at,a.return_at)<now()-interval '30 min'
       and (a.balance>0 or a.review_required or a.billed_amount is null or (a.shown is distinct from a.status and a.updated_at<now()-interval '10 min')))
     or (a.balance>0 and village.is_supply_amount(a.billed_amount,a.paid_amount)
        and exists(select from village.payment_allocations l join village.payment_receipts r1 on r1.id=l.receipt_id
           where l.trade_id=a.trade_id and r1.status='active' and r1.occurred_at>=supply_since))
     or exists(select from pairs b where b.trade_id=a.trade_id and b.named
      and not exists(select from pairs alt where alt.id=b.id and alt.named and alt.trade_id<>a.trade_id)
      and not exists(select from village.service_tasks x where x.identity_key='bank-receipt:'||b.id::text)))
    and not exists(select from village.service_tasks x where x.trade_id=a.trade_id and
     ((x.kind='payment_check' and x.phase<>'closed') or x.identity_key='bank-trade:'||a.trade_id))
 loop
    insert into village.service_tasks(identity_key,room,trade_id,kind,title,detail,next_step,priority,lane,assigned,opened,touched,deadline,origin)
     values('bank-trade:'||t.trade_id,'bank:'||t.trade_id,t.trade_id, 'payment_check',
       (case when t.supply_review then '공급가액 입금 확인 · ' else '입금 확인 · ' end)||t.trade_id,
       case when t.supply_review then '계산서 요청·후불·분할 여부를 확인하세요. 확인 전에는 차액을 청구하지 마세요.'
         else '입금 내역과 고객 요청을 대조하세요. 미수 확정 전에는 결제 요청을 보내지 마세요.' end,
       '입금 확인 후 증빙 요청과 회신 여부까지 확인하세요.','normal','staff',sh.staff,now(),now(),
       least(sh.ends,greatest(sh.begins,now())+interval '30 min'),'bank') on conflict do nothing;
    if found then opened:=opened+1;end if;
 end loop;
 -- One unassigned internal check for ambiguous or different-name deposits.
 -- No candidate is auto-selected. Keep historical balances out of staff scope.
 for r in
   with pairs as materialized (select id,trade_id,named from village.service_bank_pairs where named),
   receipts as materialized (select * from village.service_bank_open)
   select b.* from receipts b where
     (select count(*) from pairs a where a.id=b.id and a.named)<>1
     and not exists(select from village.service_tasks x where x.identity_key='bank-receipt:'||b.id::text)
     and not exists(select from village.payment_account_balances a left join village.trades tr using(trade_id)
       cross join village.service_policy pol
       where a.balance>0 and b.name in (village.bank_name(a.customer_name),village.bank_name(a.payer_name))
       and (tr.return_at is null or tr.return_at<=pol.settlement_cutover or
           exists(select from village.service_legacy_settlements g where g.trade_id=a.trade_id)))
     and not exists(select from pairs x join village.service_tasks q on q.trade_id=x.trade_id
       where x.id=b.id and x.named and q.kind='payment_check' and q.phase<>'closed')
 loop
   insert into village.service_tasks(identity_key,room,kind,title,detail,next_step,priority,lane,assigned,opened,touched,deadline,origin)
    values('bank-receipt:'||r.id::text,'bank:'||r.id::text,'payment_check','입금 대조 · '||
     to_char(r.occurred_at at time zone 'Asia/Seoul','MM/DD HH24:MI'),
     left(r.sender,1)||'** · '||to_char(r.amount,'FM999,999,999,999,990')||'원. 고객이 알려 준 입금자명과 거래번호로 조회하세요. 금액만 보고 연결하지 마세요.',
     '합산이나 예외는 근거를 적어 대표 판단을 요청하세요.','normal','staff',sh.staff,now(),now(),
     least(sh.ends,greatest(sh.begins,now())+interval '30 min'),'bank') on conflict do nothing;
   if found then opened:=opened+1;end if;
 end loop;
 for r in update village.service_tasks q set phase='closed',proof='입금 및 장부 반영 확인',changed=now(),version=version+1
   from village.service_bank_trades a where q.origin='bank' and q.lane='staff' and q.phase<>'closed'
     and ((a.trade_id=q.trade_id and a.balance=0 and a.status='입금완료' and a.consistent)
       or (q.trade_id is null and a.consistent and exists(
           select from village.payment_allocations l join village.payment_receipts b on b.id=l.receipt_id
            where l.trade_id=a.trade_id and b.status='active' and l.amount=b.amount
              and q.identity_key='bank-receipt:'||b.id::text)))
   returning q.id loop
   insert into village.service_activity(task_id,actor,event,note) values(r.id,'system','done','수납 원장과 장부 반영 확인');
   settled:=settled+1;
 end loop;
 select coalesce(jsonb_agg(trade_id),'[]') into todo from (
   select distinct a.trade_id from village.payment_account_balances a join village.payment_allocations l using(trade_id)
    join village.payment_receipts b on b.id=l.receipt_id cross join village.service_bank_policy p
    where b.source='bank' and (b.occurred_at>=p.enabled_at or a.supply_adjustment>0) and a.needs_projection and not a.review_required
    order by a.trade_id limit 50) pending;
 return jsonb_build_object('enabled',true,'matched',matched,'opened',opened,'settled',settled,'project',todo);
end $$;


-- Show the adjustment in the authenticated lookup even when its SMS aged out.
alter function village.service_bank_sms(uuid,text,text) rename to service_bank_sms_evidence;
revoke all on function village.service_bank_sms_evidence(uuid,text,text) from public,anon,authenticated,service_role;
create function village.service_bank_sms(p_actor uuid,p_trade text,p_sender text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare response jsonb; a record;
begin
  response:=village.service_bank_sms_evidence(p_actor,p_trade,p_sender);
  if response is null then return null;end if;
  select billed_amount,paid_amount,supply_adjustment into a from village.payment_account_balances where trade_id=p_trade;
  if not found then return response;end if;
  return response || jsonb_build_object('supplyAdjustment',a.supply_adjustment,'paidAmount',a.paid_amount,
    'supplyPending',a.supply_adjustment=0 and village.is_supply_amount(a.billed_amount,a.paid_amount));
end $$;
revoke all on function village.service_bank_sms(uuid,text,text) from public,anon,authenticated;
grant execute on function village.service_bank_sms(uuid,text,text) to service_role;

-- The same trade can acquire an invoice request after being closed. Do not
-- let the monitor or staff issue a receipt for more than was actually received.
create function village.supply_invoice_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform 1 from village.trades where trade_id=new.trade_id for update;
  if exists(select from village.payment_account_balances where trade_id=new.trade_id and
    (supply_adjustment>0 or (new.path='monitor' and village.is_supply_amount(billed_amount,paid_amount)))) then return null;end if;
  return new;
end $$;
create trigger service_supply_invoice_guard before insert on village.service_invoice_attempts
  for each row execute function village.supply_invoice_guard();

-- Do not ask a customer for the difference while a supply-only or split receipt
-- awaits verification, including when the 30 minute account lookup times out.
alter function village.return_notice_balance(text) rename to return_notice_balance_base;
revoke all on function village.return_notice_balance_base(text) from public,anon,authenticated,service_role;
create function village.return_notice_balance(p_id text) returns bigint
language plpgsql stable security definer set search_path='' as $$
declare a record;
begin
 select * into a from village.payment_account_balances where trade_id=p_id;
 if not found or a.supply_adjustment>0 or village.is_supply_amount(a.billed_amount,a.paid_amount)
   or exists(select from village.service_bank_pairs p where p.trade_id=p_id and
       village.is_supply_amount(p.billed_amount,p.amount) and p.named)
   or exists(select from village.service_bank_sms_cache c join village.service_bank_policy p
       on c.bank_key=sha256(convert_to(p.bank_prefix,'UTF8'))
       where village.is_supply_amount(a.billed_amount,c.amount)
       and c.bank_minute between now()-interval '30 minutes' and now())
   then return null;end if;
 return village.return_notice_balance_base(p_id);
end $$;
revoke all on function village.return_notice_balance(text),village.is_supply_amount(bigint,bigint),
  village.close_supply_receipt(text,uuid,bigint,text),village.supply_needs_review(text),
  village.supply_invoice_guard(),village.expire_supply_settlement() from public,anon,authenticated,service_role;
grant execute on function village.return_notice_balance(text) to service_role;

-- Cutover is recorded once. Explicitly confirmed older trades use the private
-- per-receipt operation, never a retrospective scan of partially paid customers.
update village.service_bank_policy set supply_enabled_at=clock_timestamp() where enabled_at is not null;
notify pgrst,'reload schema';
