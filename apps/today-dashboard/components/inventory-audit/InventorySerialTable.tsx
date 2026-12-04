"use client";

import { Fragment, type ReactNode } from "react";
import { auditSerialRows, type SerialReference } from "@/lib/inventory-audit/fieldWorkspace";
import type { AuditCondition } from "@/lib/inventory-audit/unitCounts";

type SerialTableUnit = {
  unitNo: number;
  code: string;
  fieldLabel?: string;
  serial: string;
  componentName: string;
  location: string;
  condition: AuditCondition;
  markedAt: string | null;
  voidReason: string;
};

const CONDITION: Record<AuditCondition, string> = {
  normal: "정상", damaged: "파손·격리", repair: "정비 중", unknown: "상태 미확인",
};

export function InventorySerialTable<Unit extends SerialTableUnit>({
  references, units, unavailable, loading, disabled, expandedUnitNo, renderUnitDetails, onReload, onOpenUnit, onCheckReference,
}: {
  references: SerialReference[] | null | undefined;
  units: Unit[];
  unavailable: boolean;
  loading: boolean;
  disabled: boolean;
  expandedUnitNo: number | null;
  renderUnitDetails(unit: Unit): ReactNode;
  onReload(): void;
  onOpenUnit(unit: Unit): void;
  onCheckReference(reference: SerialReference): void;
}) {
  const rows = auditSerialRows(references ?? [], units);
  const historicalNotes = references?.filter(ref => ref.scope === "review") ?? [];
  const labeled = references?.filter(ref => ref.scope === "unit").length ?? 0;
  const linked = rows.filter(row => row.unit && row.reference?.scope === "unit").length;

  return <section aria-labelledby="inventory-serial-title" className="space-y-2">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h4 id="inventory-serial-title" className="text-base font-extrabold text-ink">실물별 라벨·시리얼</h4>
      {labeled > 0 && !unavailable && !loading &&
        <p className="text-xs font-semibold tabular-nums text-ink-soft">기존 시리얼 {labeled}개 중 {linked}개 기록 연결</p>}
    </div>
    {(loading || references === undefined) && <p role="status" className="text-xs text-ink-mute">실물 기록과 기존 시리얼을 대조하는 중…</p>}
    {references === null && <p role="alert" className="text-xs text-attention-fg">
      기존 시리얼을 불러오지 못했어요. <button type="button" className="tap min-h-9 font-bold underline" onClick={onReload}>다시 읽기</button>
    </p>}
    {!rows.length && !unavailable && !loading && references && (
      <p className="rounded-lg bg-paper px-3 py-3 text-sm text-ink-mute">등록된 라벨이나 시리얼이 없어요.</p>
    )}
    {!!rows.length && <div className="overflow-hidden rounded-xl border border-line">
      <table className="w-full table-fixed text-left text-xs">
        <thead className="bg-paper text-ink-soft">
          <tr>
            <th scope="col" className="w-[22%] px-2.5 py-2.5 sm:w-[19%] sm:px-3">라벨</th>
            <th scope="col" className="px-2 py-2.5 sm:w-[25%]">시리얼</th>
            <th scope="col" className="hidden w-[21%] px-2 py-2.5 sm:table-cell">실사 상태</th>
            <th scope="col" className="hidden px-2 py-2.5 sm:table-cell">마지막 위치</th>
            <th scope="col" className="w-[82px] px-1.5 py-2.5 sm:w-[94px]"><span className="sr-only">작업</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map(({ unit, reference }) => {
            const label = unit?.fieldLabel || unit?.code;
            const siteLabel = label?.split(" ").at(-1);
            const status = unit ? (unit.markedAt ? "부착 확인" : "부착 대기")
              : unavailable ? "기록 조회 실패" : loading ? "기록 조회 중" : "실물 미대조";
            const condition = unit && CONDITION[unit.condition];
            const serial = reference?.serial || unit?.serial;
            const component = reference?.componentName || unit?.componentName;
            const statusClass = unit?.markedAt ? "text-checkin-fg" : "text-ink-soft";
            const expanded = Boolean(unit && unit.unitNo === expandedUnitNo);
            return <Fragment key={reference ? `ref:${reference.scope}:${reference.serial}` : `unit:${unit?.unitNo}`}><tr className={`align-top ${expanded ? "bg-brand-50/70" : ""}`}>
              <td className="break-words px-2.5 py-2.5 sm:px-3">
                <b className="text-sm tabular-nums text-ink">{reference?.label || label || "–"}</b>
                {reference?.label && label && siteLabel !== reference.label && <span className="block text-ink-mute">{label}</span>}
                {component && <span className="block text-ink-mute">{component}</span>}
              </td>
              <td className="px-2 py-2.5">
                <span className="block break-all font-mono text-sm font-bold text-ink">{serial || "미입력"}</span>
                <span className={`mt-0.5 block sm:hidden ${statusClass}`}>{status}{condition && ` · ${condition}`}</span>
                {unit?.location && <span className="block break-words text-ink-mute sm:hidden">{unit.location}</span>}
                {reference?.note && <span className="block break-words text-ink-soft">{reference.note}</span>}
              </td>
              <td className={`hidden px-2 py-2.5 sm:table-cell ${statusClass}`}>
                <b>{status}</b>
                {condition && <span className="block text-ink-soft">{condition}</span>}
              </td>
              <td className="hidden break-words px-2 py-2.5 text-ink-soft sm:table-cell">{unit?.location || "–"}</td>
              <td className="p-1.5 text-right">
                <button type="button" disabled={disabled || (!unit && !reference)}
                  aria-label={`${reference?.label || label || serial} ${unit ? "기록 보기" : "실물 대조"}`}
                  aria-expanded={unit ? expanded : undefined}
                  className="tap min-h-10 rounded-lg px-1.5 text-xs font-bold text-brand-700 hover:bg-brand-50 disabled:opacity-40"
                  onClick={() => unit ? onOpenUnit(unit) : reference && onCheckReference(reference)}>
                  {unit ? (expanded ? "접기" : "기록 보기") : "실물 대조"}
                </button>
              </td>
            </tr>
            {unit && expanded && <tr><td colSpan={5} className="bg-paper px-3 pb-3">{renderUnitDetails(unit)}</td></tr>}
            </Fragment>;
          })}
        </tbody>
      </table>
    </div>}
    {historicalNotes.length > 0 && <details className="rounded-lg bg-paper p-2.5 text-xs text-ink-soft">
      <summary className="cursor-pointer font-bold">이전 기록 확인 필요 {historicalNotes.length}건</summary>
      <ul className="mt-2 space-y-1">
        {historicalNotes.map(({ label, serial, note }) => <li key={serial}><b>{label} {serial}</b>{note && ` · ${note}`}</li>)}
      </ul>
    </details>}
  </section>;
}
