export type AuditCondition = "normal" | "repair" | "damaged" | "unknown";
export const RETURN_ZONE = "반납존";

export function isReturnZone(location: string) {
  return /^반납\s*(?:존|구역)(?=$|[\s/·:()])/u.test(location.trim());
}

export type CountedUnit = {
  unitNo: number;
  equipmentId: string | null;
  componentName?: string;
  condition: AuditCondition;
  location: string;
  markedAt: string | null;
  voidReason: string;
};

export type UnitAuditCounts = {
  unitNumbers: number[];
  found: number;
  marked: number;
  inReturnZone: number;
  conditions: Record<AuditCondition, number>;
  locations: Set<string>;
};

export function countAuditUnits(units: CountedUnit[]) {
  const byEquipment = new Map<string, UnitAuditCounts>();
  const componentsByEquipment = new Map<string, number>();
  let found = 0;
  let marked = 0;
  let unassigned = 0;

  for (const unit of units) {
    if (unit.voidReason) continue;
    found++;
    if (unit.markedAt) marked++;
    if (!unit.equipmentId) {
      unassigned++;
      continue;
    }
    if (unit.componentName) {
      componentsByEquipment.set(unit.equipmentId, (componentsByEquipment.get(unit.equipmentId) ?? 0) + 1);
      continue;
    }

    let item = byEquipment.get(unit.equipmentId);
    if (!item) {
      item = { unitNumbers: [], found: 0, marked: 0, inReturnZone: 0, conditions: { normal: 0, repair: 0, damaged: 0, unknown: 0 }, locations: new Set() };
      byEquipment.set(unit.equipmentId, item);
    }
    item.unitNumbers.push(unit.unitNo);
    item.found++;
    if (unit.markedAt) item.marked++;
    if (isReturnZone(unit.location)) item.inReturnZone++;
    item.conditions[unit.condition]++;
    item.locations.add(unit.location);
  }
  for (const item of byEquipment.values()) item.unitNumbers.sort((a, b) => a - b);
  return { byEquipment, componentsByEquipment, found, marked, unassigned };
}

export function currentAuditCheck(check: { unit_numbers: number[] }, numbers: number[]) {
  return check.unit_numbers.length === numbers.length &&
    check.unit_numbers.every((number, index) => number === numbers[index]);
}
