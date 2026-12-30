\ir ../../../supabase/migrations/20261230080016_service_vat_followup.sql

create function pg_temp.vat_start(tid text,n text) returns void language plpgsql as $$
begin
 perform pg_temp.rent(tid,n,365200);
 perform pg_temp.pay(n,332000,'20 minutes');
 perform village.service_bank_sweep(true);
 assert (select supply_adjustment=33200 from village.payment_account_balances where trade_id=tid),tid;
 update village.payment_accounts set projected_revision=revision,deposit_status='입금완료' where trade_id=tid;
 update village.trades set deposit_status='입금완료' where trade_id=tid;
end $$;
create function pg_temp.invoice(tid text) returns uuid language plpgsql as $$
declare k uuid;
begin
 insert into public.work_items_v2(work_type,payload,title) values('tax_invoice',jsonb_build_object('business_key',tid),tid||' 계산서 요청') returning id into k;
 return k;
end $$;
do $$
declare k uuid; r uuid; a uuid; worker uuid; outshift uuid; o jsonb; v bigint; ref uuid;
begin
 select auth_id into worker from village.return_staff where staff_key='jang';
 select auth_id into outshift from village.return_staff where staff_key='lee';
 assert not has_table_privilege('authenticated','village.service_vat_pairs','SELECT');
 assert not has_function_privilege('service_role','village.service_match_vat(text,uuid,bigint,text,text)','EXECUTE');
 assert not has_function_privilege('authenticated','village.service_vat_status(text[])','EXECUTE');

 -- Invoice first. No extra collection message and no claim until both bank receipts are verified.
 perform pg_temp.vat_start('270128-001','먼저신청');
 k:=pg_temp.invoice('270128-001');
 assert (select stage='pending' from village.service_vat_status(array['270128-001']));
 assert village.return_notice_balance('270128-001') is null;
 assert not village.service_claim_invoice('270128-001',k,1,null,'monitor');
 assert not village.service_claim_invoice('270128-001',k,1,worker,'staff');
 assert (village.service_bank_sms(worker,'270128-001','')->>'vatRequested')::boolean;
 perform village.service_bank_sweep(true);
 assert (select count(*)=1 from village.service_tasks where trade_id='270128-001' and phase<>'closed');
 r:=pg_temp.pay('먼저신청',33200);
 perform village.service_bank_sweep(true);
 assert (select count(*)=2 from village.payment_allocations where trade_id='270128-001');
 assert (select paid_amount=365200 and billed_amount=365200 and supply_adjustment=0 and credit=0 and balance=0 and opening_paid=0
    from village.payment_account_balances where trade_id='270128-001');
 assert not village.service_claim_invoice('270128-001',k,1,null,'monitor');
 update village.payment_accounts set projected_revision=revision where trade_id='270128-001';
 assert (select stage='confirmed' and automatic and supplement=r from village.service_vat_status(array['270128-001']));
 assert village.service_claim_invoice('270128-001',k,1,null,'monitor');
 assert not village.service_claim_invoice('270128-001',k,1,worker,'staff');
 perform village.service_bank_sweep(true);
 assert (select count(*)=1 from village.payment_events where trade_id='270128-001' and event_type='vat_matched');

 -- VAT first. No synthetic request. Reversals reinstate the original adjustment.
 perform pg_temp.vat_start('270128-002','먼저입금');
 r:=pg_temp.pay('먼저입금',33200);
 perform village.service_bank_sweep(true);
 update village.payment_accounts set projected_revision=revision where trade_id='270128-002';
 assert (select stage='confirmed' from village.service_vat_status(array['270128-002']));
 assert not exists(select from village.service_tasks where trade_id='270128-002' and phase<>'closed');
 assert not exists(select from village.service_invoice_attempts where trade_id='270128-002');
 k:=pg_temp.invoice('270128-002');
 assert (village.service_bank_sms(worker,'270128-002','')->>'vatReceived')::boolean;
 update village.payment_receipts set status='cancelled' where id=r;
 assert (select stage='pending' from village.service_vat_status(array['270128-002']));
 assert not village.service_claim_invoice('270128-002',k,1,null,'monitor');

 -- Alternate sender requires staff evidence. No guessing, stale link or duplicate allowed.
 perform pg_temp.vat_start('270128-003','별도입금');
 k:=pg_temp.invoice('270128-003');
 r:=pg_temp.pay('회사이름',33200);
 perform village.service_bank_sweep(true);
 assert not exists(select from village.payment_allocations where receipt_id=r);
 begin perform village.service_bank_staff(outshift,'270128-003','회사이름',null,null,null,null);
   raise exception 'off shift';exception when insufficient_privilege then null;end;
 o:=village.service_bank_staff(worker,'270128-003','',null,null,null,null);
 assert o->>'vat'='33200' and o->'rows'='[]' and (o->>'invoiceRequested')::boolean;
 o:=village.service_bank_staff(worker,'270128-003','회사이름',null,null,null,null);
 assert o#>>'{rows,0,id}'=r::text;
 v:=(o->>'revision')::bigint;
 begin perform village.service_bank_staff(worker,'270128-003','회사이름',r,v-1,33200,'대화에서 입금 내역 확인');
   raise exception 'stale';exception when raise_exception then assert sqlerrm like '부가세 입금과%';end;
 begin perform village.service_bank_staff(worker,'270128-003','',r,v,33200,'대화에서 입금 내역 확인');
   raise exception 'sender';exception when raise_exception then assert sqlerrm like '부가세 입금과%';end;
 perform village.service_bank_staff(worker,'270128-003','회사이름',r,v,33200,'대화에서 입금 내역 확인');
 update village.payment_accounts set projected_revision=revision where trade_id='270128-003';
 perform village.service_bank_sweep(false);
 assert not exists(select from village.service_tasks where identity_key='bank-receipt:'||r::text and phase<>'closed');
 assert not village.service_claim_invoice('270128-003',k,1,null,'monitor');
 assert village.service_claim_invoice('270128-003',k,1,worker,'staff');

 -- Same name and amount could instead pay another invoice. Neither gets auto-linked.
 perform pg_temp.vat_start('270128-004','같은이름');
 perform pg_temp.rent('270128-005','같은이름',33200);
 r:=pg_temp.pay('같은이름',33200);
 perform village.service_bank_sweep(true);
 perform village.service_bank_sweep(true);
 assert not exists(select from village.payment_allocations where receipt_id=r);
 assert (select count(*)=1 from village.service_tasks where identity_key='bank-vat:'||r::text and phase='ready');
 k:=pg_temp.invoice('270128-004');
 perform village.service_bank_sweep(true);
 assert (select count(*)=1 from village.service_tasks where trade_id='270128-004' and phase<>'closed');
 assert (select count(*)=1 from village.service_tasks where trade_id='270128-004' and kind='tax_invoice');
 perform pg_temp.vat_start('270128-006','중복입금');
 a:=pg_temp.pay('중복입금',33200);
 r:=pg_temp.pay('중복입금',33200,'8 minutes');
 perform village.service_bank_sweep(true);
 assert not exists(select from village.payment_allocations where receipt_id in(a,r));
 perform pg_temp.vat_start('270128-007','차액오류');
 r:=pg_temp.pay('차액오류',33199);
 perform village.service_bank_sweep(true);
 assert not exists(select from village.payment_allocations where receipt_id=r);
 assert (select stage='pending' from village.service_vat_status(array['270128-007']));

 -- A later request may arrive after reconciliation, with no extra bank event.
 perform pg_temp.vat_start('270128-008','뒤늦은신청');
 r:=pg_temp.pay('뒤늦은신청',33200);
 perform village.service_bank_sweep(true);
 update village.payment_accounts set projected_revision=revision where trade_id='270128-008';
 k:=pg_temp.invoice('270128-008');
 assert village.service_claim_invoice('270128-008',k,1,null,'monitor');
 assert not village.service_claim_invoice('270128-008',k,1,null,'monitor');

 -- A conflict can be resolved in the existing staff card after checking the chat.
 o:=village.service_bank_staff(worker,'270128-004','',null,null,null,null);
 perform village.service_bank_staff(worker,'270128-004','',(o#>>'{rows,0,id}')::uuid,
       (o->>'revision')::bigint,33200,'대화에서 부가세 추가 입금 확인');
 assert (select paid_amount=365200 from village.payment_account_balances where trade_id='270128-004');
 assert (select balance=33200 from village.payment_account_balances where trade_id='270128-005');
end $$;
