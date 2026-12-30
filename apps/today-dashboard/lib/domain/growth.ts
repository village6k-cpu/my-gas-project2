// 모든 날짜는 한국 시간의 달력일이다. 기간은 from 이상, until 미만으로 통일한다.
export const LAUNCH = "2026-12-28";
export const LENGTHS = [7, 14, 28] as const;
export type Length = (typeof LENGTHS)[number];
export type Mode = "launch" | "recent";
export type Window = { from: string; until: string };
type Booking = { id: string; phone: string; status: string };
type Referral = { first: string; to: string; from: string; approvedName: string };
type Bill = { trade_id: string; billed_amount: number | null; contract_status: string };
type Payment = Bill & { paid_amount: number | null; review_required: boolean };
type Gear = { trade_id: string; qty: number | null; name?: string | null; off_catalog?: boolean };
type Product = { id: number; name: string; alias?: string };
type ProductTotals = { productId: number; name: string; orders: number; units: number };
export type Inputs = {
  contracts: Booking[];
  referrals: Referral[] | null;
  bills: Bill[] | null;
  payments?: Payment[] | null;
  gear: Gear[] | null;
  catalog?: Product[] | null;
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
export function selectedIds(contracts: Booking[], today: string, includeLive = false) {
  const windows = comparisonWindows(today);
  if (includeLive) windows.push({ from: today, until: addDays(today, 1) });
  return contracts
    .filter((c) => {
      if (!confirmed(c.status)) return false;
      const day = registration(c.id);
      return windows.some((w) => within(day, w));
    })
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

// 홈페이지의 공개 이름과 명시된 별칭만 사용한다. 중복 ID와 여러 모델에 걸친 별칭은 추정하지 않는다.
const productKey = (name: string) =>
  name
    .normalize("NFKC")
    .replace(/[\s\u200b]/g, "")
    .toLowerCase();
function catalogIndex(products: Inputs["catalog"]) {
  if (!Array.isArray(products)) return null;
  const index = new Map<string, Product | null>();
  const valid = products.filter(
    (p) => Number.isInteger(p?.id) && p.id > 0 && p.id <= 9999 && typeof p.name === "string" && p.name.trim(),
  );
  for (const p of uniqueValues(valid, (item) => String(item.id)).values()) {
    if (!p) continue;
    for (const label of [p.name, p.alias]) {
      if (typeof label !== "string") continue;
      const key = productKey(label);
      if (key) index.set(key, index.has(key) && index.get(key)?.id !== p.id ? null : p);
    }
  }
  return index.size ? index : null;
}

export function buildGrowth(input: Inputs, today: string, readAt: string) {
  const contracts = input.contracts
    .filter((c) => confirmed(c.status))
    .map((c) => ({ ...c, day: registration(c.id) }))
    .filter((c) => !!c.day && c.day <= today)
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!contracts.length || new Set(contracts.map((c) => c.id)).size !== contracts.length)
    throw new Error("계약마스터 거래번호 확인 필요");
  const bills = uniqueValues(input.bills ?? [], (r) => r.trade_id);
  const payments = uniqueValues(input.payments ?? [], (r) => r.trade_id);
  const invitations = uniqueValues(input.referrals ?? [], (r) => r.to);
  const gear = new Map<string, number | null>();
  const catalog = input.gear === null ? null : catalogIndex(input.catalog);
  // 한 거래에 같은 장비가 여러 줄이어도 예약 건수는 1, 수량은 합산한다.
  const items = new Map<string, Map<Product, number>>();
  for (const { trade_id: id, qty, name, off_catalog } of input.gear ?? []) {
    const prior = gear.get(id);
    if (prior === null || qty === null || !Number.isSafeInteger(qty) || qty < 1) {
      gear.set(id, null);
      items.delete(id);
      continue;
    }
    gear.set(id, (prior ?? 0) + qty);
    const product = !off_catalog && typeof name === "string" && catalog?.get(productKey(name));
    if (!product) continue;
    const lines = items.get(id) ?? new Map<Product, number>();
    lines.set(product, (lines.get(product) ?? 0) + qty);
    items.set(id, lines);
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
    // 현재 수납 원장의 실제 수납액만 집계한다. 차액 조정이나 '입금완료' 표시로 금액을 추정하지 않는다.
    const account = payments.get(c.id);
    const paid =
      account &&
      amount !== null &&
      account.billed_amount === amount &&
      confirmed(account.contract_status) &&
      account.review_required === false &&
      account.paid_amount !== null &&
      Number.isSafeInteger(account.paid_amount) &&
      account.paid_amount >= 0
        ? account.paid_amount
        : null;
    return {
      day: c.day,
      known,
      repeat,
      invited,
      amount,
      paid,
      qty: gear.get(c.id) ?? null,
      items: items.get(c.id),
    };
  });
  const sum = (set: typeof bookings) => set.reduce((n, r) => n + (r.amount ?? 0), 0);
  const value = (set: typeof bookings) =>
    input.bills === null || (set.length && !set.some((r) => r.amount !== null)) ? null : sum(set);
  const byDay = new Map<string, typeof bookings>();
  for (const row of bookings) {
    const bucket = byDay.get(row.day) ?? [];
    bucket.push(row);
    byDay.set(row.day, bucket);
  }
  function dayTotals(day: string) {
    const rows = byDay.get(day) ?? [];
    return {
      day,
      orders: rows.length,
      priced: rows.filter((r) => r.amount !== null).length,
      revenue: value(rows),
    };
  }
  function summarize(window: Window, compareItems = false) {
    const rows: typeof bookings = [];
    const daily = [];
    const products = new Map<number, ProductTotals>();
    const pairs = new Map<number, Map<number, number>>();
    let catalogUnits = 0;
    for (let day = window.from; day < window.until && day < today; day = addDays(day, 1)) {
      daily.push(dayTotals(day));
      for (const row of byDay.get(day) ?? []) {
        rows.push(row);
        if (!row.items) continue;
        for (const [product, qty] of row.items) {
          const total = products.get(product.id) ?? {
            productId: product.id,
            name: product.name,
            orders: 0,
            units: 0,
          };
          total.orders++;
          total.units += qty;
          catalogUnits += qty;
          products.set(product.id, total);
          if (compareItems && row.items.size > 1) {
            const partners = pairs.get(product.id) ?? new Map<number, number>();
            for (const other of row.items.keys()) {
              if (other.id !== product.id) partners.set(other.id, (partners.get(other.id) ?? 0) + 1);
            }
            pairs.set(product.id, partners);
          }
        }
      }
    }
    const orders = rows.length;
    const priced = rows.filter((r) => r.amount !== null);
    const matched = rows.filter((r) => r.paid !== null);
    const known = rows.filter((r) => r.known).length;
    const returning = rows.filter((r) => r.repeat);
    const invited = rows.filter((r) => r.invited);
    const withGear = rows.filter((r) => r.qty !== null);
    const units = withGear.reduce((n, r) => n + (r.qty ?? 0), 0);
    const summary = {
      ...window,
      daily,
      catalogUnits: catalog ? catalogUnits : null,
      orders,
      priced: priced.length,
      revenue: value(rows),
      matched: matched.length,
      received: matched.length ? matched.reduce((n, r) => n + (r.paid ?? 0), 0) : null,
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
    // 한 예약의 상세 구성을 공개하지 않고 별개 예약에서 두 번 이상 등장한 조합만 제시한다.
    const together: Record<number, { id: number; count: number }[]> = {};
    for (const [id, partners] of pairs) {
      const list = Array.from(partners, ([id, count]) => ({ id, count }))
        .filter((x) => x.count >= 2)
        .sort((a, b) => b.count - a.count || a.id - b.id)
        .slice(0, 5);
      if (list.length) together[id] = list;
    }
    return { summary, products, together };
  }
  const compare = (mode: Mode, length: Length) => {
    const { before, after, days } = periods(today, mode, length);
    const a = summarize(before);
    const b = after ? summarize(after, true) : null;
    const equipment =
      !catalog || !b
        ? null
        : Array.from(new Set([...a.products.keys(), ...b.products.keys()]), (productId) => {
            const prior = a.products.get(productId);
            const current = b.products.get(productId);
            return {
              productId,
              name: current?.name ?? prior!.name,
              orders: current?.orders ?? 0,
              units: current?.units ?? 0,
              priorOrders: prior?.orders ?? 0,
              priorUnits: prior?.units ?? 0,
            };
          }).sort((x, y) => y.orders - x.orders || y.units - x.units || x.productId - y.productId);
    return { length, days, before: a.summary, after: b?.summary ?? null, equipment, together: b?.together ?? {} };
  };
  return {
    today,
    live: dayTotals(today),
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
