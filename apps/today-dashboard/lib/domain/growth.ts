// 모든 날짜는 한국 시간의 달력일이다. 기간은 from 이상, until 미만으로 통일한다.
export const LAUNCH = "2026-12-28";
export const LENGTHS = [7, 14, 28] as const;
export type Length = (typeof LENGTHS)[number];
export type Mode = "launch" | "recent";
export type Window = { from: string; until: string };
type Booking = { id: string; phone: string; status: string };
type Referral = { first: string; to: string; from: string; approvedName: string };
type Bill = { trade_id: string; billed_amount: number | null; contract_status: string };
type Gear = { trade_id: string; qty: number | null };
export type Inputs = {
  contracts: Booking[];
  referrals: Referral[] | null;
  bills: Bill[] | null;
  gear: Gear[] | null;
};
export function koreaDay(now = Date.now()) {
  return new Date(now + 9 * 3600000).toISOString().slice(0, 10);
}
export function addDays(day: string, n: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
}
export function registration(id: string) {
  if (!/^\d{6}-\d{3}$/.test(id)) return "";
  const day = "20" + id.slice(0, 2) + "-" + id.slice(2, 4) + "-" + id.slice(4, 6);
  return Number.isFinite(Date.parse(day)) && addDays(day, 0) === day ? day : "";
}

export function periods(today: string, mode: Mode, length: Length) {
  const start = addDays(LAUNCH, 1);
  const end = addDays(start, length);
  const elapsed = Math.max(0, Math.min(length, Math.round((Date.parse(today) - Date.parse(start)) / 86400000)));
  const days = mode === "recent" ? length : elapsed;
  const boundary = mode === "recent" ? addDays(today, -length) : LAUNCH;
  const before = { from: addDays(boundary, -(days || length)), until: boundary };
  const after =
    mode === "recent"
      ? { from: boundary, until: today }
      : days
        ? { from: start, until: days === length ? end : today }
        : null;
  return { days, before, after };
}

export function comparisonWindows(today: string) {
  const windows: Window[] = [];
  for (const mode of ["launch", "recent"] as const)
    for (const length of LENGTHS) {
      const { before, after } = periods(today, mode, length);
      windows.push(before);
      if (after) windows.push(after);
    }
  return windows;
}
const within = (day: string, w: Window) => day >= w.from && day < w.until;
const confirmed = (s: string) => /^(예약|반출|반납완료)$/.test(s);
export function selectedIds(contracts: Booking[], today: string) {
  const windows = comparisonWindows(today);
  return contracts
    .filter((c) => confirmed(c.status) && windows.some((w) => within(registration(c.id), w)))
    .map((c) => c.id);
}

function uniqueValues<T>(rows: T[], key: (x: T) => string) {
  const found = new Map<string, T | null>();
  for (const row of rows) {
    const id = key(row);
    found.set(id, found.has(id) ? null : row);
  }
  return found;
}

export function buildGrowth(input: Inputs, today: string, readAt: string) {
  const contracts = input.contracts
    .filter((c) => confirmed(c.status))
    .map((c) => ({ ...c, day: registration(c.id) }))
    .filter((c) => !!c.day && c.day < today)
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!contracts.length || new Set(contracts.map((c) => c.id)).size !== contracts.length)
    throw new Error("계약마스터 거래번호 확인 필요");
  const bills = uniqueValues(input.bills ?? [], (r) => r.trade_id);
  const invitations = uniqueValues(input.referrals ?? [], (r) => r.to);
  const gear = new Map<string, number | null>();
  for (const { trade_id: id, qty } of input.gear ?? []) {
    const prior = gear.get(id);
    gear.set(
      id,
      prior === null || qty === null || !Number.isSafeInteger(qty) || qty < 1 ? null : (prior ?? 0) + qty,
    );
  }

  // 비교 구간을 자르기 전에 계약 이력 전체에서 같은 연락처의 이전 확정 건을 찾는다.
  const visited = new Set<string>();
  const bookings = contracts.map((c) => {
    const known = !!c.phone;
    const repeat = known && visited.has(c.phone);
    if (known) visited.add(c.phone);
    const link = known ? invitations.get(c.phone) : null;
    const invited = !!link && link.first === c.id && link.from !== c.phone && !!(link.from || link.approvedName);
    const bill = bills.get(c.id);
    const amount =
      bill &&
      confirmed(bill.contract_status) &&
      bill.billed_amount !== null &&
      Number.isSafeInteger(bill.billed_amount) &&
      bill.billed_amount >= 0
        ? bill.billed_amount
        : null;
    return { day: c.day, known, repeat, invited, amount, qty: gear.get(c.id) ?? null };
  });
  function summarize(window: Window) {
    const rows = bookings.filter((r) => within(r.day, window));
    const orders = rows.length;
    const priced = rows.filter((r) => r.amount !== null);
    const sum = (set: typeof rows) => set.reduce((n, r) => n + (r.amount ?? 0), 0);
    const value = (set: typeof rows) =>
      input.bills === null || (set.length && !set.some((r) => r.amount !== null)) ? null : sum(set);
    const known = rows.filter((r) => r.known).length;
    const returning = rows.filter((r) => r.repeat);
    const invited = rows.filter((r) => r.invited);
    const withGear = rows.filter((r) => r.qty !== null);
    const units = withGear.reduce((n, r) => n + (r.qty ?? 0), 0);
    return {
      ...window,
      orders,
      priced: priced.length,
      revenue: value(rows),
      ticket: priced.length ? sum(priced) / priced.length : null,
      quotes: withGear.length,
      units,
      perQuote: withGear.length ? units / withGear.length : null,
      known,
      repeats: returning.length,
      repeatRate: known ? (returning.length * 100) / known : null,
      invited: input.referrals === null ? null : invited.length,
      repeatRevenue: value(returning),
      inviteRevenue: input.referrals === null ? null : value(invited),
      repeatPriced: returning.filter((r) => r.amount !== null).length,
      invitePriced: invited.filter((r) => r.amount !== null).length,
    };
  }
  const compare = (mode: Mode, length: Length) => {
    const { before, after, days } = periods(today, mode, length);
    return { length, days, before: summarize(before), after: after ? summarize(after) : null };
  };
  return {
    today,
    readAt,
    firstDay: contracts[0].day,
    missing: { ledger: input.bills === null, gear: input.gear === null, referrals: input.referrals === null },
    launch: LENGTHS.map((n) => compare("launch", n)),
    recent: LENGTHS.map((n) => compare("recent", n)),
  };
}
export type GrowthData = ReturnType<typeof buildGrowth>;
export type Summary = GrowthData["recent"][number]["before"];

// 건수 변화를 이전 평균 단가로 먼저 환산하고, 남은 차이는 단가 변화로 분해한다.
export function decompose(a: Summary, b: Summary) {
  if (a.revenue === null || b.revenue === null || a.ticket === null || b.ticket === null) return null;
  const volume = Math.round((b.priced - a.priced) * a.ticket);
  return { volume, ticket: b.revenue - a.revenue - volume };
}

// 표는 표시 정밀도로 맞춘 두 값의 차이를 사용하고 청구액 분해에는 원본을 유지한다.
export function displayedChange(before: number | null, after: number | null, digits: number) {
  if (before === null || after === null) return null;
  return Number((Number(after.toFixed(digits)) - Number(before.toFixed(digits))).toFixed(digits));
}
