alter table village.inventory_units
  add column field_label text not null default '';

create unique index inventory_units_field_label_key
  on village.inventory_units (field_label) where field_label <> '';

create function village.assign_inventory_field_label() returns trigger
language plpgsql set search_path = ''
as $$
declare
  scope text := coalesce(new.equipment_id, '미분류');
  lettered boolean;
  suffix text;
  candidate text;
  ordinal integer := 1;
  position integer;
begin
  if new.field_label <> '' then return new; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('inventory-label:' || scope, 0));
  select l.category = '카메라' and l.equipment_id <> 'CAM-009'
    into lettered
    from village.equipment_ledger l where l.equipment_id = new.equipment_id;

  if lettered and new.component_name = '' then
    select r.legacy_label into suffix from village.inventory_unit_serial_refs r
    where r.equipment_id = new.equipment_id and r.serial_key = lower(btrim(new.manufacturer_serial))
      and r.serial_scope = 'unit' and r.legacy_label ~ '^[A-Z]$';
    candidate := scope || ' ' || suffix;
    if not exists (select 1 from village.inventory_units where field_label = candidate) and suffix is not null then
      new.field_label := candidate;
      return new;
    end if;
  end if;

  loop
    suffix := ordinal::text;
    if lettered and new.component_name = '' then
      suffix := '';
      position := ordinal;
      while position > 0 loop
        suffix := pg_catalog.chr(65 + ((position - 1) % 26)) || suffix;
        position := (position - 1) / 26;
      end loop;
    end if;
    candidate := scope || ' ' || suffix;
    exit when not exists (select 1 from village.inventory_units where field_label = candidate);
    ordinal := ordinal + 1;
  end loop;
  new.field_label := candidate;
  return new;
end;
$$;

revoke all on function village.assign_inventory_field_label() from public, anon, authenticated;
create trigger inventory_unit_field_label
before insert or update of field_label on village.inventory_units
for each row execute function village.assign_inventory_field_label();

-- Existing attached labels keep their VIL code. Pending records get a field label without losing their history.
do $$
declare
  pending record;
begin
  for pending in
    select u.unit_no from village.inventory_units u
    left join village.inventory_unit_serial_refs r on r.equipment_id = u.equipment_id
      and r.serial_key = lower(btrim(u.manufacturer_serial)) and r.serial_scope = 'unit' and r.legacy_label ~ '^[A-Z]$'
    where u.void_reason = '' and u.marked_at is null
    order by (r.serial_key is not null) desc, u.unit_no
  loop
    update village.inventory_units set field_label = '', revision = revision + 1
      where unit_no = pending.unit_no;
  end loop;
end;
$$;

create function village.allocate_inventory_units_at_locations(
  p_actor uuid, p_request_id uuid, p_equipment_id text, p_description text,
  p_locations text[], p_condition text, p_serials text[], p_note text
) returns setof village.inventory_units
language plpgsql set search_path = ''
as $$
begin
  if p_actor is null or p_request_id is null or p_equipment_id is null
    or p_locations is null or p_serials is null or cardinality(p_locations) not between 2 and 25
    or cardinality(p_locations) <> cardinality(p_serials) or p_condition is null
    or p_condition not in ('unknown', 'normal', 'repair')
    or exists (select 1 from unnest(p_locations) as input(location)
      where location is null or char_length(btrim(location)) not between 1 and 100)
    or exists (select 1 from unnest(p_serials) as input(serial)
      where serial is null or char_length(btrim(serial)) > 100) then
    raise exception 'invalid inventory unit batch' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text, 0));
  if exists (select 1 from village.inventory_units where request_id = p_request_id) then
    if exists (select 1 from village.inventory_units where request_id = p_request_id and created_by <> p_actor) then
      raise exception 'inventory unit request belongs to another user' using errcode = '42501';
    end if;
  else
    if not exists (select 1 from village.equipment_ledger where equipment_id = p_equipment_id and state <> '보관종료' and equipment_id <> 'SYS-000') then
      raise exception 'active inventory equipment is required' using errcode = '22023';
    end if;

    insert into village.inventory_units (
      request_id, request_item, equipment_id, description, location, condition,
      manufacturer_serial, note, created_by, updated_by
    )
    select p_request_id, ordinal, p_equipment_id, p_description, btrim(p_locations[ordinal::integer]),
      p_condition, btrim(serial), p_note, p_actor, p_actor
    from unnest(p_serials) with ordinality as input(serial, ordinal)
    order by ordinal;
  end if;

  return query select unit.* from village.inventory_units as unit
    where unit.request_id = p_request_id and unit.created_by = p_actor
    order by unit.request_item;
end;
$$;

revoke all on function village.allocate_inventory_units_at_locations(uuid, uuid, text, text, text[], text, text[], text) from public, anon, authenticated;
grant execute on function village.allocate_inventory_units_at_locations(uuid, uuid, text, text, text[], text, text[], text) to service_role;
