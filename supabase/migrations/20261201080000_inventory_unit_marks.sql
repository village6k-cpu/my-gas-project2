create table village.inventory_units (
  unit_no bigint generated always as identity primary key,
  request_id uuid not null,
  request_item smallint not null check (request_item between 1 and 25),
  equipment_id text references village.equipment_ledger(equipment_id) on delete restrict,
  description text not null check (char_length(btrim(description)) between 1 and 160),
  location text not null check (char_length(btrim(location)) between 1 and 100),
  condition text not null check (condition in ('unknown', 'normal', 'damaged', 'repair')),
  manufacturer_serial text not null default '' check (char_length(manufacturer_serial) <= 100),
  previous_mark text not null default '' check (char_length(previous_mark) <= 80),
  note text not null default '' check (char_length(note) <= 400),
  marked_at timestamptz,
  marked_by uuid,
  photo_path text,
  void_reason text not null default '' check (char_length(void_reason) <= 400),
  created_at timestamptz not null default now(),
  created_by uuid not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  revision integer not null default 1,
  unique (request_id, request_item),
  check ((marked_at is null) = (marked_by is null))
);

create unique index inventory_units_previous_mark_key
  on village.inventory_units (lower(btrim(previous_mark))) where btrim(previous_mark) <> '' and void_reason = '';
create unique index inventory_units_manufacturer_serial_key
  on village.inventory_units (equipment_id, lower(btrim(manufacturer_serial)))
  where equipment_id is not null and btrim(manufacturer_serial) <> '' and void_reason = '';
create index inventory_units_equipment_idx on village.inventory_units (equipment_id);

create table village.inventory_unit_history (
  unit_no bigint not null references village.inventory_units(unit_no) on delete restrict,
  revision integer not null,
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  snapshot jsonb not null,
  primary key (unit_no, revision)
);

alter table village.inventory_units enable row level security;
alter table village.inventory_unit_history enable row level security;
revoke all on table village.inventory_units, village.inventory_unit_history from public, anon, authenticated;
revoke all on sequence village.inventory_units_unit_no_seq from public, anon, authenticated;
grant select, insert, update on table village.inventory_units to service_role;
grant select, insert on table village.inventory_unit_history to service_role;
grant usage on sequence village.inventory_units_unit_no_seq to service_role;

create function village.record_inventory_unit_history() returns trigger
language plpgsql set search_path = ''
as $$
begin
  insert into village.inventory_unit_history (unit_no, revision, recorded_by, snapshot)
  values (new.unit_no, new.revision, new.updated_by, to_jsonb(new));
  return new;
end;
$$;
revoke all on function village.record_inventory_unit_history() from public, anon, authenticated;
create trigger inventory_unit_history_recorded
after insert or update on village.inventory_units
for each row execute function village.record_inventory_unit_history();

create function village.allocate_inventory_units(
  p_actor uuid, p_request_id uuid, p_quantity integer, p_equipment_id text,
  p_description text, p_location text, p_condition text,
  p_serial text, p_previous_mark text, p_note text
) returns setof village.inventory_units
language plpgsql set search_path = ''
as $$
begin
  if p_quantity is null or p_quantity not between 1 and 25
    or (p_quantity > 1 and (p_equipment_id is null or p_serial <> '' or p_previous_mark <> '' or p_condition = 'damaged'))
    or p_actor is null or p_request_id is null then
    raise exception 'invalid inventory unit allocation' using errcode = '22023';
  end if;

  -- Serialize retries of a single allocation. A response lost after commit returns the same labels.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text, 0));
  if exists (
    select 1 from village.inventory_units where request_id = p_request_id
  ) then
    if exists (
      select 1 from village.inventory_units where request_id = p_request_id and created_by <> p_actor
    ) then
      raise exception 'inventory unit request belongs to another user' using errcode = '42501';
    end if;
  else
    if p_equipment_id is not null and not exists (
      select 1 from village.equipment_ledger
      where equipment_id = p_equipment_id and state <> '보관종료' and equipment_id <> 'SYS-000'
    ) then
      raise exception 'active inventory equipment is required' using errcode = '22023';
    end if;

    insert into village.inventory_units (
      request_id, request_item, equipment_id, description, location, condition,
      manufacturer_serial, previous_mark, note, created_by, updated_by
    )
    select p_request_id, ordinal, p_equipment_id, p_description, p_location,
      p_condition, p_serial, p_previous_mark, p_note, p_actor, p_actor
    from pg_catalog.generate_series(1, p_quantity) as series(ordinal)
    order by ordinal;
  end if;

  return query select unit.* from village.inventory_units as unit
  where unit.request_id = p_request_id and unit.created_by = p_actor
  order by unit.request_item;
end;
$$;

revoke all on function village.allocate_inventory_units(uuid, uuid, integer, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function village.allocate_inventory_units(uuid, uuid, integer, text, text, text, text, text, text, text) to service_role;
