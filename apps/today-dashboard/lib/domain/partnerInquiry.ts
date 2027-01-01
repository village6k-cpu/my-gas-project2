// 재고 점검에서 이미 확정 외부 물량·반납분을 뺀 뒤 남은 부족 구간만 사용한다.
type Booking = { tid?: string; customer?: string; from?: string; to?: string; qty?: number; name?: string };
export type RiskAlert = {
  equipment?: string; stock?: number; booked?: number; overBy?: number; severity?: string;
  kind?: string; reason?: string; start?: string; end?: string; component?: string;
  candidates?: string[]; bookings?: Booking[];
};
type Line = { id: string; customer: string; from: number; until: number; equipment: string; qty: number; unit: string };
const minute = 60_000;

export function currentInventory(generatedAt?: string, now = Date.now()) {
  const age = now - Date.parse(generatedAt || "");
  return age >= -minute && age <= 3 * minute;
}

function instant(value?: string) {
  return value && /T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
}

export function durationText(ms: number) {
  const minutes = Math.round(ms / minute);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  return [days && days + "일", hours && hours + "시간", minutes % 60 && minutes % 60 + "분"].filter(Boolean).join(" ");
}

// 업체별 요금이 없으므로 각 예약의 전체 대여 시간 × 외부 수량을 최소화한다.
// 이 카드의 부족 구간만 겹치는 임의의 짧은 기간으로 바꿔 문의하지 않는다.
export function inquiryPlan(alert: RiskAlert, first?: string) {
  const { stock, booked, overBy, bookings, equipment } = alert;
  const start = instant(alert.start), end = instant(alert.end);
  if (alert.kind !== "shortage" || alert.severity !== "conflict" || !equipment?.trim() ||
      /[\r\n]/.test(equipment) || !bookings?.length || !(start < end) ||
      stock == null || !Number.isSafeInteger(stock) || stock < 0 ||
      !booked || !Number.isSafeInteger(booked) || !overBy || overBy < 1 || booked - stock !== overBy) return null;

  const options: Line[] = [];
  const unit = /바디|카메라|캠코더|드론|무선마이크|uwp[- ]?d/i.test(equipment) ? "대" : "개";
  for (const b of bookings) {
    const from = instant(b.from), until = instant(b.to);
    if (!(from <= start && until >= end) || !b.qty || !Number.isSafeInteger(b.qty) || b.qty < 1) return null;
    const id = JSON.stringify([b.tid, b.customer, from, until]);
    const match = options.find(x => x.id === id);
    if (match) match.qty += b.qty;
    else options.push({ id, customer: b.customer || "예약", from, until, equipment: equipment.trim(), qty: b.qty, unit });
  }
  if (options.reduce((n, b) => n + b.qty, 0) !== booked) return null;
  const duration = (b: Line) => b.until - b.from;
  options.sort((a,b) => duration(a) - duration(b) || b.qty - a.qty || a.from - b.from);
  const chosen = options.find(b => b.id === first) ?? options[0];
  let needed = overBy;
  const lines: Line[] = [];
  for (const b of [chosen, ...options.filter(o => o !== chosen)]) {
    const qty = Math.min(needed, b.qty);
    lines.push({ ...b, qty });
    needed -= qty;
    if (!needed) break;
  }
  const alternative = options.find(b => b !== chosen && b.qty >= overBy);
  const saved = lines.length === 1 && chosen === options[0] && alternative
    ? duration(alternative) - duration(chosen) : 0;
  return { lines, options, saved, start, end };
}

export function inquiryPeriod({ from, until }: Pick<Line, "from" | "until">) {
  const local = (ms: number) => {
    const d = new Date(ms + 9 * 60 * minute);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(),
      time: d.getUTCHours() + "시" + (d.getUTCMinutes() ? " " + d.getUTCMinutes() + "분" : "") };
  };
  const a = local(from), b = local(until);
  const year = a.y !== b.y, month = year || a.m !== b.m, day = month || a.d !== b.d;
  return (year ? a.y + "년 " : "") + a.m + "월 " + a.d + "일 " + a.time + " - " +
    (year ? b.y + "년 " : "") + (month ? b.m + "월 " : "") + (day ? b.d + "일 " : "") + b.time;
}

// 복사할 본문에는 고객, 거래번호, 내부 메모, 보유·예약 총수량을 넣지 않는다.
export function inquiryText(lines: Line[]) {
  const periods = new Map<string, Map<string, Pick<Line, "qty" | "unit">>>();
  for (const line of [...lines].sort((a,b) => a.from - b.from || a.until - b.until)) {
    const period = inquiryPeriod(line);
    const items = periods.get(period) ?? new Map<string, Pick<Line, "qty" | "unit">>();
    items.set(line.equipment, { qty: (items.get(line.equipment)?.qty ?? 0) + line.qty, unit: line.unit });
    periods.set(period, items);
  }
  const requests = [...periods].map(([period, items]) => period + " " +
    [...items].map(([name, item]) => name + " " + item.qty + item.unit).join(", "));
  return "[예약] " + requests.join("\n") + "\n가능할까요?";
}
