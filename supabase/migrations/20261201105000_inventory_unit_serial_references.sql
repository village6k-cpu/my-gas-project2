-- Prior serials are lookup candidates. They do not create units or count as a new sighting.
create table village.inventory_unit_serial_refs (
  equipment_id text not null references village.equipment_ledger(equipment_id) on delete restrict,
  manufacturer_serial text not null check (char_length(btrim(manufacturer_serial)) between 1 and 100),
  serial_key text generated always as (lower(btrim(manufacturer_serial))) stored,
  legacy_label text not null default '' check (char_length(legacy_label) <= 80),
  source_row integer not null check (source_row >= 3),
  primary key (equipment_id, serial_key)
);

alter table village.inventory_unit_serial_refs enable row level security;
revoke all on village.inventory_unit_serial_refs from public, anon, authenticated;
grant select on village.inventory_unit_serial_refs to service_role;
