-- Keep the five reviewed logins. New auth identities require a deliberate
-- provisioning change. No password, identity update or session is modified.
create function village.block_dashboard_signup() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception '헤이빌리 신규 계정 등록은 중지되어 있습니다.' using errcode = '42501';
end $$;
revoke all on function village.block_dashboard_signup() from public, anon, authenticated;
create trigger village_signup_closed before insert on auth.users
  for each row execute function village.block_dashboard_signup();

-- Existing screen access is separate from return_staff (assignment/transfer).
create table village.dashboard_members (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table village.dashboard_members enable row level security;
revoke all on village.dashboard_members from public, anon, authenticated;
grant select, insert, delete on village.dashboard_members to service_role;

do $$
begin
  insert into village.dashboard_members(user_id)
    select id from auth.users where deleted_at is null
      and created_at < timestamptz '2026-06-11 00:00:00+09';
  if (select count(*) from village.dashboard_members) <> 5
      or (select count(*) from auth.users where deleted_at is null) <> 5 then
    raise exception '기존 계정 5개를 다시 확인하세요.';
  end if;
end $$;

create function village.dashboard_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from village.dashboard_members where user_id = (select auth.uid()))
$$;
revoke all on function village.dashboard_member() from public, anon, authenticated;
grant execute on function village.dashboard_member() to authenticated;

-- These restrictions are ANDed with the existing policies, including owner-only
-- inventory access. They don't grant new rights or change server sync privileges.
do $$
declare relation_name text;
begin
  foreach relation_name in array array[
    'equipment_events', 'equipment_ledger', 'handover_notes', 'inventory_audit_observations',
    'inventory_audit_sessions', 'inventory_identity_aliases', 'schedule_items', 'trades'
  ] loop
    execute format('create policy dashboard_members_only on village.%I as restrictive
      for all to authenticated using ((select village.dashboard_member()))
      with check ((select village.dashboard_member()))', relation_name);
  end loop;
end $$;
notify pgrst, 'reload schema';
