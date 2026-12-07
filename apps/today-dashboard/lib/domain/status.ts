// 상태/시간 헬퍼 — 한국어 시간 정렬, 확인필요 집계, 인계 요약

import type { EquipmentItem, ReturnCount, Trade, TabKey, Phase } from "./types";
import { packingBlockers, packingGroups, packingSourceIds, packingPreparationTrade } from "./packing";

function equipmentActualName(item: EquipmentItem): string {
  return String(item.actualName || item.name || "").trim();
}

function equipmentActualTakenQty(item: EquipmentItem): number {
  const value = item.actualTakenQty ?? item.takenQty ?? item.qty;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
}

const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];

const reservationClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Seoul", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  second: "2-digit", fractionalSecondDigits: 3,
});
// 시각 문자열의 해석은 체크 상태와 무관하다. 동일 일시를 매 카드 갱신마다 재파싱하지 않는다.
const reservationPartsCache = new Map<string, Record<string, string> | null>();
function reservationParts(iso: string): Record<string, string> | null {
  const cacheKey = String(iso || "");
  if (reservationPartsCache.has(cacheKey)) return reservationPartsCache.get(cacheKey)!;
  // GAS의 시간대 없는 일시는 매장 한국 시각이다. 브라우저/서버의 시간대를 적용하지 않는다.
  let value = String(iso || "").trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value)) value += "+09:00";
  const date = new Date(value);
  const parts = Number.isNaN(date.getTime()) ? null : Object.fromEntries(reservationClock.formatToParts(date).map(part => [part.type, part.value]));
  if (reservationPartsCache.size >= 2048) reservationPartsCache.delete(reservationPartsCache.keys().next().value!);
  reservationPartsCache.set(cacheKey, parts);
  return parts;
}
function isReservationMidnight(p: Record<string, string>): boolean {
  return p.hour === "00" && p.minute === "00" && p.second === "00" && p.fractionalSecond === "000";
}

/** 운영 일정은 정확한 자정을 전날 24:00으로 묶는다. 저장된 시각/대여기간은 바꾸지 않는다. */
export function reservationDay(iso: string): string {
  const p = reservationParts(iso);
  if (!p) return "";
  const day = `${p.year}-${p.month}-${p.day}`;
  return isReservationMidnight(p) ? addDays(day, -1) : day;
}

export function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
export function parseYmd(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(s: string, n: number): string {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}
export function formatDateLabel(s: string): string {
  const d = parseYmd(s);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAY[d.getDay()]})`;
}
export function shortDate(iso: string): string {
  const day = reservationDay(iso);
  return day ? `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}` : "—";
}
export function timeLabel(iso: string): string {
  const p = reservationParts(iso);
  if (!p) return "시간 미정";
  const clock = `${p.hour}:${p.minute}`;
  return isReservationMidnight(p) ? "24:00" : clock === "12:00" ? `${clock} (정오)` : clock;
}
export function timeSortKey(iso: string): number {
  const p = reservationParts(iso);
  return p ? (isReservationMidnight(p) ? 1440 : Number(p.hour) * 60 + Number(p.minute)) : Number.POSITIVE_INFINITY;
}
export function timeBand(iso: string): string {
  const p = reservationParts(iso);
  if (!p) return "시간 미정";
  if (isReservationMidnight(p)) return "저녁";
  const h = Number(p.hour);
  if (h < 12) return "오전";
  if (h < 17) return "오후";
  return "저녁";
}

export function phaseForDate(t: Trade, date: string): "checkout" | "checkin" | "both" | "none" {
  const isOut = reservationDay(t.checkoutAt) === date;
  const isIn = reservationDay(t.returnAt) === date;
  if (isOut && isIn) return "both";
  if (isOut) return "checkout";
  if (isIn) return "checkin";
  return "none";
}

/** 반납완료로 완전히 마감된 카드만 구조 변경을 잠근다. 반출완료/반출중에는 계속 편집 가능하다. */
export function isCheckoutBaselineLocked(t: Trade): boolean {
  return t.returnDone || t.contractStatus === "반납완료";
}

// ── 반납: 품목 종류별 합산 ──────────────────────────────────────
export interface AggReturn {
  name: string;
  scheduleId: string;
  category?: string;
  expected: number; // 나간 수량(부분픽업 반영)
  onsiteQty: number;
  count: ReturnCount; // 반납 상태
}

const EMPTY_RC: ReturnCount = { good: 0, damaged: 0, lost: 0 };

/** 반납 상태는 scheduleId 단위(returnCounts[scheduleId])로 기록 — 세트 구성품 개별 추적 */
export function rcOf(t: Trade, scheduleId: string): ReturnCount {
  return t.returnCounts?.[scheduleId] ?? EMPTY_RC;
}

/** 거래의 나간 품목을 줄(scheduleId) 단위로 — 세트 묶음/시트순서 보존, 집계·진행도용.
 *  체크리스트가 실제로 렌더하는 '체크 가능한 행'(checkableItems)과 동일 집합을 사용해
 *  진행도 카운트와 화면 줄 수가 항상 일치하도록 한다.
 *  (세트 대표행 = 실제 메인 장비면 포함, 단순 번들 라벨이면 제외) */
export function aggregateReturns(t: Trade): AggReturn[] {
  const managed = packingSourceIds(t.packing);
  const legacy = checkableItems(t, "checkin").filter(e => !managed.has(e.scheduleId)).map((e) => {
    const qty = equipmentActualTakenQty(e);
    return { name: equipmentActualName(e), scheduleId: e.scheduleId, category: e.category, expected: qty, onsiteQty: e.onsite ? qty : 0, count: rcOf(t, e.scheduleId) };
  });
  return [...legacy, ...packingGroups(t.packing).map(g => ({ name: g.name, scheduleId: `packing:${g.id}`, expected: g.expected, onsiteQty: 0, count: g.count }))];
}

/** 품목을 세트 단위로 묶음 (반출/반납 공통). 세트명 있는 것끼리, 단품은 연속해서 한 묶음. */
export interface SetGroup {
  key: string;
  setName?: string; // 있으면 세트 박스, 없으면 단품 묶음
  header?: EquipmentItem; // 첫 세트 대표행(호환용)
  headers: EquipmentItem[]; // 같은 세트명으로 독립 반출된 대표행을 모두 보존
  rows: EquipmentItem[]; // 구성품/단품
}

function setKeyOf(value?: string | null): string {
  return String(value ?? "").trim().replace(/\s+/g, "").toLowerCase();
}

function sameSetKey(a?: string | null, b?: string | null): boolean {
  const ak = setKeyOf(a);
  return !!ak && ak === setKeyOf(b);
}

export function groupBySet(items: EquipmentItem[]): SetGroup[] {
  const groups: SetGroup[] = [];
  const bySet = new Map<string, SetGroup>();
  const setNameByKey = new Map<string, string>();
  items.forEach((e) => {
    if (e.setName) setNameByKey.set(setKeyOf(e.setName), e.setName);
  });

  for (const e of items) {
    const inferredSetName = e.setName ?? setNameByKey.get(setKeyOf(e.name));
    if (inferredSetName) {
      const inferredSetHeader = !!e.isSetHeader || (!e.setName && sameSetKey(e.name, inferredSetName));
      const groupKey = setKeyOf(inferredSetName);
      let g = bySet.get(groupKey);
      if (!g) {
        g = { key: "set:" + inferredSetName, setName: inferredSetName, headers: [], rows: [] };
        bySet.set(groupKey, g);
        groups.push(g);
      }
      if (inferredSetHeader) {
        const header = { ...e, setName: inferredSetName, isSetHeader: true };
        g.headers.push(header);
        if (!g.header) g.header = header;
      }
      else g.rows.push(e);
    } else {
      const last = groups[groups.length - 1];
      if (last && !last.setName) last.rows.push(e); // 연속 단품 합침
      else groups.push({ key: "loose:" + e.scheduleId, headers: [], rows: [e] });
    }
  }
  return groups;
}

/** 세트 묶음에서 '단일 컨트롤 행'(체크박스 하나로 세트 전체를 다루는 단품형 세트) 추출.
 *  구성품이 없거나(대표행만), 구성품 1개가 세트명과 동일하면 그 행 하나만 컨트롤로 노출. */
export function singleControllableSetItem(g: SetGroup): EquipmentItem | null {
  if (!g.setName) return null;
  if (g.rows.length === 0) return g.headers.length === 1 ? g.headers[0] : null;
  if (g.rows.length === 1 && sameSetKey(g.rows[0].name, g.setName) && realDeviceHeaders(g).length === 0) return g.rows[0];
  return null;
}

// '~세트/셋업/패키지' 처럼 묶음 자체를 가리키는 라벨 — 대표행이 실제 장비가 아님
const BUNDLE_LABEL_RE = /세트|셋트|셋업|패키지|풀구성/;

/** 구성품이 있는 세트의 대표행(g.header)이 '실제 메인 장비'인지 판정.
 *  - 이름이 번들 라벨(~세트/셋업/패키지)이면 메인 장비 아님(제목으로만)
 *  - 구성품 중 대표행 이름과 포함관계인 것이 있으면(예: '소니 FX6 바디' ⊂ '소니 FX6 바디세트')
 *    그 구성품이 실제 본체이므로 대표행은 라벨로 취급
 *  - 그 외(예: '스몰HD 인디7' + 구성품 'D탭')는 대표행 자체가 메인 장비 → 체크 대상 */
export function isRealDeviceHeader(header: EquipmentItem | undefined, rows: EquipmentItem[]): boolean {
  if (!header) return false;
  const hk = setKeyOf(header.name);
  if (!hk) return false;
  if (BUNDLE_LABEL_RE.test(String(header.name).replace(/\s+/g, ""))) return false;
  for (const r of rows) {
    const rk = setKeyOf(r.name);
    if (rk && (hk.includes(rk) || rk.includes(hk))) return false;
  }
  return true;
}

/** 같은 세트명 아래 중복 대표행을 덮어쓰지 않고, 실제 장비인 대표행을 모두 반환한다. */
export function realDeviceHeaders(g: SetGroup): EquipmentItem[] {
  if (!g.setName) return [];
  if (g.rows.length === 0) return g.headers;
  return g.headers.filter((header) => isRealDeviceHeader(header, g.rows));
}

/** 한 묶음 리스트를 체크리스트가 렌더하는 '체크 가능한 행' 순서대로 평탄화 (렌더링과 동일 규칙) */
function flatGroupCheckable(list: EquipmentItem[]): EquipmentItem[] {
  const out: EquipmentItem[] = [];
  for (const g of groupBySet(list)) {
    if (g.setName) {
      const single = singleControllableSetItem(g);
      if (single) {
        out.push(single);
        continue;
      }
      out.push(...realDeviceHeaders(g));
      out.push(...g.rows);
    } else {
      out.push(...g.rows);
    }
  }
  return out;
}

/** 체크리스트에 인터랙티브(체크/제외/메모) 행으로 노출되는 품목들 — 진행도 카운트의 단일 소스.
 *  반납은 반출에서 제외된 품목(안 나간 것)은 받을 게 없으므로 뺀다. */
export function checkableItems(t: Trade, phase: "checkout" | "checkin"): EquipmentItem[] {
  const pool = phase === "checkin"
    ? t.equipments.filter((e) => e.checkoutState !== "excluded" && equipmentActualTakenQty(e) > 0)
    : t.equipments;
  // 별도 검수로 이동한 구성품이 본체를 대신하는 행으로 오인되지 않도록 먼저 분리한다.
  const managed = packingSourceIds(t.packing);
  const visible = pool.filter(e => !managed.has(e.scheduleId));
  const booked = visible.filter((e) => !e.onsite);
  const onsite = visible.filter((e) => e.onsite);
  return [...flatGroupCheckable(booked), ...flatGroupCheckable(onsite)];
}

export function missingOf(a: AggReturn): number {
  return Math.max(0, a.expected - a.count.good - a.count.damaged - a.count.lost);
}
export function isReturnDone(a: AggReturn): boolean {
  return a.count.good + a.count.damaged + a.count.lost === a.expected;
}

export interface ReturnCompletionBlocker {
  scheduleId: string;
  name: string;
  expected: number;
  accounted: number;
  missing: number;
  over: number;
}

/**
 * 개별 반납 기록에서 안내할 수량 차이. 직원의 명시적 완료를 막는 조건이 아니다.
 */
export function returnCompletionBlockers(t: Trade): ReturnCompletionBlocker[] {
  // 직원이 완료한 거래를 상세 기록 생략/준비 초안 때문에 다시 미완료로 되살리지 않는다.
  // 실제 기록된 파손·분실은 별도 incident 집계로 계속 표시한다.
  if (t.returnDone) return [];
  const packingPending = packingBlockers(t.packing);
  if (t.packing?.phase === "draft") packingPending.push({ scheduleId: "packing:draft", name: "구성품 준비 미확정", expected: 1, accounted: 0, missing: 1, over: 0 });
  // taken_qty 도입 전 완료된 레거시 거래에는 불변 반출 기준선이 없다. 예약 qty를
  // 사후 기준선처럼 소급 적용하면 과거 완료 카드 수백 건이 확인필요로 부활한다.
  // 기준선이 한 행이라도 시작된 거래(김동민 사고 건 및 향후 반출)만 새 차단을 적용한다.
  if (!checkableItems(t, "checkin").some((e) => Number(e.takenQty ?? 0) > 0 || e.actualTakenQty != null)) return packingPending;
  return aggregateReturns(t)
    .map((a) => {
      const accounted = a.count.good + a.count.damaged + a.count.lost;
      return {
        scheduleId: a.scheduleId,
        name: a.name,
        expected: a.expected,
        accounted,
        missing: Math.max(0, a.expected - accounted),
        over: Math.max(0, accounted - a.expected),
      };
    })
    .filter((a) => a.accounted !== a.expected);
}

export function returnBadge(t: Trade): string | null {
  const aggs = aggregateReturns(t);
  if (aggs.some((a) => a.count.lost > 0)) return "분실";
  if (aggs.some((a) => a.count.damaged > 0)) return "파손";
  if (aggs.some((a) => missingOf(a) > 0 && ((a.count.good + a.count.damaged + a.count.lost) > 0 || Number(a.count.reportedMissing || 0) > 0))) return "미반납";
  return null;
}

// 확인필요로 잡히는 '주된 이유' — 배지 분해용. 한 거래가 여러 조건에 걸려도
// 아래 우선순위로 딱 하나만 대표 이유로 센다(그래서 분해 합계 = 확인필요 총합).
export type AttentionReason = "return_mismatch" | "damage" | "overdue" | "deposit" | "payment" | "risk";

export const ATTENTION_REASON_LABEL: Record<AttentionReason, string> = {
  return_mismatch: "반납수량",
  damage: "파손/분실",
  overdue: "미마감",
  deposit: "보증금",
  payment: "결제",
  risk: "위험",
};

function hasReturnIncidentCounts(t: Trade): boolean {
  return Object.values(t.returnCounts ?? {}).some(c => c.damaged > 0 || c.lost > 0)
    || Object.values(t.packing?.counts ?? {}).some(c => c.damaged > 0 || c.lost > 0);
}

export function attentionReason(t: Trade, date: string): AttentionReason | null {
  // 정상 수량만 있는 거래는 파손/분실 검사를 위해 전체 세트 행을 다시 만들 필요가 없다.
  const aggs = hasReturnIncidentCounts(t) ? aggregateReturns(t) : [];
  // 이미 닫힌 과거 데이터라도 수량이 맞지 않으면 완료로 숨기지 않고 즉시 다시 드러낸다.
  if (t.returnDone && returnCompletionBlockers(t).length > 0) return "return_mismatch";
  if (aggs.some((a) => a.count.damaged > 0 || a.count.lost > 0)) return "damage";
  const overdue = new Date(t.returnAt) < new Date(`${date}T00:00:00`) && !t.returnDone;
  if (overdue) return "overdue";
  if (t.depositStatus && /미|대기|예정/.test(t.depositStatus)) return "deposit";
  if (t.paymentWarning) return "payment";
  // 위험(장비 카드주의/발송권장)은 '아직 처리 안 된 단계'에만 유효하다. 카드주의는 장비 단위
  // 상시 안내라, 이미 끝난 거래·지난 단계까지 세면 확인필요가 크게 부풀려진다(완료된 반납 건이
  // 렌즈 주의문구 하나로 확인필요에 잡히던 문제). 반출 안내는 반출 전, 반납 안내는 반납완료 전까지만.
  if (
    t.riskWarnings.some((r) => {
      const flagged = r.source === "cardCaution" ? r.severity === 3 : r.guidanceState === "발송권장";
      if (!flagged) return false;
      if (r.phase === "checkout") return !t.setupDone;
      return !t.returnDone;
    })
  )
    return "risk";
  return null;
}

export function needsAttention(t: Trade, date: string): boolean {
  return attentionReason(t, date) !== null;
}

// 확인필요 총합을 이유별로 분해. 취소 거래는 tradesForTab(attention)과 동일하게 제외 →
// 분해 합계가 화면 배지 숫자와 정확히 일치한다.
export function attentionBreakdown(trades: Trade[], date: string): Record<AttentionReason, number> {
  const acc: Record<AttentionReason, number> = { return_mismatch: 0, damage: 0, overdue: 0, deposit: 0, payment: 0, risk: 0 };
  for (const t of trades) {
    if (isCancelledTrade(t)) continue;
    const r = attentionReason(t, date);
    if (r) acc[r] += 1;
  }
  return acc;
}

// 확인필요 화면의 클릭 필터. 기존 대표 사유(attentionReason)는 배지 합계를 정확히
// 분해하기 위해 거래당 하나만 고르지만, 필터는 실제 해당 사유를 빠짐없이 찾도록
// 중복을 허용한다. 특히 파손과 분실은 운영자가 따로 찾아볼 수 있어야 한다.
export type AttentionFacet = "return_mismatch" | "damaged" | "lost" | "overdue" | "deposit" | "payment" | "risk";

export const ATTENTION_FACET_LABEL: Record<AttentionFacet, string> = {
  return_mismatch: "반납수량",
  damaged: "파손",
  lost: "분실",
  overdue: "미마감",
  deposit: "보증금",
  payment: "결제",
  risk: "위험",
};

export const ATTENTION_FACETS: AttentionFacet[] = ["lost", "damaged", "return_mismatch", "overdue", "deposit", "payment", "risk"];

function attentionFacetMatches(t: Trade, date: string, facet: AttentionFacet): boolean {
  // 수량 집계는 수량 필터에서만 필요하다.
  const aggs = (facet === "damaged" || facet === "lost") && hasReturnIncidentCounts(t) ? aggregateReturns(t) : [];
  if (facet === "return_mismatch") return t.returnDone && returnCompletionBlockers(t).length > 0;
  if (facet === "damaged") return aggs.some((a) => a.count.damaged > 0);
  if (facet === "lost") return aggs.some((a) => a.count.lost > 0);
  if (facet === "overdue") return new Date(t.returnAt) < new Date(`${date}T00:00:00`) && !t.returnDone;
  if (facet === "deposit") return !!t.depositStatus && /미|대기|예정/.test(t.depositStatus);
  if (facet === "payment") return !!t.paymentWarning;
  return t.riskWarnings.some((r) => {
    const flagged = r.source === "cardCaution" ? r.severity === 3 : r.guidanceState === "발송권장";
    if (!flagged) return false;
    if (r.phase === "checkout") return !t.setupDone;
    return !t.returnDone;
  });
}

function attentionSearchMatches(t: Trade, query: string): boolean {
  const terms = query.trim().toLocaleLowerCase("ko-KR").split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;

  const fields = [
    t.customerName,
    t.customerPhone,
    t.tradeId,
    ...t.equipments.map((equipment) => equipment.name),
  ].map((value) => String(value ?? "").toLocaleLowerCase("ko-KR"));

  return terms.every((term) => {
    if (fields.some((field) => field.includes(term))) return true;
    const digits = term.replace(/\D/g, "");
    return digits.length > 0 && fields.some((field) => field.replace(/\D/g, "").includes(digits));
  });
}

export interface AttentionInbox {
  current: Trade[];
  archived: Trade[];
  currentTotal: number;
  archivedTotal: number;
  facetCounts: Record<AttentionFacet, number>;
}

export function recentAttentionCutoff(date: string, recentDays = 7): string {
  return addDays(date, -(Math.max(1, recentDays) - 1));
}

/**
 * 확인필요를 반납일 기준 '오늘 포함 최근 7일 + 향후'와 이전 누적으로 나눈다.
 * selectedFacet과 query는 두 구역에 함께 적용하되 원래 구역별 총계는 유지한다.
 */
export function buildAttentionInbox(
  trades: Trade[],
  date: string,
  selectedFacet: AttentionFacet | null,
  recentDays = 7,
  query = "",
  includeFacets = true,
): AttentionInbox {
  const all = tradesForTab(trades, date, "attention");
  const facetCounts = Object.fromEntries(
    ATTENTION_FACETS.map((facet) => [facet, includeFacets ? all.filter((t) => attentionFacetMatches(t, date, facet)).length : 0]),
  ) as Record<AttentionFacet, number>;
  const cutoff = recentAttentionCutoff(date, recentDays);
  const currentAll: Trade[] = [];
  const archivedAll: Trade[] = [];

  for (const trade of all) {
    const returnDate = new Date(trade.returnAt);
    const returnYmd = Number.isNaN(returnDate.getTime()) ? null : ymd(returnDate);
    (returnYmd && returnYmd < cutoff ? archivedAll : currentAll).push(trade);
  }

  currentAll.sort((a, b) => new Date(a.returnAt).getTime() - new Date(b.returnAt).getTime());
  archivedAll.sort((a, b) => new Date(b.returnAt).getTime() - new Date(a.returnAt).getTime());
  const applyFilters = (rows: Trade[]) => rows.filter((trade) => {
    if (selectedFacet && !attentionFacetMatches(trade, date, selectedFacet)) return false;
    return attentionSearchMatches(trade, query);
  });

  return {
    current: applyFilters(currentAll),
    archived: applyFilters(archivedAll),
    currentTotal: currentAll.length,
    archivedTotal: archivedAll.length,
    facetCounts,
  };
}

export function isCancelledTrade(t: Trade): boolean {
  return t.contractStatus === "취소";
}

export function tradesForTab(trades: Trade[], date: string, tab: TabKey): Trade[] {
  // 취소 거래는 오조작 방지를 위해 오늘일정 작업 카드에서 제외한다.
  let list = trades.filter((t) => !isCancelledTrade(t));
  if (tab === "checkout") {
    list = list.filter((t) => {
      const p = phaseForDate(t, date);
      return p === "checkout" || p === "both";
    });
  } else if (tab === "checkin") {
    list = list.filter((t) => {
      const p = phaseForDate(t, date);
      return p === "checkin" || p === "both";
    });
  } else if (tab === "attention") {
    list = list.filter((t) => needsAttention(t, date));
  } else if (tab === "all") {
    // '전체'는 이 날짜에 실제로 걸치는 거래만 — 오늘 반출/반납 + 오늘 대여 중인 건.
    // (예전엔 필터가 없어 로드된 -30일~+365일 전체 435건을 다 셌고, 날짜와 무관한 미래
    //  예약·과거 완료까지 섞여 '전체 435인데 화면엔 몇 개'로 보였다.)
    list = list.filter((t) => {
      const co = reservationDay(t.checkoutAt);
      const ro = reservationDay(t.returnAt);
      return !!co && !!ro && co <= date && ro >= date;
    });
  }
  return [...list].sort((a, b) => {
    const ka = tab === "checkin" ? a.returnAt : a.checkoutAt;
    const kb = tab === "checkin" ? b.returnAt : b.checkoutAt;
    return timeSortKey(ka) - timeSortKey(kb);
  });
}

export interface TradeSearchEvent {
  key: string;
  trade: Trade;
  phase: Phase;
  at: string;
  date: string;
  groupLabel: string;
}

function normalizeSearchText(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "");
}

function tradeSearchText(t: Trade): string {
  return [
    t.customerName,
    t.customerPhone,
    t.tradeId,
    t.company,
    t.contractStatus,
    ...t.equipments.map((e) => e.name),
  ].join(" ");
}

function searchEventFor(t: Trade, phase: Phase): TradeSearchEvent {
  const at = phase === "checkout" ? t.checkoutAt : t.returnAt;
  const date = reservationDay(at);
  const label = phase === "checkout" ? "반출" : "반납";
  return {
    key: `${t.tradeId}:${phase}:${date}`,
    trade: t,
    phase,
    at,
    date,
    groupLabel: `${formatDateLabel(date)} · ${label}`,
  };
}

export function searchTradeEvents(trades: Trade[], query: string, selectedDate?: string): TradeSearchEvent[] {
  const needle = normalizeSearchText(query);
  if (!needle) return [];

  const events = trades
    .filter((t) => !isCancelledTrade(t))
    .filter((t) => normalizeSearchText(tradeSearchText(t)).includes(needle))
    .flatMap((t) => [searchEventFor(t, "checkout"), searchEventFor(t, "checkin")]);

  return events.sort((a, b) => {
    if (a.date !== b.date) {
      if (a.date === selectedDate) return -1;
      if (b.date === selectedDate) return 1;
      return b.date.localeCompare(a.date);
    }
    const dateCompare = new Date(b.at).getTime() - new Date(a.at).getTime();
    if (dateCompare) return dateCompare;
    if (a.phase !== b.phase) return a.phase === "checkout" ? -1 : 1;
    return a.trade.tradeId.localeCompare(b.trade.tradeId);
  });
}

/** 이 탭 관점에서 이 카드가 '처리 완료'인지 (완료 카드는 아래로 치움) */
export function cardDone(t: Trade, date: string, tab: TabKey): boolean {
  // 확인필요 탭은 그 자체가 '손봐야 할 것' 목록 → 반납완료됐다고 접어 숨기면 배지 숫자와
  // 실제 보이는 카드가 어긋난다(보증금·파손처럼 반납 후에도 남는 확인필요를 놓침). 다 펼친다.
  if (tab === "attention") return false;
  if (tab === "checkout") return t.setupDone;
  if (tab === "checkin") return t.returnDone && returnCompletionBlockers(t).length === 0;
  const p = phaseForDate(t, date);
  if (p === "checkout") return t.setupDone;
  if (p === "checkin") return t.returnDone && returnCompletionBlockers(t).length === 0;
  if (p === "both") return t.returnDone && returnCompletionBlockers(t).length === 0;
  return t.returnDone && returnCompletionBlockers(t).length === 0;
}

export function tabCounts(trades: Trade[], date: string): Record<TabKey, number> {
  return {
    checkout: tradesForTab(trades, date, "checkout").length,
    checkin: tradesForTab(trades, date, "checkin").length,
    all: tradesForTab(trades, date, "all").length,
    attention: tradesForTab(trades, date, "attention").length,
  };
}

/** 반출/반납 진행도 — 화면에 노출되는 체크 가능한 행과 동일 집합으로 계산 */
export function setupProgress(t: Trade, phase: "checkout" | "checkin"): { done: number; total: number } {
  if (phase === "checkin") {
    const aggs = aggregateReturns(t);
    return { done: aggs.filter(isReturnDone).length, total: aggs.length };
  }
  t = packingPreparationTrade(t);
  const managed = packingSourceIds(t.packing);
  const list = checkableItems(t, "checkout").filter(e => !managed.has(e.scheduleId));
  const entries = t.packing?.entries.filter(e => e.qty > 0) ?? [];
  const done = list.filter((e) => e.checkoutState !== "pending").length + entries.filter(e => e.checked).length;
  return { done, total: list.length + entries.length };
}

/** 인계 요약: 체크리스트에서 자동 산출 (자유 텍스트 대체) */
export function handoverSummary(t: Trade, phase: "checkout" | "checkin"): string[] {
  const out: string[] = [];
  if (phase === "checkout") {
    const list = checkableItems(t, "checkout");
    const taken = list.filter((e) => e.checkoutState === "taken").length;
    const excluded = list.filter((e) => e.checkoutState === "excluded");
    const onsite = list.filter((e) => e.onsite);
    if (taken) out.push(`가져감 ${taken}`);
    if (excluded.length) out.push(`제외 ${excluded.length} (${excluded.map(short).join(", ")})`);
    if (onsite.length) out.push(`현장추가 ${onsite.length} (${onsite.map(short).join(", ")})`);
  } else {
    const aggs = aggregateReturns(t);
    const good = aggs.reduce((s, a) => s + a.count.good, 0);
    const missing = aggs.reduce((s, a) => s + (a.count.good + a.count.damaged + a.count.lost > 0 ? missingOf(a) : 0), 0);
    const damaged = aggs.reduce((s, a) => s + a.count.damaged, 0);
    const lost = aggs.reduce((s, a) => s + a.count.lost, 0);
    if (good) out.push(`반납 ${good}`);
    if (missing) out.push(`미반납 ${missing}`);
    if (damaged) out.push(`파손 ${damaged}`);
    if (lost) out.push(`분실 ${lost}`);
  }
  return out;
}

function short(e: { name: string }): string {
  return e.name.length > 10 ? e.name.slice(0, 10) + "…" : e.name;
}

export function won(n?: number): string {
  if (n == null) return "—";
  return n.toLocaleString("ko-KR") + "원";
}
