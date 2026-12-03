-- The observed total is independent of how many individual labels already have records.
alter table village.inventory_unit_audit_checks
  add column counted_total integer check (counted_total is null or (counted_total between 0 and 9999 and result = 'checked'));

create function village.record_inventory_unit_audit_quantity(
  p_actor uuid,
  p_equipment_id text,
  p_result text,
  p_note text,
  p_unit_numbers bigint[],
  p_previous_checked_at timestamptz,
  p_counted_total integer,
  p_apply_to_ledger boolean,
  p_expected_ledger_total integer,
  p_actor_label text
) returns village.inventory_unit_audit_checks
language plpgsql set search_path = ''
as $$
declare
  v_units bigint[];
  v_previous timestamptz;
  v_note text := btrim(coalesce(p_note, ''));
  v_row village.inventory_unit_audit_checks;
  v_ledger village.equipment_ledger;
  v_status text;
begin
  if p_actor is null or p_unit_numbers is null
    or p_result is null or p_result not in ('checked', 'rented', 'offsite', 'not_found', 'uncertain')
    or (p_result = 'not_found' and cardinality(p_unit_numbers) <> 0)
    or (p_counted_total is not null and (p_result <> 'checked' or p_counted_total not between 0 and 9999))
    or ((p_result <> 'checked' or (cardinality(p_unit_numbers) = 0 and p_counted_total is null)) and v_note = '')
    or (p_apply_to_ledger is true and (p_counted_total is null or nullif(btrim(p_actor_label), '') is null)) then
    raise exception 'invalid audit check' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('inventory-unit-audit:' || p_equipment_id, 0));
  if p_apply_to_ledger is true then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('village.inventory_audit.full_shop', 0));
    if exists (select 1 from village.inventory_audit_sessions where mode = 'full_shop' and status = 'draft') then
      raise exception 'inventory ledger locked' using errcode = '40001';
    end if;
  end if;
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

  if p_apply_to_ledger is true then
    select * into v_ledger from village.equipment_ledger
    where equipment_id = p_equipment_id and state <> '보관종료' for update;
    if not found or v_ledger.stock_total is distinct from p_expected_ledger_total then
      raise exception 'inventory ledger changed' using errcode = '40001';
    end if;
    if v_ledger.stock_maint > p_counted_total then
      raise exception 'inventory maintenance exceeds total' using errcode = '22023';
    end if;
    v_status := case
      when v_ledger.stock_maint > 0 or v_ledger.state <> '정상'
        or coalesce(jsonb_array_length(v_ledger.open_issues), 0) > 0 then 'attention'
      else 'verified'
    end;
    update village.equipment_ledger
      set stock_total = p_counted_total, verify_status = v_status,
          last_verified_at = clock_timestamp(), last_verified_by = p_actor_label
      where equipment_id = p_equipment_id;
    insert into village.equipment_events (equipment_id, type, payload, actor)
      values (
        p_equipment_id,
        case when v_ledger.stock_total is distinct from p_counted_total then 'count_fixed' else 'verified' end,
        jsonb_build_object('before', jsonb_build_object('stock_total', v_ledger.stock_total, 'verify_status', v_ledger.verify_status),
          'after', jsonb_build_object('stock_total', p_counted_total, 'verify_status', v_status), 'note', v_note),
        p_actor_label
      );
  end if;

  insert into village.inventory_unit_audit_checks (equipment_id, result, note, unit_numbers, checked_at, checked_by, counted_total)
  values (p_equipment_id, p_result, v_note, v_units, clock_timestamp(), p_actor, p_counted_total)
  on conflict (equipment_id) do update set
    result = excluded.result, note = excluded.note, unit_numbers = excluded.unit_numbers,
    checked_at = excluded.checked_at, checked_by = excluded.checked_by, counted_total = excluded.counted_total
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function village.record_inventory_unit_audit_quantity(uuid, text, text, text, bigint[], timestamptz, integer, boolean, integer, text) from public, anon, authenticated;
grant execute on function village.record_inventory_unit_audit_quantity(uuid, text, text, text, bigint[], timestamptz, integer, boolean, integer, text) to service_role;

-- Keep older clients working and clear an explicit quantity when they replace the check.
create or replace function village.record_inventory_unit_audit_check(
  p_actor uuid, p_equipment_id text, p_result text, p_note text,
  p_unit_numbers bigint[], p_previous_checked_at timestamptz
) returns village.inventory_unit_audit_checks
language sql set search_path = ''
as $$
  select * from village.record_inventory_unit_audit_quantity(
    p_actor, p_equipment_id, p_result, p_note, p_unit_numbers, p_previous_checked_at,
    null, false, null, null
  );
$$;
