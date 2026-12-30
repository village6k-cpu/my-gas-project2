-- Bound the work inside the ledger lock to one candidate scan per step.
create or replace view village.service_bank_trades with(security_invoker=true) as
 select a.*,t.return_at,t.return_done,t.return_done_at,t.amount,t.payment_warning,t.created_at as booked,
  t.checkout_at as pickup,t.deposit_status as shown,t.payment_method as method,t.customer_name as booked_name,
  (not a.review_required and not a.needs_projection and a.projection_error is null
   and a.billed_amount=t.amount and a.billed_amount>0 and a.credit=0 and t.payment_warning is false
   and a.contract_status not in ('취소','계약누락','') and coalesce(t.deposit_status,'미입금')=a.status
   and coalesce(nullif(a.deposit_status,''),'미입금')=a.status
   and a.observed_at between now()-interval '30 min' and now()+interval '1 min'
   and length(village.bank_name(t.customer_name))>=2 and village.bank_name(t.customer_name)=village.bank_name(a.customer_name)
   and coalesce(t.payment_method,'') !~ '카드|환불'
   and not exists(select from village.payment_receipt_aliases alias join village.payment_receipt_balances b on b.id=alias.receipt_id
                  where alias.source='front' and alias.trade_id=t.trade_id
                  and b.status='active' and b.remaining_amount>0)) as consistent
 from village.payment_account_balances a join village.trades t using(trade_id)
 cross join village.service_policy p
 where t.contract_status<>'취소' and t.return_at>p.settlement_cutover
 and not exists(select from village.service_legacy_settlements x where x.trade_id=t.trade_id);

create or replace function village.service_bank_sweep(p_auto boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r record; t record; sh record; matched int:=0; opened int:=0; settled int:=0; todo jsonb;
begin
 if not exists(select from village.service_bank_policy where enabled_at<=now()) then
   return jsonb_build_object('enabled',false,'project','[]'::jsonb); end if;
 perform pg_advisory_xact_lock(20261020,90000);
 select * into sh from village.service_shift(now());
 if p_auto then
  -- Check the full batch under the ledger lock, including paid, old and disputed
  -- namesakes. Never split, undo or reapply a manually unlinked payment.
  for r in select * from village.service_bank_open order by occurred_at,id loop
    select * into t from village.service_bank_pairs where id=r.id and expected and consistent
      and balance=amount and paid_amount=0 and observed_at>=occurred_at
      and coalesce(method,'') !~ '후불|합산|월말|일괄' limit 1;
    if not found then continue; end if;
    perform 1 from village.trades where trade_id=t.trade_id for update;
    if exists(select from village.service_tasks q where q.identity_key='bank-receipt:'||r.id::text and (q.lane='decision' or q.phase<>'ready'))
    or not exists(select from village.service_bank_pairs where trade_id=t.trade_id and id=r.id
        and consistent and expected and balance=amount and paid_amount=0 and account_revision=t.account_revision)
    or exists(select from village.payment_account_balances a where a.trade_id<>t.trade_id
       and a.contract_status is distinct from '취소'
       and r.name in (village.bank_name(a.customer_name),village.bank_name(a.payer_name))
       and (a.balance>0 or a.review_required or (a.billed_amount=r.amount and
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
    perform village.payment_set_allocations(r.id,jsonb_build_array(jsonb_build_object('trade_id',t.trade_id,'amount',r.amount)),
      1,'bank-auto:'||r.id::text,'bank_verified_exact','우리은행 입금 원본·입금자·청구액·단일 미수 일치',false);
    matched:=matched+1;
  end loop;
 end if;
 -- One internal check per trade, shared by incoming bank evidence and return follow-up.
 for t in
   with pairs as materialized (select id,trade_id,named from village.service_bank_pairs where named),
   scope as materialized (select trade_id,return_done,return_done_at,return_at,balance,review_required,
          billed_amount,shown,status,updated_at from village.service_bank_trades)
   select a.trade_id from scope a where
    ((a.return_done and coalesce(a.return_done_at,a.return_at)<now()-interval '30 min'
       and (a.balance>0 or a.review_required or a.billed_amount is null or (a.shown is distinct from a.status and a.updated_at<now()-interval '10 min')))
     or exists(select from pairs b where b.trade_id=a.trade_id and b.named
      and not exists(select from pairs alt where alt.id=b.id and alt.named and alt.trade_id<>a.trade_id)
      and not exists(select from village.service_tasks x where x.identity_key='bank-receipt:'||b.id::text)))
    and not exists(select from village.service_tasks x where x.trade_id=a.trade_id and
     ((x.kind='payment_check' and x.phase<>'closed') or x.identity_key='bank-trade:'||a.trade_id))
 loop
    insert into village.service_tasks(identity_key,room,trade_id,kind,title,detail,next_step,priority,lane,assigned,opened,touched,deadline,origin)
     values('bank-trade:'||t.trade_id,'bank:'||t.trade_id,t.trade_id,'payment_check','입금 확인 · '||t.trade_id,
       '입금 내역과 고객 요청을 대조하세요. 미수 확정 전에는 결제 요청을 보내지 마세요.',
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
    where b.source='bank' and b.occurred_at>=p.enabled_at and a.needs_projection and not a.review_required
    order by a.trade_id limit 50) pending;
 return jsonb_build_object('enabled',true,'matched',matched,'opened',opened,'settled',settled,'project',todo);
end $$;

-- Dispatch only untouched requests for post-cutover trades. No ledger mutation.
with moved as (
 update village.service_tasks q set lane='staff',assigned=sh.staff,version=q.version+1,changed=now(),
   deadline=least(sh.ends,greatest(sh.begins,now())+interval '30 minutes')
 from village.service_shift(now()) sh,village.service_policy p
 where q.kind='payment_check' and q.origin='work' and q.lane='decision' and q.phase='ready'
 and q.opened>p.settlement_cutover and q.reason='' and q.next_at is null and q.proof is null
 and exists(select from village.service_bank_trades a where a.trade_id=q.trade_id)
 and not exists(select from village.service_activity a where a.task_id=q.id and a.actor<>'system')
 returning q.id,q.assigned
)
insert into village.service_activity(task_id,actor,event,note) select id,'system','shift',assigned from moved;
notify pgrst,'reload schema';
