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
rollback;
