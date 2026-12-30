-- Only for a disposable, empty local database. All fixtures roll back.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create schema village;
create function auth.uid() returns uuid language sql as $$select '11111111-1111-1111-1111-111111111111'::uuid$$;
create table village.return_staff(staff_key text,display_name text,manager boolean,auth_id uuid,active boolean);
insert into village.return_staff values ('worker','담당',false,auth.uid(),true);
create table village.trades(trade_id text primary key,customer_name text,customer_phone text,
  setup_done boolean,setup_done_at timestamptz,return_done boolean default false,return_done_at timestamptz,
  checkout_at timestamptz,return_at timestamptz,contract_status text,return_counts jsonb,packing_manifest jsonb,
  packing_completion_until timestamptz);
create table village.schedule_items(trade_id text,schedule_id text,sort int);
alter table village.schedule_items add column removed_at timestamptz;
create table village.return_ownership(trade_id text,revision integer);
create table village.field_quality_followups(trade_id text);
create table village.incident_evidence(trade_id text,case_key text,evidence_hash text);
create table village.incident_reviews(case_key text,revision int,evidence_hash text,state text);
create function village.record_return_inspection(text,uuid,text) returns void language plpgsql as $$
  begin insert into village.return_ownership values($1,1);end $$;
\ir ../../supabase/migrations/20260731041845_completion_state_revision_cas.sql
\ir ../../supabase/migrations/20261230033054_return_receipt_notice.sql
insert into village.trades(trade_id,customer_name,customer_phone,contract_status)
 select '261230-00'||n,'검증','01000000000','반출' from generate_series(1,4) n;
do $$
declare tid text='261230-002'; code text='026120000001'; snap jsonb; req text;
begin
  assert not has_table_privilege('authenticated','village.return_notices','SELECT');
  assert not has_function_privilege('anon','village.return_notice_snapshot(text)','EXECUTE');
  perform village.apply_staff_return_completion('261230-001','return',true,now(),'반납완료',1,auth.uid());
  assert not exists(select from village.return_notices);
  perform village.return_notice_ready(code);
  perform village.apply_staff_return_completion('261230-003','return',true,now()-interval '1 day','반납완료',1,auth.uid());
  perform village.apply_staff_return_completion('261230-004','return',true,clock_timestamp(),'반납완료',1,gen_random_uuid());
  assert not exists(select from village.return_notices);
  perform village.apply_staff_return_completion(tid,'return',true,clock_timestamp(),'반납완료',1,auth.uid());
  assert (select count(*) from village.return_notices)=1;
  perform village.apply_staff_return_completion(tid,'return',false,null,'반출',2,auth.uid());
  assert (select state='void' from village.return_notices);
  perform village.apply_staff_return_completion(tid,'return',true,clock_timestamp(),'반납완료',3,auth.uid());
  snap:=village.return_notice_snapshot(tid);
  assert village.claim_return_notice(tid,3,code,snap) is null;
  update village.return_notices set next_at=now()-interval '1 minute';
  update village.trades set customer_phone='01011111111' where trade_id=tid;
  assert village.claim_return_notice(tid,3,code,village.return_notice_snapshot(tid)) is null;
  update village.trades set customer_phone='01000000000' where trade_id=tid;
  insert into village.field_quality_followups values(tid);
  assert village.claim_return_notice(tid,3,code,snap) is null;
  assert village.claim_return_notice(tid,3,code,village.return_notice_snapshot(tid)) is null;
  delete from village.field_quality_followups;
  insert into village.schedule_items values(tid,'line',1,null);
  assert village.claim_return_notice(tid,3,code,snap) is null;
  snap:=village.return_notice_snapshot(tid);
  req:=village.claim_return_notice(tid,3,code,snap);
  assert req='VR1-'||tid;
  assert village.claim_return_notice(tid,3,code,snap) is null;
  perform village.apply_staff_return_completion(tid,'return',false,null,'반출',4,auth.uid());
  perform village.apply_staff_return_completion(tid,'return',true,clock_timestamp(),'반납완료',5,auth.uid());
  assert (select request_num=req and state='sending' from village.return_notices);
  assert (village.return_owner_cards(array[tid])->'notices'->tid->>'state')='sending';
  assert (select count(*) from village.return_ownership where trade_id=tid)=3;
end $$;
-- Verify the combined message makes exactly one durable claim and never posts a payment.
alter table village.trades add column payment_warning boolean default false, add column contract_regen_pending boolean default false,
 add column contract_url text default 'https://example.invalid/contract', add column amount bigint default 10000,
 add column deposit_status text default '미입금', add column note_checkout text, add column note_checkin text, add column created_at timestamptz default now();
alter table village.schedule_items add column memo_checkout text, add column memo_checkin text;
create table village.payment_accounts(trade_id text primary key,billed_amount bigint,balance bigint,paid_amount bigint,
  credit bigint,status text, deposit_status text,contract_status text,customer_name text,payer_name text,
  revision int,projected_revision int,review_required boolean,needs_projection boolean,projection_error text,observed_at timestamptz);
create view village.payment_account_balances as select * from village.payment_accounts;
create table village.payment_receipt_balances(id uuid,explicit_trade_id text,status text,remaining_amount bigint,
  payer_name text,occurred_at timestamptz,review_reason text,source text);
create table village.payment_allocations(trade_id text,receipt_id uuid);
create table village.service_tasks(trade_id text,kind text,title text,detail text,reason text,lane text,phase text);
create table village.rental_preferences(customer_key bytea,request_note text);
create table village.service_legacy_settlements(trade_id text);
create function village.rental_mobile(raw text) returns text language sql as $$select raw$$;
\ir ../../supabase/migrations/20261230034433_return_payment_variant.sql
grant usage on schema village to service_role;
insert into village.trades(trade_id,customer_name,customer_phone,contract_status,checkout_at,return_at)
 select '261230-00'||n,'고객 '||n,'0102222111'||n,'반출',now()-interval '1 day',now() from generate_series(5,8)n;
insert into village.payment_accounts
 select trade_id,10000,10000,0,0,'미입금','미입금','반출',customer_name,customer_name,2,2,false,false,null,now()
 from village.trades where trade_id>='261230-005';
do $$
declare tid text='261230-005'; ch text='026120000001'; pay text='026120000002'; decision jsonb;
begin
  assert not has_function_privilege('authenticated','village.claim_return_notice_variant(text,bigint,text,jsonb,text)','EXECUTE');
  for i in 5..8 loop
    perform village.apply_staff_return_completion('261230-00'||i,'return',true,clock_timestamp(),'반납완료',1,auth.uid());
  end loop;
  update village.return_notices set next_at=now()-interval '1 minute';
  assert village.return_notice_balance(tid)=10000;
  update village.trades set note_checkin='월말 합산' where trade_id=tid;
  assert village.return_notice_balance(tid) is null;
  update village.trades set note_checkin=null where trade_id=tid;
  update village.payment_accounts set review_required=true where trade_id=tid;
  assert village.return_notice_balance(tid) is null;
  update village.payment_accounts set review_required=false, observed_at=now()-interval '2 hours' where trade_id=tid;
  assert village.return_notice_balance(tid) is null;
  update village.payment_accounts set observed_at=now(),status='입금완료',balance=0,paid_amount=10000 where trade_id=tid;
  assert village.return_notice_balance(tid) is null;
  update village.payment_accounts set status='부분입금',deposit_status='부분입금',balance=3500,paid_amount=6500 where trade_id=tid;
  assert village.return_notice_balance(tid) is null;
  update village.trades set deposit_status='부분입금' where trade_id=tid;
  assert village.return_notice_balance(tid)=3500;
  insert into village.payment_receipt_balances(status,source,occurred_at,remaining_amount) values('active','front',now(),3500);
  assert village.return_notice_balance(tid) is null;
  update village.payment_receipt_balances set remaining_amount=900, source='bank', payer_name='고객5';
  assert village.return_notice_balance(tid) is null;
  delete from village.payment_receipt_balances;
  insert into village.service_legacy_settlements values(tid);
  assert village.return_notice_balance(tid) is null;
  delete from village.service_legacy_settlements;
  insert into village.service_tasks(trade_id,kind,phase) values(tid,'payment_check','ready');
  assert village.return_notice_balance(tid) is null;
  delete from village.service_tasks;
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay);
  assert decision->>'code'=pay and decision->>'balance'='3500';
  assert (select notice_balance=3500 and code=pay from village.return_notices where trade_id=tid);
  assert village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay) is null;
  tid:='261230-006';
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),null);
  assert decision->>'code'=ch and decision->>'balance' is null;
  tid:='261230-007';
  update village.payment_accounts set needs_projection=true where trade_id=tid;
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay);
  assert decision->>'code'=ch and decision->>'balance' is null;
  tid:='261230-008';
  update village.trades set amount=12000 where trade_id=tid;
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay);
  assert decision->>'code'=ch and decision->>'balance' is null;
end $$;
-- Pre-allocation evidence. All bank, card and SMS records below are synthetic.
create schema finance;
create table finance.sms_inbox(raw_text text, status text, created_at timestamptz);
create table finance.toss_webhook_inbox(created_at timestamptz,signature_ok boolean,event_type text,payload jsonb,writeback jsonb);
create table village.payment_receipt_aliases(source text,source_id text,receipt_id uuid);
create table village.payment_receipts(id uuid default gen_random_uuid(),source text,source_id text,amount bigint,
  occurred_at timestamptz,status text default 'active');
alter table village.payment_receipt_balances add column amount bigint;
\ir ../../supabase/migrations/20261230041059_return_notice_payment_sources.sql
\ir ../../supabase/migrations/20261230041244_return_payment_candidate_matching.sql
\ir ../../supabase/migrations/20261230042429_return_payment_after_wait.sql
insert into village.trades(trade_id,customer_name,customer_phone,contract_status,checkout_at,return_at)
 select '261230-0'||n,'예시 '||n,'010999900'||n,'반출',now()-interval '1 day',now() from generate_series(10,20)n;
insert into village.payment_accounts
 select trade_id,10000,10000,0,0,'미입금','미입금','반출',customer_name,customer_name,2,2,false,false,null,now()
 from village.trades where trade_id>='261230-010';
do $$
declare tid text='261230-010'; ch text='026120000001'; pay text='026120000002'; decision jsonb;
  id1 uuid:=gen_random_uuid(); proof jsonb; checked timestamptz; today date:=(now() at time zone 'Asia/Seoul')::date;
begin
  assert not has_function_privilege('authenticated','village.claim_return_notice_variant(text,bigint,text,jsonb,text,jsonb)','EXECUTE');
  assert not has_function_privilege('service_role','village.return_notice_sources_ok(jsonb,timestamptz)','EXECUTE');
  assert to_regprocedure('village.claim_return_notice_variant(text,bigint,text,jsonb,text)') is null;
  for i in 10..20 loop
    perform village.apply_staff_return_completion('261230-0'||i,'return',true,clock_timestamp(),'반납완료',1,auth.uid());
  end loop;
  update village.return_notices set next_at=now()-interval '1 minute';
  insert into village.payment_receipts(source,source_id,amount,occurred_at)
    values ('bank','0020:test:abc',5000,now());
  checked:=clock_timestamp();
  proof:=jsonb_build_object('checked',checked,'start',to_char(today-27,'YYYYMMDD'),'end',to_char(today,'YYYYMMDD'),
    'count',1,'digest',encode(sha256(convert_to('0020:test:abc|5000|'||
      to_char(now() at time zone 'Asia/Seoul','YYYYMMDDHH24MISS'),'UTF8')),'hex'));
  assert not village.return_notice_sources_ok(proof,now());
  insert into finance.toss_webhook_inbox values(now(),true,'payment.payment.approved.v1',
    '{"data":{"payment":{"merchantId":"m","id":"p","amount":1234}}}', '{"status":"queued"}');
  assert not village.return_notice_sources_ok(proof,now());
  insert into village.payment_receipts(id,source,source_id,amount,occurred_at) values(id1,'front','test',1234,now());
  insert into village.payment_receipt_aliases values('toss','m:p',id1);
  assert not village.return_notice_sources_ok(proof,now());
  update finance.toss_webhook_inbox set writeback=jsonb_build_object('success',true,'receiptId',id1,'status','unmatched');
  assert village.return_notice_sources_ok(proof,now());
  assert not village.return_notice_sources_ok(null,now());
  assert not village.return_notice_sources_ok('{"timeout":true,"unavailable":true}',now()-interval '29 minutes 59 seconds');
  assert village.return_notice_sources_ok('{"timeout":true,"unavailable":true}',now()-interval '30 minutes');
  assert village.return_notice_sources_ok(proof||'{"timeout":true,"checked":null}',now()-interval '30 minutes');
  assert not village.return_notice_sources_ok(proof||'{"timeout":true,"checked":null,"count":3}',now()-interval '30 minutes');
  assert not village.return_notice_sources_ok('{"timeout":true}',now()-interval '30 minutes');
  insert into finance.sms_inbox values('입금','parsed',now()-interval '10 minutes');
  assert not village.return_notice_sources_ok('{"timeout":true,"unavailable":true}',now()-interval '30 minutes');
  delete from finance.sms_inbox;
  assert not village.return_notice_sources_ok(proof,checked+interval '1 second');
  assert not village.return_notice_sources_ok(proof||'{"count":2}',now());
  assert not village.return_notice_sources_ok(proof||'{"digest":"wrong"}',now());
  assert not village.return_notice_sources_ok(proof||jsonb_build_object('checked',now()-interval '4 minutes'),now()-interval '5 minutes');
  insert into finance.sms_inbox values ('입금', 'parsed', now());
  assert not village.return_notice_sources_ok(proof,now());
  delete from finance.sms_inbox;
  update finance.toss_webhook_inbox set created_at=now()-interval '25 hours';
  assert not village.return_notice_sources_ok('{"timeout":true,"unavailable":true}',now()-interval '30 minutes');
  assert not village.return_notice_sources_ok(proof,now());
  update finance.toss_webhook_inbox set created_at=now();
  insert into village.payment_receipts(source,source_id,amount,occurred_at) values('front','orphan',6000,now());
  assert not village.return_notice_sources_ok(proof,now());
  delete from village.payment_receipts where source_id='orphan';

  assert village.return_notice_payment_candidate(tid)=10000;
  insert into village.payment_receipt_balances(status,source,occurred_at,amount,remaining_amount,payer_name)
    values('active','bank',now(),2000,2000,'제삼자');
  assert village.return_notice_payment_candidate(tid) is null;
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay,proof);
  assert decision->>'code'=ch and decision->>'balance' is null;
  update village.payment_receipt_balances set id=gen_random_uuid(),occurred_at=now()-interval '36 hours';
  update village.trades set created_at=now()-interval '2 days' where trade_id=tid;
  assert village.return_notice_payment_candidate(tid)=10000;
  insert into village.payment_receipt_balances(id,status,source,occurred_at,amount,remaining_amount,payer_name)
    values(gen_random_uuid(),'active','front',now()-interval '30 hours',8000,8000,null);
  assert village.return_notice_payment_candidate(tid) is null;
  delete from village.payment_receipt_balances where source='front';
  update village.payment_receipt_balances set payer_name='예시(10)';
  assert village.return_notice_payment_candidate(tid) is null;
  update village.payment_receipt_balances set payer_name='제삼자',occurred_at=now()-interval '24 hours';
  assert village.return_notice_payment_candidate(tid) is null;
  update village.trades set created_at=now() where trade_id=tid;
  update village.payment_receipt_balances set source='front',occurred_at=now()-interval '36 hours',amount=10000;
  assert village.return_notice_payment_candidate(tid) is null;
  delete from village.payment_receipt_balances;

  tid:='261230-011';
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay);
  assert decision->>'code'=ch and decision->>'balance' is null;
  tid:='261230-012';
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay,proof||'{"checked":"invalid"}');
  assert decision->>'code'=ch and decision->>'balance' is null;
  tid:='261230-013';
  update village.payment_receipts set amount=7500 where source='bank';
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay,proof);
  assert decision->>'code'=ch and decision->>'balance' is null;
  update village.payment_receipts set amount=5000 where source='bank';
  tid:='261230-014';
  update village.trades set created_at=now()-interval '30 days' where trade_id=tid;
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay,proof);
  assert decision->>'code'=ch and decision->>'balance' is null;
  tid:='261230-015';
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay,proof);
  assert decision->>'code'=pay and decision->>'balance'='10000';
  assert village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay,proof) is null;
  tid:='261230-016';
  update village.trades set deposit_status='부분입금' where trade_id=tid;
  update village.payment_accounts set status='부분입금',deposit_status='부분입금',balance=3500,paid_amount=6500 where trade_id=tid;
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay,proof);
  assert decision->>'code'=pay and decision->>'balance'='3500';
  -- Exercise the actual one-shot claim after the waiting period.
  update village.return_notice_gate set enabled_from=now()-interval '1 hour';
  update village.trades set return_done_at=now()-interval '30 minutes' where trade_id>='261230-017';
  tid:='261230-017';
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay,'{"timeout":true,"unavailable":true}');
  assert decision->>'code'=pay and decision->>'balance'='10000';
  assert village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay,proof) is null;
  tid:='261230-018';
  update village.trades set note_checkout='후불' where trade_id=tid;
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay,'{"timeout":true,"unavailable":true}');
  assert decision->>'code'=ch and decision->>'balance' is null;
  tid:='261230-019';
  update village.trades set return_done_at=now()-interval '29 minutes' where trade_id=tid;
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay,'{"timeout":true,"unavailable":true}');
  assert decision->>'code'=ch and decision->>'balance' is null;
  tid:='261230-020';
  insert into village.payment_receipt_balances(status,source,occurred_at,amount,remaining_amount)
    values('active','bank',now(),10000,10000);
  decision:=village.claim_return_notice_variant(tid,1,ch,village.return_notice_snapshot(tid),pay,'{"timeout":true,"unavailable":true}');
  assert decision->>'code'=ch and decision->>'balance' is null;
end $$;
rollback;
