-- Keep bank identity, enforcement and ledger writes in the same trust boundary.
-- Off until the business account is checked against the installed bank feed.
create table village.service_bank_policy (
 singleton boolean primary key default true check(singleton),
 enabled_at timestamptz, bank_prefix text check(bank_prefix ~ '^0020:[0-9]{13}:$'),
 check((enabled_at is null)=(bank_prefix is null))
);
alter table village.service_bank_policy enable row level security;
revoke all on village.service_bank_policy from public,anon,authenticated,service_role;
insert into village.service_bank_policy default values;

create function village.bank_name(s text) returns text language sql immutable set search_path='' as $$
 select lower(regexp_replace(coalesce(s,''),'[[:space:]]+','','g'))
$$;

-- This is a view of real bank receipts only. SMS never creates a second receipt.
create view village.service_bank_open with(security_invoker=true) as
 select r.id,r.occurred_at,r.amount,r.revision, r.raw->>'remark1' as sender,
   village.bank_name(r.raw->>'remark1') as name
 from village.payment_receipts r cross join village.service_bank_policy p
 where r.source='bank' and r.status='active' and r.review_reason is null and r.revision=1
 and r.occurred_at between p.enabled_at and now() and r.created_at>=p.enabled_at
 and r.source_id=p.bank_prefix||(r.raw->>'tid') and length(trim(r.raw->>'tid'))>0
 and r.raw->>'trdt'=to_char(r.occurred_at at time zone 'Asia/Seoul','YYYYMMDDHH24MISS')
 and r.raw->>'accIn'=r.amount::text and r.raw->>'accOut'='0'
 and length(village.bank_name(r.raw->>'remark1'))>=2 and starts_with(r.payer_name,r.raw->>'remark1')
 and not exists(select from village.payment_allocations l where l.receipt_id=r.id);

create view village.service_bank_trades with(security_invoker=true) as
 select a.*,t.return_at,t.return_done,t.return_done_at,t.amount,t.payment_warning,t.created_at as booked,
  t.checkout_at as pickup,t.deposit_status as shown,t.payment_method as method,t.customer_name as booked_name,
  (not a.review_required and not a.needs_projection and a.projection_error is null
   and a.billed_amount=t.amount and a.billed_amount>0 and a.credit=0 and t.payment_warning is false
   and a.contract_status not in ('취소','계약누락','') and coalesce(t.deposit_status,'미입금')=a.status
   and coalesce(nullif(a.deposit_status,''),'미입금')=a.status
   and a.observed_at between now()-interval '30 min' and now()+interval '1 min'
   and length(village.bank_name(t.customer_name))>=2 and village.bank_name(t.customer_name)=village.bank_name(a.customer_name)
   and coalesce(t.payment_method,'') !~ '카드|환불'
   and not exists(select from village.payment_receipt_balances b where b.explicit_trade_id=t.trade_id
                  and b.status='active' and b.remaining_amount>0)) as consistent
 from village.payment_account_balances a join village.trades t using(trade_id)
 cross join village.service_policy p
 where t.contract_status<>'취소' and t.return_at>p.settlement_cutover
 and not exists(select from village.service_legacy_settlements x where x.trade_id=t.trade_id);

-- The staff lookup is deliberately trade scoped. A different sender can only
-- be found by providing the exact name supplied by the customer.
create view village.service_bank_pairs with(security_invoker=true) as
 select r.id,r.amount,r.occurred_at,r.sender,r.name,t.trade_id,t.revision as account_revision,
  t.balance,t.billed_amount,t.customer_name,t.paid_amount,t.observed_at,t.consistent,t.method,
  r.name in (village.bank_name(t.payer_name),village.bank_name(t.customer_name)) as named,
  r.name=coalesce(nullif(village.bank_name(t.payer_name),''),village.bank_name(t.customer_name)) as expected
 from village.service_bank_open r join village.service_bank_trades t
 on r.occurred_at between t.pickup-interval '14 days' and t.return_at+interval '14 days'
 and t.booked<=r.occurred_at and t.balance>0;

revoke all on village.service_bank_open,village.service_bank_trades,village.service_bank_pairs
 from public,anon,authenticated,service_role;

create function village.service_bank_staff(p_actor uuid,p_trade text,p_sender text,p_receipt uuid,
 p_revision bigint,p_amount bigint,p_note text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me text; t record; r record; choices jsonb; result jsonb;
begin
 select s.staff_key into me from village.return_staff s join village.dashboard_members m on m.user_id=s.auth_id
 cross join village.service_shift(now()) sh
 where s.active and s.auth_id=p_actor and (s.manager or
   (s.staff_key=sh.staff and sh.begins<=now() and now()<sh.ends));
 if me is null then raise insufficient_privilege; end if;
 if p_receipt is not null then
   perform pg_advisory_xact_lock(20261020,90000);
   perform 1 from village.trades where trade_id=p_trade for update;
 end if;
 select * into t from village.service_bank_trades where trade_id=p_trade;
 if not found then raise exception '이번 근무에서 대조할 수 없는 거래입니다'; end if;
 if p_receipt is null then
   select coalesce(jsonb_agg(jsonb_build_object('id',id,'at',occurred_at,'amount',amount,
     'sender',sender,'named',named) order by occurred_at desc),'[]') into choices
    from village.service_bank_pairs where trade_id=p_trade and consistent and amount<=balance
      and (named or (name=village.bank_name(p_sender) and amount=balance));
   return jsonb_build_object('trade',t.trade_id,'name',t.customer_name,'balance',t.balance,'revision',t.revision,
     'paid',t.balance=0 and t.status='입금완료' and t.consistent,'ready',coalesce(t.consistent,false),'rows',choices);
 end if;
 select * into r from village.service_bank_pairs where id=p_receipt and trade_id=p_trade and consistent
   and amount=p_amount and amount<=balance and account_revision=p_revision
   and (named or (name=village.bank_name(p_sender) and amount=balance));
 if not found or exists(select from village.service_tasks q where q.phase<>'closed' and q.lane='decision'
   and (q.identity_key='bank-receipt:'||p_receipt::text or (q.trade_id=p_trade and q.kind='payment_check'))) or length(trim(coalesce(p_note,''))) not between 8 and 300 then
    raise exception '입금 근거와 현재 잔액을 다시 확인하세요'; end if;
 result:=village.payment_set_allocations(r.id,jsonb_build_array(jsonb_build_object('trade_id',p_trade,'amount',r.amount)),1,
    'bank-staff:'||r.id::text,'staff:'||me,trim(p_note),false);
 return jsonb_build_object('ok',true,'trade',p_trade);
end $$;

-- Only machine-created internal checks close here. Never close a real customer
-- request, invoice, or a manager decision from a receipt alone.
create function village.service_bank_sweep(p_auto boolean) returns jsonb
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
 for t in select a.* from village.service_bank_trades a where
    ((a.return_done and coalesce(a.return_done_at,a.return_at)<now()-interval '30 min'
       and (a.balance>0 or a.review_required or a.billed_amount is null or (a.shown is distinct from a.status and a.updated_at<now()-interval '10 min')))
     or exists(select from village.service_bank_pairs b where b.trade_id=a.trade_id and b.named
      and not exists(select from village.service_bank_pairs alt where alt.id=b.id and alt.named and alt.trade_id<>a.trade_id)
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
 for r in select b.* from village.service_bank_open b where
     (select count(*) from village.service_bank_pairs a where a.id=b.id and a.named)<>1
     and not exists(select from village.service_tasks x where x.identity_key='bank-receipt:'||b.id::text)
     and not exists(select from village.payment_account_balances a left join village.trades tr using(trade_id)
       cross join village.service_policy pol
       where a.balance>0 and b.name in (village.bank_name(a.customer_name),village.bank_name(a.payer_name))
       and (tr.return_at is null or tr.return_at<=pol.settlement_cutover or
           exists(select from village.service_legacy_settlements g where g.trade_id=a.trade_id)))
     and not exists(select from village.service_bank_pairs x join village.service_tasks q on q.trade_id=x.trade_id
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
revoke all on function village.bank_name(text),village.service_bank_staff(uuid,text,text,uuid,bigint,bigint,text),
 village.service_bank_sweep(boolean) from public,anon,authenticated;
grant execute on function village.service_bank_staff(uuid,text,text,uuid,bigint,bigint,text),
 village.service_bank_sweep(boolean) to service_role;

-- Preserve existing source version checks, archive and legacy cutover rules.
-- Abort on routing drift rather than replacing an unknown deployed function.
do $$
declare src text; pos int;
begin
 src:=pg_get_functiondef('village.service_source(public.work_items_v2)'::regprocedure);
 if position($x$family='payment_reconcile') then 'decision'$x$ in src)=0 then raise exception 'unknown payment routing'; end if;
 src:=replace(src,$x$family='payment_reconcile') then 'decision'$x$,$x$family='payment_reconcile') then 'staff'$x$);
 src:=replace(src,$x$family:=coalesce(w.payload->>'action_family','');$x$,$x$family:=coalesce(w.payload->>'action_family','');
 if family='payment_reconcile' and w.work_type<>'tax_invoice' then w.work_type:='payment_check';end if;$x$);
 execute src;
 src:=pg_get_functiondef('village.service_intake(uuid,text,text,text,text,text,timestamptz,text)'::regprocedure);
 if position($x$case when bank then 'owner' else sh.staff end$x$ in src)=0 then raise exception 'unknown intake routing'; end if;
 src:=replace(src,$x$room=p_room and lane='decision' and kind='payment_check'$x$,$x$room=p_room and lane='staff' and kind='payment_check'$x$);
 src:=replace(src,$x$case when bank then 'decision' else 'staff' end,case when bank then 'owner' else sh.staff end$x$,$x$'staff',sh.staff$x$);
 execute src;
 src:=pg_get_functiondef('village.service_act(uuid,uuid,integer,text,text,timestamptz)'::regprocedure);
 pos:=strpos(src,$x$if p_action='resume' and (x.kind='payment_check'$x$);
 if pos=0 or strpos(src,$x$if p_action='decision' and (length$x$)<=pos then raise exception 'unknown action routing'; end if;
 src:=left(src,pos-1)||substr(src,strpos(src,$x$if p_action='decision' and (length$x$));
 execute src;
end $$;
notify pgrst,'reload schema';
