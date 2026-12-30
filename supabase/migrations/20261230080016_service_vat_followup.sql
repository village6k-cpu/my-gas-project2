-- Supply-only collection stays closed until real bank evidence is allocated.
-- A request alone never creates a debt or permission to send a payment notice.
create view village.service_vat_due with(security_invoker=true) as
 select s.trade_id,s.receipt_id as principal,s.received,s.billed,s.billed-s.received as tax,
   b.occurred_at as paid_at,village.bank_name(b.raw->>'remark1') as sender_key,
   a.revision,a.observed_at,a.consistent,a.payer_name,a.customer_name,a.return_at,
   exists(select from village.service_tasks q where q.trade_id=s.trade_id
     and q.kind='tax_invoice' and q.phase<>'closed') as requested
 from village.payment_supply_settlements s
 join village.payment_receipts b on b.id=s.receipt_id
 join village.payment_account_balances p on p.trade_id=s.trade_id and p.supply_adjustment>0
 join village.service_bank_trades a on a.trade_id=s.trade_id
 where s.revoked_at is null and p.status='입금완료' and p.balance=0 and s.received=p.paid_amount;

-- Do not use the normal 14-day window as a hard cutoff for later invoice requests.
-- Unknown senders are only shown when a staff member supplies the exact sender.
create view village.service_vat_pairs with(security_invoker=true) as
 select d.*,r.id,r.occurred_at,r.sender,r.name,r.amount,
   r.name in (d.sender_key,village.bank_name(d.payer_name),village.bank_name(d.customer_name)) as named
 from village.service_vat_due d join village.service_bank_open r
   on r.amount=d.tax and r.occurred_at>=d.paid_at and r.id<>d.principal;

-- Recompute the proof from both current receipts, rather than trusting a historical
-- audit event. A reversal, split, reassignment or receipt revision invalidates it.
create view village.service_vat_proof with(security_invoker=true) as
 select s.trade_id,s.receipt_id as principal,v.id as supplement,s.billed,s.received,s.billed-s.received as tax,
   e.actor='bank_verified_vat' and village.bank_name(b.raw->>'remark1')=village.bank_name(v.raw->>'remark1') as automatic
 from village.payment_supply_settlements s
 join village.payment_account_balances p on p.trade_id=s.trade_id and p.billed_amount=s.billed
   and p.status='입금완료' and p.paid_amount=s.billed and p.opening_paid=0 and p.credit=0 and p.balance=0
 join village.payment_allocations l on l.trade_id=s.trade_id and l.receipt_id=s.receipt_id and l.amount=s.received
 join village.payment_receipts b on b.id=s.receipt_id and b.status='active' and b.source='bank'
   and b.revision=s.receipt_revision and b.review_reason is null and b.amount=s.received
 join village.payment_allocations x on x.trade_id=s.trade_id and x.receipt_id<>b.id and x.amount=s.billed-s.received
 join village.payment_receipts v on v.id=x.receipt_id and v.source='bank' and v.amount=x.amount
   and v.status='active' and v.review_reason is null and v.revision=2 and v.occurred_at>=b.occurred_at
 join village.payment_events e on e.request_id='bank-vat:'||v.id::text and e.receipt_id=v.id
   and e.after_state#>>'{0,trade_id}'=s.trade_id
 cross join village.service_bank_policy policy
 where s.revoked_at is null and b.source_id=policy.bank_prefix||(b.raw->>'tid')
   and v.source_id=policy.bank_prefix||(v.raw->>'tid')
   and not exists(select from village.payment_allocations o where
        (o.receipt_id in (b.id,v.id) and o.trade_id<>s.trade_id)
        or (o.trade_id=s.trade_id and o.receipt_id not in (b.id,v.id)));

revoke all on village.service_vat_due,village.service_vat_pairs,village.service_vat_proof
 from public,anon,authenticated,service_role;

create function village.service_match_vat(p_trade text,p_receipt uuid,p_revision bigint,p_actor text,p_note text)
returns boolean language plpgsql security definer set search_path='' as $$
declare x record;
begin
 perform pg_advisory_xact_lock(20261020,90000);
 perform 1 from village.trades where trade_id=p_trade for update;
 select * into x from village.service_vat_pairs where trade_id=p_trade and id=p_receipt
   and revision=p_revision and consistent;
 if not found or exists(select from village.service_tasks q where q.phase<>'closed'
    and (q.identity_key in ('bank-receipt:'||p_receipt::text,'bank-vat:'||p_receipt::text) or (q.trade_id=p_trade and q.kind in ('payment_check','tax_invoice')))
    and q.lane in ('decision','legacy')) then return false;end if;
 if p_actor='bank_verified_vat' then
   -- Both bank originals, the sender and the exact original difference must agree.
   -- Competing receipts or rentals stay unallocated for the staff to check.
   if x.name<>x.sender_key or x.received<=0 or x.tax<=0 or x.occurred_at<=x.paid_at or x.observed_at<x.occurred_at
    or x.occurred_at>greatest(x.return_at,x.paid_at)+interval '30 days'
    or exists(select from village.service_vat_pairs p where p.named and
         ((p.trade_id=p_trade and p.id<>x.id) or (p.id=x.id and p.trade_id<>p_trade)))
    or exists(select from village.payment_account_balances other where other.trade_id<>p_trade
          and other.contract_status is distinct from '취소'
          and x.name in (village.bank_name(other.customer_name),village.bank_name(other.payer_name))
          and (other.review_required or other.balance>0 or
             (other.billed_amount in (x.amount,x.billed) and abs(extract(epoch from other.checkout_at-x.occurred_at))<=14*86400)))
    or exists(select from village.payment_receipts a where a.id not in (x.principal,x.id)
         and a.status='active' and a.amount in (x.amount,x.billed)
         and abs(extract(epoch from a.occurred_at-x.occurred_at))<=86400
         and (a.source<>'bank' or village.bank_name(a.raw->>'remark1')=x.name))
    or exists(select from village.service_tasks q where
       (q.trade_id=p_trade and q.kind='payment_check' or q.identity_key in ('bank-receipt:'||p_receipt::text,'bank-vat:'||p_receipt::text))
       and q.phase in ('working','waiting'))
    or exists(select from village.service_tasks q where q.trade_id=p_trade and q.kind='tax_invoice'
       and q.phase<>'closed' and concat_ws(' ',q.title,q.detail) ~ '합산|정정|환불|취소|현금영수증|분할|후불|여러 건')
    or exists(select from village.trades t where t.trade_id=p_trade and
        (coalesce(t.proof_type,'') not in ('','세금계산서','없음','미발행','안함') or
         concat_ws(' ',t.note_checkout,t.note_checkin,t.payment_method) ~* '환불|취소|보류|후불|분할|합산|카드|일괄|월말'))
   then return false;end if;
 elsif p_actor is null or p_actor not like 'staff:%' then return false;
 end if;
 perform village.payment_set_allocations(x.id,jsonb_build_array(jsonb_build_object('trade_id',p_trade,'amount',x.amount)),
    1,'bank-vat:'||x.id::text,p_actor,p_note,false);
 if not exists(select from village.service_vat_proof where trade_id=p_trade and supplement=x.id) then
   raise exception '부가세 입금 근거가 달라져 연결을 취소했습니다';
 end if;
 insert into village.payment_events(trade_id,receipt_id,actor,event_type,note,after_state)
 values(p_trade,x.id,p_actor,'vat_matched',p_note,jsonb_build_object('principal',x.principal,'tax',x.amount,'paid',x.billed));
 return true;
end $$;
revoke all on function village.service_match_vat(text,uuid,bigint,text,text) from public,anon,authenticated,service_role;


-- Keep the ordinary bank lookup and shift permissions intact. Validate the same
-- candidate again inside the ledger lock on confirm, including alternate senders.
alter function village.service_bank_staff(uuid,text,text,uuid,bigint,bigint,text) rename to service_bank_staff_regular;
revoke all on function village.service_bank_staff_regular(uuid,text,text,uuid,bigint,bigint,text)
  from public,anon,authenticated,service_role;
create function village.service_bank_staff(p_actor uuid,p_trade text,p_sender text,p_receipt uuid,
 p_revision bigint,p_amount bigint,p_note text) returns jsonb language plpgsql security definer set search_path='' as $$
declare t record; choices jsonb; response jsonb; me text;
begin
 if p_receipt is not null then
  perform pg_advisory_xact_lock(20261020,90000);
  perform 1 from village.trades where trade_id=p_trade for update;
 end if;
 response:=village.service_bank_staff_regular(p_actor,p_trade,p_sender,null,null,null,null);
 select * into t from village.service_vat_due where trade_id=p_trade;
 if not found then
   if p_receipt is null then return response; end if;
   return village.service_bank_staff_regular(p_actor,p_trade,p_sender,p_receipt,p_revision,p_amount,p_note);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'at',occurred_at,'amount',amount,
    'sender',sender,'named',named) order by occurred_at desc),'[]') into choices
   from village.service_vat_pairs where trade_id=p_trade and consistent and (named or name=village.bank_name(p_sender));
 if p_receipt is null then
   return response||jsonb_build_object('paid',false,'rows',choices,'vat',t.tax,'invoiceRequested',t.requested);
 end if;
 select staff_key into me from village.return_staff where active and auth_id=p_actor;
 if me is null or t.revision is distinct from p_revision or p_amount is distinct from t.tax
    or length(trim(coalesce(p_note,''))) not between 8 and 300
    or not exists(select from jsonb_array_elements(choices) j where j->>'id'=p_receipt::text)
    then raise exception '부가세 입금과 확인 근거를 다시 확인하세요';end if;
 if not village.service_match_vat(p_trade,p_receipt,p_revision,'staff:'||me,trim(p_note)) then
    raise exception '부가세 입금 대조 상태가 변경됐습니다';end if;
 return jsonb_build_object('ok',true,'trade',p_trade,'vat',t.tax,'invoiceRequested',t.requested);
end $$;
revoke all on function village.service_bank_staff(uuid,text,text,uuid,bigint,bigint,text) from public,anon,authenticated;
grant execute on function village.service_bank_staff(uuid,text,text,uuid,bigint,bigint,text) to service_role;

-- Only return scoped metadata for invoice jobs already visible to the server.
create function village.service_vat_status(p_trades text[])
returns table(trade_id text,tax bigint,stage text,principal uuid,supplement uuid,automatic boolean)
language sql stable security definer set search_path='' as $$
 select s.trade_id,s.billed-s.received,
   case when a.supply_adjustment>0 then 'pending'
        when v.supplement is not null and not a.needs_projection and a.projection_error is null then 'confirmed'
        when a.paid_amount=a.billed_amount and a.status='입금완료' and not a.needs_projection and a.projection_error is null then 'manual'
        else 'review' end,
   s.receipt_id,v.supplement,coalesce(v.automatic,false)
 from village.payment_supply_settlements s join village.payment_account_balances a using(trade_id)
 left join village.service_vat_proof v using(trade_id)
 where s.trade_id=any(p_trades) and s.revoked_at is null and cardinality(p_trades)<=200
$$;
revoke all on function village.service_vat_status(text[]) from public,anon,authenticated;
grant execute on function village.service_vat_status(text[]) to service_role;

-- Both dispatchers claim the same invoice, after checking live payment evidence.
-- A reversed supplement must not be treated as paid, even with a stale workspace.
create or replace function village.supply_invoice_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare v record;
begin
 perform pg_advisory_xact_lock(20261020,90000);
 perform 1 from village.trades where trade_id=new.trade_id for update;
 select * into v from village.service_vat_status(array[new.trade_id]);
 if found and (v.stage in ('pending','review') or (new.path='monitor' and not v.automatic)) then return null;end if;
 if exists(select from village.payment_account_balances where trade_id=new.trade_id and
    (supply_adjustment>0 or (new.path='monitor' and village.is_supply_amount(billed_amount,paid_amount)))) then return null;end if;
 return new;
end $$;

-- On the SMS screen distinguish "no more collection" from "invoice requested".
create or replace function village.service_bank_sms(p_actor uuid,p_trade text,p_sender text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare response jsonb; a record;
begin
 response:=village.service_bank_sms_evidence(p_actor,p_trade,p_sender);
 if response is null then return null; end if;
 select billed_amount,paid_amount,supply_adjustment into a from village.payment_account_balances where trade_id=p_trade;
 if not found then return response;end if;
 return response || jsonb_build_object('supplyAdjustment',a.supply_adjustment,'paidAmount',a.paid_amount,
   'supplyPending',a.supply_adjustment=0 and village.is_supply_amount(a.billed_amount,a.paid_amount),
   'vatRequested',a.supply_adjustment>0 and exists(select from village.service_tasks q where q.trade_id=p_trade
       and q.kind='tax_invoice' and q.phase<>'closed'),
   'vatReceived',exists(select from village.service_vat_proof where trade_id=p_trade));
end $$;

create or replace function village.service_claim_invoice(p_trade text,p_source uuid,p_version int,p_actor uuid,p_path text)
returns boolean language plpgsql security definer set search_path='' as $$
declare w public.work_items_v2; task village.service_tasks; me village.return_staff; sh record;
begin
 if p_trade is null or p_trade !~ '^[0-9]{6}-[0-9]{3}$' or p_source is null or p_version is null then return false; end if;
 -- Match the bank sweep lock order before locking the invoice task.
 perform pg_advisory_xact_lock(20261020,90000);
 select * into w from public.work_items_v2 where id=p_source and version=p_version and work_type='tax_invoice'
      and state in ('open','in_progress') for update;
 if not found or (w.resolution_evidence ?| array['popbill','taxInvoice']) or
     concat_ws(' ',w.title,w.summary,w.payload->>'owner_request_summary') ~ '현금영수증' then return false;end if;
 select t.* into task from village.service_links l join village.service_tasks t on l.task_id=t.id
    where l.source_id=p_source and l.active and l.source_version=p_version and t.phase<>'closed'
      and t.lane in ('staff','archive') and coalesce(t.next_at,now())<=now() for update of t;
 if not found or task.trade_id is distinct from p_trade then return false;end if;
 if p_path='staff' and p_actor is not null then
   select * into sh from village.service_shift(now());
   select s.* into me from village.return_staff s join village.dashboard_members m on m.user_id=s.auth_id
     where s.auth_id=p_actor and s.active;
   if not found or (not me.manager and (task.lane<>'staff' or sh.begins is null or now()<sh.begins or
         task.assigned is distinct from me.staff_key or sh.staff<>me.staff_key)) then return false;end if;
 elsif p_path='monitor' and p_actor is null then
   if w.state<>'open' or task.phase<>'ready' or w.resolution_evidence?'invoiceDraft' or w.work_key like 'staff-invoice:%' then return false;end if;
 else return false;
 end if;
 if not exists(select from village.trades where trade_id=p_trade and contract_status<>'취소') or exists(
    select from public.work_items_v2 i where i.work_type='tax_invoice' and
     (i.resolution_evidence#>>'{taxInvoice,tradeId}'=p_trade or i.resolution_evidence#>'{popbill,tradeIds}' ? p_trade))
    then return false;end if;
 insert into village.service_invoice_attempts(trade_id,source_id,path,actor)
   values(p_trade,p_source,p_path,coalesce(me.staff_key,'monitor')) on conflict do nothing;
 return found;
end $$;


create or replace function village.service_bank_sweep(p_auto boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r record; t record; sh record; matched int:=0; opened int:=0; settled int:=0; todo jsonb; supply_since timestamptz; supply boolean; vat_ids uuid[];
begin
 if not exists(select from village.service_bank_policy where enabled_at<=now()) then
   return jsonb_build_object('enabled',false,'project','[]'::jsonb); end if;
 perform pg_advisory_xact_lock(20261020,90000);
 select * into sh from village.service_shift(now());
 select supply_enabled_at into supply_since from village.service_bank_policy;
 -- Reserve even ambiguous VAT candidates from ordinary full-payment matching.
 select coalesce(array_agg(distinct id),'{}') into vat_ids from village.service_vat_pairs where named;
 if p_auto and cardinality(vat_ids)>0 then
  for r in select * from village.service_vat_pairs where named and consistent order by occurred_at,id loop
    if village.service_match_vat(r.trade_id,r.id,r.revision,'bank_verified_vat','공급가액 원본과 같은 입금자 · 부가세 정확히 일치') then
      matched:=matched+1;
    end if;
  end loop;
 end if;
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
  for r in select * from village.service_bank_open where not(id=any(vat_ids)) order by occurred_at,id loop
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
    if exists(select from village.service_tasks q where q.identity_key in ('bank-receipt:'||r.id::text,'bank-vat:'||r.id::text) and (q.lane='decision' or q.phase<>'ready'))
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
   with pairs as materialized (select id,trade_id,named,amount,billed_amount,occurred_at from village.service_bank_pairs where named and not(id=any(vat_ids))),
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
      and not exists(select from village.service_tasks x where x.identity_key in ('bank-receipt:'||b.id::text,'bank-vat:'||b.id::text))))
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
 -- Reuse the invoice card for a pending check. With no request, show the
 -- employee a single receipt check, never an instruction to ask for money.
 if cardinality(vat_ids)>0 then
  for r in select id,min(trade_id) as tid,count(*) as n,max(amount) as amount,bool_or(requested) as requested
       from village.service_vat_pairs where named group by id loop
   if r.n=1 and r.requested then
     with folded as (
       update village.service_tasks set phase='closed',proof='계산서 요청 카드에서 부가세 대조 계속',
          changed=now(),version=version+1
        where identity_key='bank-vat:'||r.id::text and phase='ready' and lane='staff' returning id)
     insert into village.service_activity(task_id,actor,event,note)
       select id,'system','done','계산서 요청 카드로 통합 · 입금 확인 전' from folded;
     continue;
   end if;
   if exists(select from village.service_tasks where identity_key in ('bank-receipt:'||r.id::text,'bank-vat:'||r.id::text)
       or (r.n=1 and trade_id=r.tid and kind='payment_check' and phase<>'closed')) then continue;end if;
   insert into village.service_tasks(identity_key,room,trade_id,kind,title,detail,next_step,priority,lane,assigned,opened,touched,deadline,origin)
     values('bank-vat:'||r.id::text,'bank:'||r.id::text,case when r.n=1 then r.tid end,
       'payment_check','부가세 입금 확인 · '||to_char(r.amount,'FM999,999,999,999,990')||'원',
       case when r.n=1 then r.tid||' · ' else '같은 금액의 거래가 여러 건입니다. ' end||
       '카톡에서 거래번호와 입금자, 시각을 확인한 뒤 입금을 연결하세요.',
       '계산서는 요청한 경우에만 처리하세요. 고객에게 중복 입금을 요청하지 마세요.',
       'normal','staff',sh.staff,now(),now(),least(sh.ends,greatest(sh.begins,now())+interval '30 min'),'bank')
     on conflict do nothing;
   if found then opened:=opened+1;end if;
  end loop;
 end if;
 -- One unassigned internal check for ambiguous or different-name deposits.
 -- No candidate is auto-selected. Keep historical balances out of staff scope.
 for r in
   with pairs as materialized (select id,trade_id,named from village.service_bank_pairs where named),
   receipts as materialized (select * from village.service_bank_open where not(id=any(vat_ids)))
   select b.* from receipts b where
     (select count(*) from pairs a where a.id=b.id and a.named)<>1
     and not exists(select from village.service_tasks x where x.identity_key in ('bank-receipt:'||b.id::text,'bank-vat:'||b.id::text))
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
     and ((a.trade_id=q.trade_id and q.identity_key not like 'bank-vat:%' and a.balance=0 and a.status='입금완료' and a.consistent)
       or ((q.trade_id is null or q.identity_key like 'bank-vat:%') and a.consistent and exists(
           select from village.payment_allocations l join village.payment_receipts b on b.id=l.receipt_id
            where l.trade_id=a.trade_id and b.status='active' and l.amount=b.amount
              and q.identity_key in ('bank-receipt:'||b.id::text,'bank-vat:'||b.id::text))))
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

notify pgrst,'reload schema';
