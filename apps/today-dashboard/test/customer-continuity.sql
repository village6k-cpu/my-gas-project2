-- Only for an empty throwaway PostgreSQL database. Roll back all fixture data and roles.
\set ON_ERROR_STOP on
begin;
create schema village;
create role anon;
create role authenticated;
create role service_role bypassrls;
grant usage on schema village to anon,authenticated,service_role;
create table village.dashboard_members(user_id uuid primary key);
create table village.return_staff(staff_key text primary key,auth_id uuid unique, active boolean);
create table village.trades(trade_id text primary key, customer_name text, customer_phone text,
  contract_status text default '반납완료', checkout_at timestamptz default '2026-01-01T00:00Z',return_at timestamptz,
  return_done boolean default true, packing_manifest jsonb, proof_type text,issue_status text,billing_company text,payment_warning boolean);
create table village.schedule_items(schedule_id text,trade_id text, name text,qty int,sort int default 1,
  actual_name text, actual_taken_qty int,taken_qty int,is_component boolean default false, removed_at timestamptz,
  checkout_state text default 'taken');
create table village.field_quality_followups(trade_id text);
create table village.incident_evidence(case_key text, trade_id text,evidence_hash text);
create table village.incident_reviews(case_key text,revision int,state text,evidence_hash text);
create function village.open_service_promises(text) returns integer language sql as $$select case when $1='260101-002' then 1 else 0 end$$;
grant all on all tables in schema village to service_role;
\ir ../../../supabase/migrations/20261229230641_customer_continuity.sql
insert into village.return_staff values ('one','00000000-0000-0000-0000-000000000001',true),('two','00000000-0000-0000-0000-000000000002',false);
insert into village.dashboard_members select auth_id from village.return_staff;
insert into village.trades(trade_id,customer_name,customer_phone,checkout_at,contract_status,proof_type,issue_status,billing_company) values
 ('260101-001','가상 고객','010-2345-6789','2026-01-01T00:00Z','반납완료','세금계산서','발행완료','테스트상사'),
 ('260101-002','가상 고객','1023456789','2026-01-02T00:00Z','반납완료','미발행','발행완료','노출금지1'),
 ('260101-003','가상 고객','01023456789','2026-01-03T00:00Z','취소','세금계산서','발행완료','노출금지2'),
 ('260101-004','가상 고객','01023456789','2026-01-04T00:00Z','예약','세금계산서','발행완료','노출금지3'),
 ('260101-005','가상 고객','01022456789','2026-01-04T00:00Z','반납완료','세금계산서','발행완료','노출금지4');
update village.trades set packing_manifest='{"phase":"sealed","sources":[{"id":"A"}],"entries":[{"name":"SDI 케이블","qty":2,"checked":true},{"name":"노출금지5","qty":1,"checked":true,"retired":true}]}' where trade_id='260101-002';
insert into village.schedule_items(schedule_id,trade_id,name,qty,actual_name,actual_taken_qty,checkout_state) values
 ('A','260101-002','노출금지6',1,null,null,'taken'),
 ('B','260101-002','노출금지7',3,'FX3',2,'taken'),
 ('C','260101-002','노출금지8',1,null,null,'excluded'),
 ('D','260101-002','노출금지9',1,null,0,'taken');
update village.schedule_items set removed_at=now() where schedule_id='D';
insert into village.incident_evidence values('K','260101-002','new');
insert into village.incident_reviews values('K',1,'해결','old');
set local role service_role;
do $$
declare actor uuid:='00000000-0000-0000-0000-000000000001'; result jsonb;
  changes jsonb:='{"revision":0,"pickup":"퀵","dropoff":"방문","note":"HDMI 케이블 별도 포장","confirmed":true}';
begin
  assert village.rental_mobile('+82 10-2345-6789')='01023456789';
  assert village.rental_mobile('010-0000-0000') is null;
  assert village.rental_mobile('23456789') is null;
  assert village.rental_mobile('010-2345-6789 김') is null;
  assert village.customer_continuity(actor,null,'가상 고객','010-2345-0000')->>'status'='none';
  assert village.customer_continuity(actor,'260101-004','다른 고객','01023456789')->>'status'='changed';
  assert village.customer_continuity(actor,'260101-004','가상 고객','23456789')->>'status'='incomplete';
  assert village.customer_continuity(actor,'260101-004','가상 고객','01022456789')->>'status'='changed';
  result:=village.customer_continuity(actor,'260101-004','가상 고객','01023456789',changes);
  assert result->>'status'='ok';
  assert result::text !~ '(노출금지|가상 고객|23456789)';
  assert result#>>'{history,0,checkout}'='2026.01.02 09:00';
  assert result#>>'{history,0,items,0,name}'='FX3';
  assert result#>>'{history,0,items,0,qty}'='2';
  assert result#>>'{history,0,parts,0,name}'='SDI 케이블';
  assert jsonb_array_length(result->'history')=2;
  assert result#>>'{proof,company}'='테스트상사';
  assert result#>>'{pending,followup}'='true';
  assert result#>>'{pending,manager}'='true';
  assert result#>>'{preferences,revision}'='1';
  insert into village.incident_reviews values('K',2,'제외','new');
  result:=village.customer_continuity(actor,null,'가상 고객','+82 10 2345 6789');
  assert result#>>'{pending,manager}'='false';
  assert result#>>'{preferences,pickup}'='퀵';
  assert result#>>'{preferences,note}'='HDMI 케이블 별도 포장';
  begin
    perform village.customer_continuity(actor,'260101-004','가상 고객','01023456789',changes);
    raise exception 'stale overwrite accepted';
  exception when serialization_failure then null; end;
  begin
    perform village.customer_continuity(actor,null,'가상 고객','01023456789',changes);
    raise exception 'draft accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform village.customer_continuity('00000000-0000-0000-0000-000000000002',null,'가상 고객','01023456789');
    raise exception 'inactive staff accepted';
  exception when insufficient_privilege then null; end;
  result:=village.customer_continuity(actor,'260101-004','가상 고객','01023456789',
     '{"revision":1,"pickup":"","dropoff":"","note":"","confirmed":true}');
  assert result#>>'{preferences,revision}'='2';
  assert result#>>'{preferences,note}'='';
  insert into village.trades(trade_id,customer_name,customer_phone) values('260101-006','다른 고객','01023456789');
  assert village.customer_continuity(actor,'260101-004','가상 고객','01023456789')->>'status'='shared';
  assert not has_function_privilege('authenticated','village.customer_continuity(uuid,text,text,text,jsonb)','execute');
  assert not has_table_privilege('anon','village.rental_preferences','select');
  assert not has_table_privilege('authenticated','village.rental_preferences','update');
end $$;
rollback;
