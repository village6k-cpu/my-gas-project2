import { packingDeviceName, packingDeviceReplacements, packingEntryNeedsPreparation, packingGroups, packingPreparationTrade, packingReservationChanges } from "./packing";
import { aggregateReturns, checkableItems } from "./status";
import type { Trade } from "./types";

export const PREP = [
  { key: "quantity", label: "모델·수량 실물 대조" },
  { key: "function", label: "전원·녹화·출력 등 기본 작동" },
  { key: "body", label: "카메라 바디·뷰파인더 청소", optional: true },
  { key: "lens", label: "렌즈 앞뒤 유리·캡 청소", optional: true },
  { key: "monitor", label: "모니터 화면·외관 청소", optional: true },
  { key: "charge", label: "배터리 잔량·충전 확인", optional: true },
  { key: "cable", label: "케이블 규격·접촉·단선 확인", optional: true },
  { key: "parts", label: "플레이트·나사·어댑터 등 구성품 대조", optional: true },
  { key: "staging", label: "고객별로 구역을 나눠 배치" },
  { key: "bag", label: "가방 내부 청소·완충재 고정", optional: true },
  { key: "label", label: "가방·박스에 고객 구분표 부착" },
];
export const SHOP = [
  { key: "front", label: "입구·픽업대·통로를 비우고 닦기" },
  { key: "shelf", label: "장비 제자리 정리·케이블 묶기" },
  { key: "power", label: "충전 중·완충 배터리 분리" },
  { key: "return", label: "반납품은 미검수·검수 완료·고장으로 분리" },
  { key: "pickup", label: "출고 대기 가방과 반납품 구역 분리" },
];
export const STAGES = ["고장 접수", "교체 장비 준비", "퀵 발송", "근처 대여점 연결", "진행 안내", "촬영 재개 확인", "다음 날 확인 완료"];
export const RESOLVED = STAGES[STAGES.length - 1];
export type CheckState = "확인" | "해당 없음" | "취소";
export interface FieldEvent {
  revision: number;
  kind: "prep" | "shop" | "issue";
  topic: string;
  state: string;
  snapshot: string;
  note: string;
  staff_name: string;
  created_at: string;
  issue_id: string | null;
}
export interface QualityData {
  tradeId: string;
  customer: string;
  checkout: string;
  staff: string;
  day: string;
  revision: number;
  shopRevision: number;
  snapshot: string;
  stale: boolean;
  items: { id: string; label: string; qty: number }[];
  prepBlock: string;
  required: string[];
  returned: boolean;
  checks: Record<string, FieldEvent>;
  shop: Record<string, FieldEvent>;
  issues: FieldEvent[][];
  handoffAt?: string;
}
export type QualityCommand =
  | { action: "prep" | "shop"; topic: string; state: CheckState; note?: string }
  | { action: "issue"; issueId?: string; stage: string; note: string }
  | { action: "print" | "handoff" };

export function koreaDay(iso: string, addDays = 0) {
  return new Date(Date.parse(iso) + (9 + addDays * 24) * 3600000).toISOString().slice(0, 10);
}

// 예약 세트 제목·제외 품목·교체 전 품목이 고객 카드에 중복되지 않게 기존 검수 단위로 읽는다.
export function fieldInventory(trade: Trade) {
  const t = packingPreparationTrade(trade);
  const devices = checkableItems(t, "checkin");
  const items = [
    ...devices.map(e => ({ id: e.scheduleId, label: packingDeviceName(t, e), qty: e.actualTakenQty ?? e.takenQty ?? e.qty })),
    ...packingGroups(t.packing).map(g => ({ id: "part:" + g.id, label: g.name, qty: g.expected })),
  ];
  const prepBlock =
    !t.customerName?.trim() || !items.length || items.some(i => !i.label?.trim() || !Number.isSafeInteger(i.qty) || i.qty < 1)
      ? "고객·장비·수량을 확인해 주세요."
      : packingReservationChanges(t).length || packingDeviceReplacements(t).length
        ? "변경된 장비를 품목 체크에 반영해 주세요."
        : (t.packing && !trade.packing) || t.packing?.entries.some(packingEntryNeedsPreparation)
          ? "품목 체크에서 동봉 구성품과 수량을 확정해 주세요."
          : "";
  // 명시된 장비 종류·동봉 목록과 충돌하는 예외는 허용하지 않는다.
  const required = new Set<string>();
  for (const device of devices) {
    if (device.category === "바디") required.add("body");
    if (device.category === "렌즈") required.add("lens");
    if (device.category === "모니터") required.add("monitor");
    if (device.category === "케이블·라인") required.add("cable");
    if (device.isComponent) required.add("parts");
  }
  if (items.some(i => i.id.startsWith("part:"))) required.add("parts");
  if (items.some(i => /배터리(?!\s*(플레이트|케이스|홀더|충전기|어댑터|용))/.test(i.label))) required.add("charge");
  if (items.some(i => /케이블|연선|중계선/.test(i.label))) required.add("cable");
  return { items, prepBlock, required: [...required], returned: t.returnDone || t.contractStatus === "반납완료" };
}

// 한 직원이 확인한 항목만 서명된다. 목록 변경 뒤 같은 장비로 되돌려도 그 전 체크를 복원하지 않는다.
export function foldEvents(rows: FieldEvent[], snapshot: string, day: string) {
  const checks: Record<string, FieldEvent> = {}, shop: Record<string, FieldEvent> = {};
  const issues = new Map<string, FieldEvent[]>();
  let revision = 0, shopRevision = 0, stale = false;
  for (const row of rows) {
    if (row.kind === "shop") {
      if (row.snapshot !== day) continue;
      shopRevision = row.revision;
      if (row.state === "취소") delete shop[row.topic];
      else shop[row.topic] = row;
      continue;
    }
    revision = row.revision;
    if (row.kind === "issue" && row.issue_id) {
      const list = issues.get(row.issue_id) ?? [];
      list.push(row);
      issues.set(row.issue_id, list);
    } else if (row.snapshot !== snapshot) {
      stale = true;
      for (const topic of Object.keys(checks)) delete checks[topic];
    } else if (row.state === "취소") delete checks[row.topic];
    else checks[row.topic] = row;
  }
  return { checks, shop, issues: [...issues.values()].reverse(), revision, shopRevision, stale };
}
export function canPrint(data: QualityData) {
  return !data.prepBlock && data.items.length > 0 && PREP.every(({ key, optional }) => {
    const event = data.checks[key];
    return event?.state === "확인" || (optional && !data.required.includes(key) && event?.state === "해당 없음" && event.note.trim().length >= 2);
  });
}

// 반납 알림은 실물 검수만 증명한다. 정산·증빙·기타 약속과 독립적으로 판단한다.
export function returnNoticeBlock(t: Trade, incident: boolean) {
  if (!t.returnDone || !t.returnDoneAt || t.contractStatus !== "반납완료") return "반납 미확정";
  if (incident !== false) return "장비 사고 확인 필요";
  if (t.packing && (t.packing.phase !== "sealed" || !Array.isArray(t.packing.sources) ||
      !Array.isArray(t.packing.entries) || !t.packing.counts)) return "구성품 검수 미확정";
  const items = aggregateReturns(t);
  if (!items.length || fieldInventory(t).prepBlock)
    return "장비·구성품 확인 필요";
  if (items.some(({ expected, count }) => !Number.isSafeInteger(expected) || expected < 1 ||
      count.good !== expected || count.damaged || count.lost || count.reportedMissing) ||
      [...Object.values(t.returnCounts ?? {}), ...Object.values(t.packing?.counts ?? {})]
        .some(c => c.damaged || c.lost || c.reportedMissing)) return "반납 수량·파손·분실 확인 필요";
  return "";
}
