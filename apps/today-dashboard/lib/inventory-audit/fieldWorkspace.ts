export type SerialReference = {
  serial: string;
  label: string;
  scope: "unit" | "component" | "review";
  componentName: string;
  note: string;
};

type SerialUnit = {
  unitNo: number;
  serial: string;
  componentName?: string;
  voidReason: string;
};

export function serialKey(serial: string) {
  return serial.trim().toLowerCase();
}

export function auditSerialRows<Unit extends SerialUnit>(references: SerialReference[], units: Unit[]) {
  const serials = new Map<string, Unit>();
  const linkedUnitNumbers = new Set<number>();
  const getKey = (component: string, serial: string) => JSON.stringify([component.trim().toLowerCase(), serialKey(serial)]);
  const sortedUnits = units.filter(unit => !unit.voidReason).sort((a, b) => a.unitNo - b.unitNo);
  for (const unit of sortedUnits) {
    if (unit.serial.trim()) serials.set(getKey(unit.componentName ?? "", unit.serial), unit);
  }
  const rows = references
    .filter(reference => reference.scope !== "review")
    .map((reference): { reference: SerialReference | null; unit: Unit | null } => {
      const component = reference.scope === "component" ? reference.componentName : "";
      const unit = (reference.serial.trim() && serials.get(getKey(component, reference.serial))) || null;
      if (unit) linkedUnitNumbers.add(unit.unitNo);
      return { reference, unit };
    });

  for (const unit of sortedUnits) {
    if (!linkedUnitNumbers.has(unit.unitNo)) rows.push({ reference: null, unit });
  }
  return rows;
}

export const WORKSPACE_KEY = "village:inventory-field-workspace:v1";
export const WORKSPACE_SCROLL_KEY = "village:inventory-field-scroll:v1";

// Keep an unfinished form in this browser tab. Live inventory remains server-owned.
export function readFieldWorkspace<T>(key: string, storage?: Pick<Storage, "getItem">): T | null {
  try {
    const value = (storage ?? window.sessionStorage).getItem(key);
    return value === null ? null : JSON.parse(value);
  } catch { return null; }
}

export function writeFieldWorkspace(key: string, value: unknown, storage?: Pick<Storage, "setItem">) {
  try { (storage ?? window.sessionStorage).setItem(key, JSON.stringify(value)); }
  catch { /* browser storage may be unavailable; keep the live form usable */ }
}
