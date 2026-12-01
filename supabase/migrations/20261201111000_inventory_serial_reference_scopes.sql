-- A component keeps its own label while the parent remains the rental stock item.
alter table village.inventory_units
  add column component_name text not null default '' check (
    char_length(component_name) <= 120 and (
      component_name = '' or (equipment_id is not null and btrim(manufacturer_serial) <> '')
    )
  );

alter table village.inventory_unit_serial_refs
  add column serial_scope text not null default 'unit' check (serial_scope in ('unit', 'component', 'review')),
  add column component_name text not null default '' check (char_length(component_name) <= 120),
  add column reference_note text not null default '' check (char_length(reference_note) <= 220),
  add column additional_source_rows integer[] not null default '{}';

create function village.allocate_inventory_units(
  p_actor uuid, p_request_id uuid, p_quantity integer, p_equipment_id text,
  p_description text, p_location text, p_condition text,
  p_serial text, p_previous_mark text, p_note text, p_component_name text
) returns setof village.inventory_units
language plpgsql set search_path = ''
as $$
begin
  if p_quantity is null or p_quantity not between 1 and 25
    or (p_quantity > 1 and (p_equipment_id is null or p_serial <> '' or p_previous_mark <> '' or p_condition = 'damaged'))
    or p_component_name is null
    or (p_component_name <> '' and (p_quantity <> 1 or p_equipment_id is null or btrim(coalesce(p_serial, '')) = ''))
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
      manufacturer_serial, previous_mark, note, created_by, updated_by, component_name
    )
    select p_request_id, ordinal, p_equipment_id, p_description, p_location,
      p_condition, p_serial, p_previous_mark, p_note, p_actor, p_actor, p_component_name
    from pg_catalog.generate_series(1, p_quantity) as series(ordinal)
    order by ordinal;
  end if;

  return query select unit.* from village.inventory_units as unit
  where unit.request_id = p_request_id and unit.created_by = p_actor
  order by unit.request_item;
end;
$$;

revoke all on function village.allocate_inventory_units(uuid, uuid, integer, text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function village.allocate_inventory_units(uuid, uuid, integer, text, text, text, text, text, text, text, text) to service_role;

create or replace function village.allocate_inventory_units(
  p_actor uuid, p_request_id uuid, p_quantity integer, p_equipment_id text,
  p_description text, p_location text, p_condition text,
  p_serial text, p_previous_mark text, p_note text
) returns setof village.inventory_units
language sql set search_path = ''
as $$
  select * from village.allocate_inventory_units(
    p_actor, p_request_id, p_quantity, p_equipment_id, p_description, p_location,
    p_condition, p_serial, p_previous_mark, p_note, ''
  );
$$;

create or replace function village.record_inventory_unit_audit_check(
  p_actor uuid,
  p_equipment_id text,
  p_result text,
  p_note text,
  p_unit_numbers bigint[],
  p_previous_checked_at timestamptz
) returns village.inventory_unit_audit_checks
language plpgsql set search_path = ''
as $$
declare
  v_units bigint[];
  v_previous timestamptz;
  v_note text := btrim(coalesce(p_note, ''));
  v_row village.inventory_unit_audit_checks;
begin
  if p_actor is null or p_unit_numbers is null
    or p_result is null or p_result not in ('checked', 'rented', 'offsite', 'not_found', 'uncertain')
    or (p_result = 'not_found' and cardinality(p_unit_numbers) <> 0)
    or ((p_result <> 'checked' or cardinality(p_unit_numbers) = 0) and v_note = '') then
    raise exception 'invalid audit check' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('inventory-unit-audit:' || p_equipment_id, 0));
  if not exists (
    select 1 from village.equipment_ledger
    where equipment_id = p_equipment_id and state <> '보관종료' and equipment_id <> 'SYS-000'
  ) then
    raise exception 'active inventory equipment is required' using errcode = '22023';
  end if;

  select checked_at into v_previous from village.inventory_unit_audit_checks where equipment_id = p_equipment_id;
  select coalesce(array_agg(unit_no order by unit_no), array[]::bigint[]) into v_units
  from village.inventory_units where equipment_id = p_equipment_id and void_reason = '' and component_name = '';
  if v_previous is distinct from p_previous_checked_at or v_units is distinct from p_unit_numbers then
    raise exception 'audit check changed' using errcode = '40001';
  end if;

  insert into village.inventory_unit_audit_checks (equipment_id, result, note, unit_numbers, checked_at, checked_by)
  values (p_equipment_id, p_result, v_note, v_units, clock_timestamp(), p_actor)
  on conflict (equipment_id) do update set
    result = excluded.result, note = excluded.note, unit_numbers = excluded.unit_numbers,
    checked_at = excluded.checked_at, checked_by = excluded.checked_by
  returning * into v_row;
  return v_row;
end;
$$;
