-- Per-item audit closure records the scope that was checked. Physical quantities
-- always derive from inventory_units; the closure never adds to those quantities.
create table village.inventory_unit_audit_checks (
  equipment_id text primary key references village.equipment_ledger(equipment_id) on delete restrict,
  result text not null check (result in ('checked', 'rented', 'offsite', 'not_found', 'uncertain')),
  note text not null default '' check (char_length(note) <= 400),
  unit_numbers bigint[] not null,
  checked_at timestamptz not null default now(),
  checked_by uuid not null,
  check (result = 'checked' or btrim(note) <> '')
);

alter table village.inventory_unit_audit_checks enable row level security;
revoke all on village.inventory_unit_audit_checks from public, anon, authenticated;
grant select, insert, update on village.inventory_unit_audit_checks to service_role;

create function village.record_inventory_unit_audit_check(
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
  from village.inventory_units where equipment_id = p_equipment_id and void_reason = '';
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

revoke all on function village.record_inventory_unit_audit_check(uuid, text, text, text, bigint[], timestamptz) from public, anon, authenticated;
grant execute on function village.record_inventory_unit_audit_check(uuid, text, text, text, bigint[], timestamptz) to service_role;
