create function village.allocate_inventory_units_with_serials(
  p_actor uuid, p_request_id uuid, p_equipment_id text, p_description text,
  p_location text, p_condition text, p_serials text[], p_note text
) returns setof village.inventory_units
language plpgsql set search_path = ''
as $$
begin
  if p_actor is null or p_request_id is null or p_equipment_id is null
    or p_serials is null or pg_catalog.cardinality(p_serials) not between 2 and 25
    or p_condition not in ('unknown', 'normal', 'repair') or p_condition is null
    or exists (
      select 1 from pg_catalog.unnest(p_serials) as input(serial)
      where serial is null or pg_catalog.char_length(pg_catalog.btrim(serial)) > 100
    ) then
    raise exception 'invalid inventory unit batch' using errcode = '22023';
  end if;

  -- Share the allocation lock with the single-unit path so retried requests keep their labels.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text, 0));
  if exists (select 1 from village.inventory_units where request_id = p_request_id) then
    if exists (
      select 1 from village.inventory_units where request_id = p_request_id and created_by <> p_actor
    ) then
      raise exception 'inventory unit request belongs to another user' using errcode = '42501';
    end if;
  else
    if not exists (
      select 1 from village.equipment_ledger
      where equipment_id = p_equipment_id and state <> '보관종료' and equipment_id <> 'SYS-000'
    ) then
      raise exception 'active inventory equipment is required' using errcode = '22023';
    end if;

    insert into village.inventory_units (
      request_id, request_item, equipment_id, description, location, condition,
      manufacturer_serial, previous_mark, note, created_by, updated_by
    )
    select p_request_id, ordinal, p_equipment_id, p_description, p_location, p_condition,
      pg_catalog.btrim(serial), '', p_note, p_actor, p_actor
    from pg_catalog.unnest(p_serials) with ordinality as input(serial, ordinal)
    order by ordinal;
  end if;

  return query select unit.* from village.inventory_units as unit
  where unit.request_id = p_request_id and unit.created_by = p_actor
  order by unit.request_item;
end;
$$;

revoke all on function village.allocate_inventory_units_with_serials(uuid, uuid, text, text, text, text, text[], text) from public, anon, authenticated;
grant execute on function village.allocate_inventory_units_with_serials(uuid, uuid, text, text, text, text, text[], text) to service_role;
