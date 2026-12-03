export const FX3_EQUIPMENT_ID = "CAM-001";
export const FX3_LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

export const UNIT_PHOTO_COLUMNS = {
  location: "location_photo_path",
  serial: "serial_photo_path",
  extra: "photo_path",
} as const;

export type UnitPhotoSlot = keyof typeof UNIT_PHOTO_COLUMNS;
export const UNIT_PHOTO_SLOTS = Object.keys(UNIT_PHOTO_COLUMNS) as UnitPhotoSlot[];

export function readUnitPhotoSlot(value: string | null): UnitPhotoSlot | undefined {
  if (value === null) return "extra";
  return UNIT_PHOTO_SLOTS.find((slot) => slot === value);
}
