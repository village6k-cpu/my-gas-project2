-- One-use coordination between the phone preview, Apps Script and a later
-- reservation lookup. No phone numbers, card data, names or amounts.
create table village.terminal_lookup_handoff (
  ticket uuid primary key default gen_random_uuid(),
  trade_ids text[] not null check (cardinality(trade_ids) between 1 and 20),
  created_at timestamptz not null default clock_timestamp(),
  request_id uuid unique,
  trade_id text,
  observed_at timestamptz,
  eligible boolean,
  check ((request_id is null) = (trade_id is null)),
  check (trade_id is null or trade_id = any(trade_ids)),
  check (eligible is null or (request_id is not null and observed_at is not null))
);
alter table village.terminal_lookup_handoff enable row level security;
revoke all on village.terminal_lookup_handoff from public, anon, authenticated;
grant select, insert, update, delete on village.terminal_lookup_handoff to service_role;
