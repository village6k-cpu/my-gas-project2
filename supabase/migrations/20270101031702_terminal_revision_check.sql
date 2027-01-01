-- Per-tap challenges. The Studio worker never sends Google credentials or sheet
-- contents, just the amount and contract state for a verified, unchanged trade.
create table village.terminal_revision_checks (
  id uuid primary key,
  trade_id text unique not null check (trade_id ~ '^[0-9]{6}-[0-9]{3,6}$'),
  created_at timestamptz not null default clock_timestamp(),
  checked boolean,
  amount bigint,
  contract_status text,
  check (checked is not true or (amount is not null and amount>0 and
    contract_status is not null and contract_status not in ('','취소','계약누락')))
);
create table village.terminal_revision_health (
  singleton boolean primary key default true check(singleton),
  ready boolean not null,
  heartbeat timestamptz not null default clock_timestamp()
);
alter table village.terminal_revision_checks enable row level security;
alter table village.terminal_revision_health enable row level security;
revoke all on village.terminal_revision_checks,village.terminal_revision_health from public,anon,authenticated;
grant select,insert,update,delete on village.terminal_revision_checks,village.terminal_revision_health to service_role;
alter publication supabase_realtime add table village.terminal_revision_checks;

-- A challenge is issued by the server, never selected by a client. A concurrent
-- tap cannot use the first response. Stale workers can only answer their own id.
create function village.open_terminal_revision(p_id uuid,p_trade text)
returns text language plpgsql security invoker set search_path='' as $$
begin
  delete from village.terminal_revision_checks where created_at < clock_timestamp()-interval '2 seconds';
  if exists(select from village.terminal_revision_checks where trade_id=p_trade) then return 'busy'; end if;
  if not exists(select from village.terminal_revision_health where ready
    and heartbeat > clock_timestamp()-interval '45 seconds') then return 'offline'; end if;
  insert into village.terminal_revision_checks(id,trade_id) values(p_id,p_trade) on conflict do nothing;
  return case when found then 'waiting' else 'busy' end;
end $$;
revoke all on function village.open_terminal_revision(uuid,text) from public,anon,authenticated;
grant execute on function village.open_terminal_revision(uuid,text) to service_role;
notify pgrst,'reload schema';
