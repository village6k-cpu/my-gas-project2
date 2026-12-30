-- Local disposable database only, with auth.uid() reading test.uid.
begin;
alter table auth.users add column created_at timestamptz default '2026-06-09 06:00+09';
alter table auth.users add column deleted_at timestamptz;
insert into auth.users(id) select gen_random_uuid() from generate_series(1,3);
create table village.equipment_events(id int);
create table village.equipment_ledger(id int);
create table village.handover_notes(id int);
create table village.inventory_audit_observations(id int);
create table village.inventory_audit_sessions(id int);
create table village.inventory_identity_aliases(id int);
create table village.schedule_items(id int);
alter table village.trades enable row level security;
grant usage on schema village to authenticated;
grant select, insert on village.trades to authenticated;
create policy auth_rw on village.trades to authenticated using(true) with check(true);
\ir ../../../supabase/migrations/20261229041440_dashboard_members.sql
do $$
begin
  begin
    insert into auth.users(id) values(gen_random_uuid());
    raise exception 'New signup succeeded';
  exception when insufficient_privilege then
    assert sqlerrm like '%신규 계정 등록%';
  end;
  update auth.users set deleted_at=null;
  assert (select count(*) from auth.users) = 5;
  assert not has_table_privilege('authenticated','village.dashboard_members','INSERT');
  assert not has_function_privilege('anon','village.dashboard_member()','EXECUTE');
end $$;
set local role authenticated;
set local test.uid='00000000-0000-0000-0000-000000000001';
do $$
begin
  assert village.dashboard_member();
  insert into village.trades(trade_id) values('test-member');
  assert exists(select from village.trades where trade_id='test-member');
end $$;
set local test.uid='ffffffff-ffff-ffff-ffff-ffffffffffff';
do $$
begin
  assert not village.dashboard_member();
  assert not exists(select from village.trades);
  begin
    insert into village.trades(trade_id) values('test-stranger');
    raise exception 'Unknown user write succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
