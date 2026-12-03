alter table village.inventory_units
  add column location_photo_path text,
  add column serial_photo_path text;

-- Cancelled FX3 labels can be chosen explicitly again. Their unit numbers and history stay distinct.
drop index village.inventory_units_field_label_key;
create unique index inventory_units_field_label_key on village.inventory_units (field_label)
  where field_label <> '' and (field_label !~ '^CAM-001 [A-Z]$' or void_reason = '');

create function village.allocate_fx3_inventory_unit(
  p_actor uuid, p_request_id uuid, p_field_label text, p_location text, p_serial text
) returns setof village.inventory_units
language plpgsql set search_path = ''
as $$
declare
  item_name text;
begin
  if p_actor is null or p_request_id is null or coalesce(p_field_label, '') !~ '^CAM-001 [A-Z]$'
    or char_length(btrim(coalesce(p_location, ''))) not between 1 and 100
    or char_length(btrim(coalesce(p_serial, ''))) not between 1 and 100 then
    raise exception 'invalid FX3 inventory unit allocation' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text, 0));

  if exists (select 1 from village.inventory_units where request_id = p_request_id) then
    if not exists (
      select 1 from village.inventory_units
      where request_id = p_request_id and created_by = p_actor and equipment_id = 'CAM-001'
        and field_label = p_field_label and void_reason = ''
        and lower(btrim(manufacturer_serial)) = lower(btrim(p_serial))
    ) then
      raise exception 'inventory unit request has changed' using errcode = '40001';
    end if;
  else
    select name into item_name from village.equipment_ledger
      where equipment_id = 'CAM-001' and state <> '보관종료';
    if not found then
      raise exception 'active inventory equipment is required' using errcode = '22023';
    end if;

    insert into village.inventory_units (
      request_id, request_item, equipment_id, description, location, condition,
      manufacturer_serial, field_label, created_by, updated_by
    ) values (
      p_request_id, 1, 'CAM-001', item_name, btrim(p_location), 'unknown',
      btrim(p_serial), p_field_label, p_actor, p_actor
    );
  end if;

  return query select unit.* from village.inventory_units as unit
    where unit.request_id = p_request_id and unit.created_by = p_actor
      and unit.equipment_id = 'CAM-001' and unit.field_label = p_field_label;
end;
$$;
revoke all on function village.allocate_fx3_inventory_unit(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function village.allocate_fx3_inventory_unit(uuid, uuid, text, text, text) to service_role;
