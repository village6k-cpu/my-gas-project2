export const pickupOptions = ["", "방문", "대리 수령", "퀵", "택배"] as const;
export const dropoffOptions = ["", "방문", "대리 반납", "퀵", "택배"] as const;

export type RentalPreferences = {
  revision: number;
  pickup: string;
  dropoff: string;
  note: string;
  date: string | null;
};

type KitItem = { name: string; qty: number };
export type PreviousRental = {
  checkout: string;
  return: string | null;
  items: (KitItem & { component: boolean })[];
  parts: KitItem[];
};
export type RentalBenefit = {
  n: number; rate: number; earned: string; until: string;
  from: string; min: number; original: number | null;
  state: "available" | "later" | "applying" | "applied"; trade: string | null; final: number | null;
};
export type RentalCard = {
  shared?: boolean; failed?: boolean; rentals: number; points: number;
  earliest: string | null; observed: boolean; undated: number; last: string | null;
  proof: "card" | "enrollment" | "not_student" | null; at: string | null; staff: string | null;
  missed: boolean; next: number; nextRate: number; benefits: RentalBenefit[];
  amount: number | null; canApply: boolean;
};
export type CustomerContinuityData = { membership?: RentalCard | null } & (
  | { status: "shared" | "incomplete" | "none" | "changed" }
  | {
      status: "ok";
      history: PreviousRental[];
      proof: { kind: string; company: string | null; date: string } | null;
      pending: { followup: boolean; equipment: boolean; manager: boolean; billing: boolean };
      preferences: RentalPreferences;
    });

// Only whole catalog items are eligible. Components would be expanded a second time.
// Never silently copy a subset of an old setup into the new availability request.
export function inquiryKit(rental: PreviousRental, names: readonly string[]): KitItem[] {
  const equipment = rental.items.filter(item => item.component === false);
  if (equipment.some(item => !names.includes(item.name) || !Number.isSafeInteger(item.qty) || item.qty <= 0)) return [];
  return equipment.map(({ name, qty }) => ({ name, qty }));
}
