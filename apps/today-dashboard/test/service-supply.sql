-- Isolated tests. The production notification filters are tested independently.
alter table village.trades add proof_type text, add issue_status text, add billing_company text,
  add note_checkout text, add note_checkin text, add packing_manifest jsonb, add customer_phone text;
create table village.rental_preferences(customer_key bytea primary key,request_note text);
create table village.schedule_items(trade_id text,memo_checkout text,memo_checkin text,removed_at timestamptz);
create function village.rental_mobile(text) returns text language sql as $$ select $1 $$;
create function village.return_notice_balance(p_id text) returns bigint language sql as $$
  select balance from village.payment_account_balances where trade_id=p_id
$$;
\ir ../../../supabase/migrations/20261230074319_service_supply_settlement.sql

do $$
declare v jsonb; a record; r uuid; owner_receipt uuid; split_a uuid; split_b uuid; n int; i int;
begin
 assert not has_function_privilege('authenticated','village.close_supply_receipt(text,uuid,bigint,text)','EXECUTE');
 assert not has_function_privilege('service_role','village.close_supply_receipt(text,uuid,bigint,text)','EXECUTE');
 assert not has_table_privilege('authenticated','village.payment_supply_settlements','SELECT');
 assert not village.is_supply_amount(365200,331999);
 assert not village.is_supply_amount(365200,332001);
 assert not village.is_supply_amount(0,0);
 assert not village.is_supply_amount(365201,332000);
 assert village.is_supply_amount(365200,332000);
 perform pg_temp.rent('270125-001','단일공급',365200);
 r:=pg_temp.pay('단일공급',332000);
 -- The cutover excludes existing unconfirmed partial deposits.
 perform village.service_bank_sweep(true);
 assert not exists(select from village.payment_allocations where receipt_id=r);
 update village.service_bank_policy set supply_enabled_at=now()-interval '30 minutes';
 perform pg_temp.rent('270125-002','후불고객',110000);
 update village.trades set note_checkin='월말 후불' where trade_id='270125-002';
 perform pg_temp.pay('후불고객',100000);
 perform pg_temp.rent('270125-003','증빙고객',132000);
 update village.trades set proof_type='세금계산서' where trade_id='270125-003';
 perform pg_temp.pay('증빙고객',120000);
 perform pg_temp.rent('270125-004','분할고객',143000);
 split_a:=pg_temp.pay('분할고객',100000);split_b:=pg_temp.pay('분할고객',30000);
 perform pg_temp.rent('270125-005','같은고객',165000);
 perform pg_temp.rent('270125-006','같은고객',165000);
 perform pg_temp.pay('같은고객',150000);
 perform pg_temp.rent('270125-007','메모분납',176000);
 insert into village.schedule_items(trade_id,memo_checkout) values('270125-007','잔금 분할 결제');
 perform pg_temp.pay('메모분납',160000);
 perform pg_temp.rent('270125-008','일반완납',187000);
 perform pg_temp.pay('일반완납',187000);
 perform pg_temp.rent('270125-009','신청고객',198000);
 insert into public.work_items_v2(room_key,work_type,payload) values('chat:991004','tax_invoice','{"business_key":"270125-009"}');
 perform pg_temp.pay('신청고객',180000);
 assert village.return_notice_balance('270125-002') is null;
 v:=village.service_bank_sweep(true);
 assert v->>'matched'='2',v::text;
 select * into strict a from village.payment_account_balances where trade_id='270125-001';
 assert a.balance=0 and a.billed_amount=365200 and a.paid_amount=332000 and a.opening_paid=0
   and a.credit=0 and a.supply_adjustment=33200 and a.status='입금완료' and a.needs_projection;
 assert (v->'project')?'270125-001';
 assert village.return_notice_balance('270125-001') is null;
 assert (select remaining_amount=0 from village.payment_receipt_balances where id=r);
 assert village.service_bank_sweep(true)->>'matched'='0';
 assert (select count(*) from village.payment_events where event_type='supply_settled')=1;
 assert (select count(*) from village.payment_allocations where trade_id like '270125-%')=2;
 assert (select count(*) from village.service_tasks where trade_id in ('270125-002','270125-003','270125-004','270125-007','270125-009')
   and kind='payment_check' and lane='staff' and phase='ready')=5;
 assert (select status='입금완료' and supply_adjustment=0 from village.payment_account_balances where trade_id='270125-008');
 update village.payment_accounts set projected_revision=revision,deposit_status='입금완료',contract_status='반납완료' where trade_id='270125-001';
 assert (select balance=0 from village.payment_account_balances where trade_id='270125-001');
 update village.payment_accounts set billed_amount=376200,revision=revision+1 where trade_id='270125-001';
 assert (select balance=44200 and supply_adjustment=0 from village.payment_account_balances where trade_id='270125-001');
 update village.payment_accounts set billed_amount=365200 where trade_id='270125-001';
 assert (select balance=33200 from village.payment_account_balances where trade_id='270125-001');
 -- A single explicitly confirmed receipt may predate automatic matching.
 perform pg_temp.rent('270125-010','기존정산',365200);
 owner_receipt:=pg_temp.pay('기존정산',332000,'3 hours');
 perform village.payment_set_allocations(owner_receipt,'[{"trade_id":"270125-010","amount":332000}]',1,'proof10','test','배정',false);
 update village.payment_accounts set projected_revision=revision,deposit_status='부분입금' where trade_id='270125-010';
 update village.trades set deposit_status='부분입금' where trade_id='270125-010';
 select revision into n from village.payment_accounts where trade_id='270125-010';
 assert not village.close_supply_receipt('270125-010',owner_receipt,n-1,'owner_confirmed');
 assert not village.close_supply_receipt('270125-010',owner_receipt,n,'automatic');
 assert village.close_supply_receipt('270125-010',owner_receipt,n,'owner_confirmed');
 assert not village.close_supply_receipt('270125-010',owner_receipt,n,'owner_confirmed');
 assert (select paid_amount=332000 and balance=0 and supply_adjustment=33200 from village.payment_account_balances where trade_id='270125-010');
 perform village.payment_set_allocations(owner_receipt,'[]',2,'undo10','test','다른 거래 입금으로 배정 해제',false);
 assert (select paid_amount=0 and balance=365200 and supply_adjustment=0 from village.payment_account_balances where trade_id='270125-010');
end $$;

do $$
declare receipt uuid; n int; s jsonb; w uuid; me uuid;
begin
 select auth_id into me from village.return_staff where staff_key='jang';
 perform pg_temp.rent('270125-020','연결자동',220000);
 receipt:=pg_temp.pay('연결자동',200000);
 perform village.payment_set_allocations(receipt,'[{"trade_id":"270125-020","amount":200000}]',1,'linked20','automatic_unique_candidate','자동 연결',false);
 update village.payment_accounts set projected_revision=revision,deposit_status='부분입금' where trade_id='270125-020';
 update village.trades set deposit_status='부분입금' where trade_id='270125-020';
 perform village.service_bank_sweep(true);
 s:=village.service_bank_sms(me,'270125-020','');
 assert s->>'paidAmount'='200000' and s->>'supplyAdjustment'='20000' and s->>'balance'='0',s::text;
 insert into public.work_items_v2(room_key,work_type,payload) values('chat:991005','tax_invoice','{"business_key":"270125-020"}') returning id into w;
 insert into village.service_invoice_attempts(trade_id,source_id,path,actor) values ('270125-020',w,'monitor','test');
 assert not found;
 update village.payment_receipts set status='cancelled',revision=revision+1 where id=receipt;
 assert (select balance=220000 and paid_amount=0 and supply_adjustment=0 from village.payment_account_balances where trade_id='270125-020');
 perform pg_temp.rent('270125-021','수동부분',231000);
 receipt:=pg_temp.pay('수동부분',210000);
 perform village.payment_set_allocations(receipt,'[{"trade_id":"270125-021","amount":210000}]',1,'staff21','staff','수동 배정',false);
 update village.payment_accounts set projected_revision=revision,deposit_status='부분입금' where trade_id='270125-021';
 update village.trades set deposit_status='부분입금',payment_method='후불' where trade_id='270125-021';
 perform village.service_bank_sweep(true);
 assert (select balance=21000 and supply_adjustment=0 from village.payment_account_balances where trade_id='270125-021');
 assert village.return_notice_balance('270125-021') is null;
 assert (village.service_bank_sms(me,'270125-021','')->>'supplyPending')::boolean;
 assert exists(select from village.service_tasks where trade_id='270125-021' and kind='payment_check' and lane='staff');
end $$;

do $$
declare w uuid; a record;
begin
  perform pg_temp.rent('270125-030','동시입금',330000);
  perform pg_temp.pay('동시입금',300000);perform pg_temp.pay('동시입금',30000);
  perform pg_temp.rent('270125-031','반올림오차',341000);
  perform pg_temp.pay('반올림오차',310001);
  perform pg_temp.rent('270125-032','지연발행',352000);
  update village.trades set billing_company='발행요청고객' where trade_id='270125-032';
  perform pg_temp.pay('지연발행',320000);
  perform pg_temp.rent('270125-033','기존요청',363000);
  update village.trades set note_checkout='첫 입금이고 부가세는 나중에 지급' where trade_id='270125-033';
  perform pg_temp.pay('기존요청',330000);
  perform pg_temp.rent('270125-034','완료후변경',374000);
  perform pg_temp.pay('완료후변경',340000);
  perform village.service_bank_sweep(true);
  perform village.service_bank_sweep(true);
  assert (select count(*) from village.payment_allocations where trade_id like '270125-03%')=1;
  assert (select count(*) from village.service_tasks where trade_id like '270125-03%' and phase<>'closed' and kind='payment_check')=4;
  select * into strict a from village.payment_account_balances where trade_id='270125-034';
  assert a.balance=0 and a.status='입금완료' and a.billed_amount=374000 and a.paid_amount=340000;
  update village.payment_accounts set projected_revision=revision where trade_id=a.trade_id;
  perform village.payment_refresh_accounts(jsonb_build_array(jsonb_build_object('trade_id',a.trade_id,
    'billed_amount',a.billed_amount,'customer_name',a.customer_name,'payer_name',a.payer_name,'contract_status','반납완료',
    'observed_at',clock_timestamp(),'deposit_status','입금완료','checkout_at',a.checkout_at)));
  assert (select paid_amount=340000 and balance=0 and opening_paid=0 and supply_adjustment=34000
    from village.payment_account_balances where trade_id='270125-034');
end $$;
