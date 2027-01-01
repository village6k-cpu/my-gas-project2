"use client";

import { memo, useEffect, useId, useState } from "react";
import type { TabKey, Trade } from "@/lib/domain/types";
import { isCancelledTrade, phaseForDate, returnCompletionBlockers, setupProgress, timeLabel } from "@/lib/domain/status";
import { ensureTradePhotos, setKakaoConversationChecked, setPhaseNote, toggleReturn, toggleSetup } from "@/lib/data/store";
import { HandoverChecklist } from "./HandoverChecklist";
import { RiskPanel } from "./RiskPanel";
import { PhotoStrip } from "./PhotoStrip";
import { PaymentControls } from "./PaymentControls";
import { MyReservationLinkButton } from "./MyReservationLinkButton";
import { CustomerSheet } from "./CustomerSheet";
import { Check, ChevronRight, Phone } from "./icons";
import { ReturnOwner } from "./ReturnOwner";
import { PickupIdentity, usePickupIdentity } from "./PickupIdentity";
import { TradeNotes } from "./TradeNotes";
import { TradeActions } from "./TradeActions";
import { FieldQuality } from "./FieldQuality";

const STATUS_BADGE: Record<string, string> = {
  예약: "bg-line/40 text-ink-soft",
  반출: "bg-checkout-bg text-checkout-fg",
  반납완료: "bg-checkin-bg text-checkin-fg",
  취소: "bg-attention-bg text-attention-fg line-through",
};

function displayPhase(t: Trade, date: string, tab: TabKey): "checkout" | "checkin" {
  if (tab === "checkout") return "checkout";
  if (tab === "checkin") return "checkin";
  const p = phaseForDate(t, date);
  if (p === "checkout") return "checkout";
  if (p === "checkin") return "checkin";
  // 같은 날 반출·반납 건도 전체 탭에서는 반납 카드로 다룬다. 반출 처리가 필요하면
  // 반출 탭에서 할 수 있고, 반출완료 여부가 반납완료 진입 조건이 되어서는 안 된다.
  if (p === "both") return "checkin";
  // 당일 반출/반납이 아님(다일 대여·지연 반납 등): 이미 나갔으면 반납 단계로
  return new Date(t.checkoutAt) <= new Date(`${date}T23:59:59`) ? "checkin" : "checkout";
}

// 이미 펼친 품목에서만 해당 장비의 마지막 확인 동작을 짚어 준다.
function prepHint(trade: Trade) {
  if (trade.setupDone) return "장비 인수표";
  const categories = new Set(trade.equipments.filter(e => e.checkoutState !== "excluded").map(e => e.category));
  if (categories.has("바디") && categories.has("렌즈")) return "녹화 테스트 · 렌즈 앞뒤 확인";
  if (categories.has("바디")) return "녹화 테스트 · 배터리 잔량 확인";
  if (categories.has("렌즈")) return "렌즈 앞뒤와 캡 확인";
  if (categories.has("모니터")) return "화면과 입력 신호 확인";
  if (categories.has("케이블·라인")) return "케이블 규격과 접촉 확인";
  return "수량과 작동 상태 확인";
}

function returnExceptions(trade: Trade) {
  const rows: string[] = [];
  for (const [counts, packed] of [[trade.returnCounts, false], [trade.packing?.counts, true]] as const) {
    for (const [id, c] of Object.entries(counts ?? {})) {
      if (!c?.reportedMissing && !c?.damaged && !c?.lost) continue;
      const item = trade.equipments.find(e => e.scheduleId === id);
      const name = packed ? trade.packing?.entries?.find(e => e.partId === id)?.name : item?.actualName || item?.name;
      const summary = [c.reportedMissing && "미반납 " + c.reportedMissing, c.damaged && "파손 " + c.damaged,
        c.lost && "분실 " + c.lost].filter(Boolean).join(" · ");
      rows.push((name || (packed ? "구성품" : "장비")) + " " + summary);
    }
  }
  return rows;
}

// Same one-line format and Korea-time range as shift-followups/parseNote.
export function returnReminderLine(when: string, reason: string, now = Date.now()) {
  const at = Date.parse(when + ":00+09:00");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when) || !(at > now && at <= now + 31 * 86400000) ||
    new Date(at + 9 * 3600000).toISOString().slice(0, 16) !== when) return "";
  const text = reason.trim().replace(/[\r\n]+/g, " ");
  if (text.length < 2) return "";
  return "후속 " + when.slice(5,10).replace("-", "/") + " " + when.slice(11) + " " + text;
}

function ReturnFollowUp({ trade, editing, open, setOpen }: {
  trade: Trade; editing: boolean; open: boolean; setOpen: (v: boolean) => void;
}) {
  const [error, setError] = useState("");
  const last = trade.noteCheckin?.split(/\r?\n/).map(s => s.trim()).filter(s => /^(후속|대표확인)(\s|$)/.test(s)).at(-1);
  if (last?.startsWith("대표확인")) return <p className="font-bold">대표 확인 요청이 기록되어 있습니다.
    {open && <button type="button" className="tap px-3" onClick={() => setOpen(false)}>닫기</button>}
  </p>;
  if (!open) return (
    <button type="button" disabled={editing} onClick={() => { setError(""); setOpen(true); }}
      className="tap min-h-11 w-full rounded-xl border border-line bg-white px-2 font-bold text-brand-700 disabled:opacity-50">
      다음 확인 남기기
    </button>
  );
  return (
    <form className="space-y-2" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const line = returnReminderLine(String(form.get("when") || ""), String(form.get("reason") || ""));
      if (!line) { setError("앞으로 31일 이내의 시각과 확인할 내용을 두 글자 이상 입력하세요."); return; }
      setPhaseNote(trade.tradeId, "checkin", [trade.noteCheckin, line].filter(Boolean).join("\n"));
      setOpen(false);
    }}>
      <label className="block font-semibold">다시 확인할 날짜와 시간 (한국 시간)
        <input type="datetime-local" name="when" required className="block min-h-11 w-full min-w-0 rounded-lg border border-line bg-white p-2 text-base" />
      </label>
      <label className="block font-semibold">확인할 내용
        <input name="reason" required minLength={2} maxLength={120} placeholder="예) 택배 접수됨, 배터리 도착 확인"
          className="block min-h-11 w-full rounded-lg border border-line bg-white p-2 text-base" />
      </label>
      {error && <p role="alert" className="text-attention-fg">{error}</p>}
      <div className="flex items-center gap-3">
        <button type="button" className="tap min-h-11 px-3" onClick={() => setOpen(false)}>취소</button>
        <button type="submit" disabled={editing} className="tap min-h-11 flex-1 rounded-lg bg-brand-600 font-bold text-white">반납 메모에 저장</button>
      </div>
    </form>
  );
}

// React.memo: 스토어 emit(저장 토스트·내부 동기화 등)마다 그날의 카드 수십 장이
// 통째로 재렌더되는 것을 막는다. props가 전부 원시값 + 스토어의 안정 참조(trade)라
// 기본 얕은 비교로 충분하다 — mutateTrade는 변경된 거래만 새 참조로 만든다.
export const ScheduleCard = memo(function ScheduleCard({
  trade,
  date,
  tab,
  onFinished,
  defaultOpen = false,
  returnTask = false,
  internalOnly = false,
}: {
  trade: Trade;
  date: string;
  tab: TabKey;
  onFinished?: (value: { tradeId: string; phase: 'checkout' | 'checkin' } | null) => void;
  defaultOpen?: boolean;
  returnTask?: boolean;
  internalOnly?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [completing, setCompleting] = useState(false);
  const [completionError, setCompletionError] = useState("");
  // 고객 카드 시트 — 이름 탭하면 "이 사람 누구지?" (5년 프로필 + 라이브 이력)
  const [customerOpen, setCustomerOpen] = useState(false);
  const cancelled = isCancelledTrade(trade);
  const phase = displayPhase(trade, date, tab);
  const isCheckout = phase === "checkout";
  const returnBlockers = isCheckout ? [] : returnCompletionBlockers(trade);
  const done = isCheckout ? trade.setupDone : trade.returnDone && returnBlockers.length === 0;
  // 확인은 이 화면의 작업 단계에만 유효하다. 메모가 바뀌면 이전 체크를 재사용하지 않는다.
  const [acknowledgedNotes, setAcknowledgedNotes] = useState<string | null>(null);
  const [editingNotes, setEditingNotes] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const memoHelpId = useId();
  const hasNotes = !!(trade.noteCheckout?.trim() || trade.noteCheckin?.trim() || trade.packing?.note?.trim());
  const notesKey = JSON.stringify([trade.tradeId, phase, trade.noteCheckout ?? "", trade.noteCheckin ?? "", trade.packing?.note ?? ""]);
  const notesChecked = acknowledgedNotes === notesKey;
  const completionRecorded = isCheckout ? trade.setupDone : trade.returnDone;
  const alreadyReturned = returnTask && (trade.returnDone || trade.contractStatus === "반납완료");
  const memoBlocked = !completionRecorded && (editingNotes || (hasNotes && !notesChecked));
  const identity = usePickupIdentity(trade, !internalOnly);
  const identityBlocked = isCheckout && !trade.setupDone && identity.blocked;
  const exceptions = returnTask ? returnExceptions(trade) : [];

  useEffect(() => { setAcknowledgedNotes(null); }, [notesKey, completionRecorded]);
  useEffect(() => { setEditingNotes(false); setCompletionError(""); }, [trade.tradeId, phase]);
  useEffect(() => { setCompletionError(""); }, [trade.packing?.version, trade.equipments]);

  function handleNoteEditingChange(editing: boolean) {
    setEditingNotes(editing);
    setAcknowledgedNotes(null);
  }

  const doneAt = isCheckout ? trade.setupDoneAt : trade.returnDoneAt;
  const prog = setupProgress(trade, phase);
  const accent = isCheckout ? "bg-checkout-fg" : "bg-checkin-fg";
  const time = timeLabel(isCheckout ? trade.checkoutAt : trade.returnAt);
  const overdue = !trade.returnDone && new Date(trade.returnAt) < new Date(`${date}T00:00:00`);

  async function handleDoneToggle() {
    if (memoBlocked || completing || identityBlocked) return;
    if (isCheckout) {
      setCompleting(true); setCompletionError("");
      try {
        const result = await toggleSetup(trade.tradeId);
        if (!result.ok) { setCompletionError(result.error); setOpen(true); }
        else onFinished?.(completionRecorded ? null : { tradeId: trade.tradeId, phase });
      } catch (error) {
        setCompletionError(error instanceof Error ? error.message : "반출 완료 처리 실패"); setOpen(true);
      } finally { setCompleting(false); }
      return;
    }
    if (alreadyReturned || scheduling) return;
    // 완료 버튼 자체가 직원의 명시적 판단이다. 개별 수량 입력을 추가로 강제하지 않는다.
    // 입력하지 않은 상세 기록은 채우지 않고, 완료 의도만 내구 outbox에 남긴다.
    setCompleting(true); setCompletionError("");
    try {
      const result = returnTask
        ? await toggleReturn(trade.tradeId, { force: true }, "complete")
        : await toggleReturn(trade.tradeId, { force: true });
      if (!result.ok) { setCompletionError(result.error); setOpen(true); }
      else onFinished?.(null);
    } catch (error) {
      setCompletionError(error instanceof Error ? error.message : "반납 완료 처리 실패"); setOpen(true);
    } finally { setCompleting(false); }
  }

  // 완료되면 상세 자동 접힘 (처리됨 느낌)
  useEffect(() => {
    if (done && !returnTask) setOpen(false);
  }, [done, returnTask]);

  useEffect(() => {
    ensureTradePhotos([trade.tradeId]);
  }, [trade.tradeId]);

  if (cancelled) return null;

  return (
    <div
      className={`animate-pop relative overflow-hidden rounded-xl2 shadow-card ring-1 transition-all duration-300 ${
        done && !returnTask ? "bg-checkin-bg/40 opacity-75 ring-checkin-ring" : "bg-white ring-line/60"
      }`}
    >
      <span className={`absolute inset-y-0 left-0 w-1 ${done ? "bg-checkin-fg" : accent}`} />

      {/* 헤더 */}
      <div className="flex items-start gap-3 px-4 pl-5 pt-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={`text-[17px] font-extrabold tabular-nums ${done ? "text-ink-mute" : "text-ink"}`}>{time}</span>
            {done ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-checkin-fg px-1.5 py-0.5 text-[11px] font-bold text-white">
                <Check className="h-3 w-3" /> {isCheckout ? "반출 완료" : "반납 완료"}
                {doneAt && <span className="font-medium opacity-80">{timeLabel(doneAt)}</span>}
              </span>
            ) : (
              <>
                <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${STATUS_BADGE[trade.contractStatus]}`}>
                  {trade.contractStatus}
                </span>
                {overdue && <span className="rounded-md bg-attention-fg px-1.5 py-0.5 text-[11px] font-bold text-white">반납 지연</span>}
              </>
            )}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[14px]">
            <button
              type="button"
              onClick={() => setCustomerOpen(true)}
              className="tap font-bold text-ink underline decoration-dotted underline-offset-2"
              title="고객 요청과 지난 대여 보기"
            >
              {trade.customerName}
            </button>
            {trade.company && <span className="text-ink-faint">· {trade.company}</span>}
          </div>
          <div className="mt-0.5 text-[12px] tabular-nums text-ink-mute">{trade.tradeId}{returnTask && " · 반납 예정일 " + date}</div>
        </div>

        {!internalOnly && <div className="flex shrink-0 items-center gap-2">
          <MyReservationLinkButton tradeId={trade.tradeId} compact />
          {/* PC(넓은 화면)에선 번호 노출 — 보고 폰으로 검 */}
          <span className="hidden text-[13.5px] font-semibold tabular-nums text-ink-soft sm:inline">{trade.customerPhone}</span>
          <a
            href={`tel:${trade.customerPhone.replace(/-/g, "")}`}
            className="tap flex h-9 w-9 items-center justify-center rounded-full bg-paper ring-1 ring-line/60 text-ink-soft"
            aria-label="전화 걸기"
          >
            <Phone className="h-4 w-4" />
          </a>
        </div>}
      </div>

      <PickupIdentity trade={trade} identity={identity} />

      <div className="px-4 pl-5 pt-3">
        {returnTask ? (
          <div className="space-y-2 rounded-xl bg-paper p-3 text-sm leading-relaxed text-ink">
            {internalOnly && <p className="font-bold text-attention-fg">과거 기록 · 내부 대조만 진행하세요. 고객 연락 금지</p>}
            {exceptions.length > 0 && <p className="font-bold text-attention-fg">확인할 기록 · {exceptions.join(" / ")}</p>}
            <p>{alreadyReturned && exceptions.length
              ? "반납은 이미 마감됐습니다. 실제 회수한 품목만 아래에서 체크하고, 반출하지 않은 품목은 반납 메모에 적어 주세요."
              : alreadyReturned ? "이미 반납 완료된 건입니다. 추가로 확인한 내용만 반납 메모에 남겨 주세요."
              : "전부 돌아온 게 확실하면 아래 ‘반납 완료’를 누르세요. 아직 확인 중이면 다음 확인을 남겨 주세요."}</p>
            {(scheduling || !alreadyReturned || exceptions.length > 0) &&
              <ReturnFollowUp trade={trade} editing={editingNotes || completing} open={scheduling} setOpen={setScheduling} />}
          </div>
        ) : <TradeActions trade={trade} compact />}
      </div>

      {!isCheckout && <ReturnOwner key={trade.tradeId} tradeId={trade.tradeId} expanded={open} />}

      {/* 전체메모는 접힘 여부와 관계없이 완료 버튼보다 먼저 읽는다. */}
      <fieldset disabled={scheduling} className="min-w-0">
        <TradeNotes
          key={`${trade.tradeId}:${phase}`}
          trade={trade} phase={phase} showAdd={open}
          onEditingChange={handleNoteEditingChange}
        />
      </fieldset>

      {!completionRecorded && (hasNotes || editingNotes) && (
        <div className="px-4 pl-5 pt-3">
          {hasNotes && (
            <label className={`tap flex min-h-12 items-center gap-3 rounded-xl border-2 px-3 py-3 text-[15px] font-bold ${
              notesChecked
                ? "border-checkin-ring bg-checkin-bg text-checkin-fg"
                : "border-warn-ring bg-warn-bg text-ink"
            } ${editingNotes ? "opacity-60" : "cursor-pointer"}`}>
              <input
                type="checkbox"
                checked={notesChecked}
                disabled={editingNotes}
                onChange={(event) => setAcknowledgedNotes(event.target.checked ? notesKey : null)}
                aria-describedby={memoHelpId}
                className="h-6 w-6 shrink-0 accent-brand-600"
              />
              <span>위 메모를 확인했습니다</span>
            </label>
          )}
          <p id={memoHelpId} className="mt-1.5 text-[13px] font-semibold text-ink-soft">
            {editingNotes ? "메모를 저장하거나 취소한 뒤 확인해 주세요."
              : notesChecked ? "추가 장비·전달사항 확인 완료"
              : `${isCheckout ? "반출" : "반납"} 완료 전, 추가 장비·전달사항을 확인하고 체크해 주세요.`}
          </p>
        </div>
      )}

      {isCheckout && (
        <div className="px-4 pl-5 pt-3">
          <label className={`tap flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-bold ring-1 ${
            trade.kakaoConversationChecked
              ? "bg-checkin-bg text-checkin-fg ring-checkin-ring"
              : "bg-warn-bg text-warn-fg ring-warn-ring"
          }`}>
            <input
              type="checkbox"
              checked={!!trade.kakaoConversationChecked}
              onChange={(event) => setKakaoConversationChecked(trade.tradeId, event.target.checked)}
              className="h-5 w-5 shrink-0 cursor-pointer accent-brand-600"
            />
            <span>카카오톡 대화 내용 확인</span>
          </label>
        </div>
      )}

      {/* 진행 + 토글 */}
      <div className="flex items-center gap-2.5 px-4 pl-5 pt-3">
        <button
          type="button"
          onClick={handleDoneToggle}
          disabled={memoBlocked || completing || alreadyReturned || scheduling || identityBlocked}
          aria-describedby={memoBlocked ? memoHelpId : undefined}
          className={`tap flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 text-[14px] font-bold ring-1 disabled:cursor-not-allowed disabled:opacity-50 ${
            done
              ? "bg-checkin-bg text-checkin-fg ring-checkin-ring"
              : isCheckout
                ? "bg-checkout-fg text-white ring-transparent"
                : "bg-checkin-fg text-white ring-transparent"
          }`}
        >
          <span className={`flex h-5 w-5 items-center justify-center rounded-full ${done ? "bg-checkin-fg/15" : "bg-white/25"}`}>
            <Check className="h-3.5 w-3.5" />
          </span>
          {isCheckout
            ? completing ? "구성 확인 중…" : done ? "반출 완료됨" : "반출 완료"
            : done || alreadyReturned ? "반납 완료됨" : "반납 완료"}
        </button>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="tap flex h-11 items-center gap-1.5 rounded-xl border border-line bg-white px-3 text-[13px] font-bold text-ink-soft shadow-sm"
        >
          {open ? "접기" : "품목 체크"}
          <span className="tabular-nums text-ink-mute">{prog.done}/{prog.total}</span>
          <ChevronRight className={`h-4 w-4 transition-transform ${open ? "-rotate-90" : "rotate-90"}`} />
        </button>
      </div>

      {completionError && <p role="alert" className="mx-4 mt-2 rounded-lg bg-attention-bg p-2 text-sm font-bold text-attention-fg">{completionError}</p>}
      {!isCheckout && returnBlockers.length > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="tap mx-4 ml-5 mt-2.5 block w-[calc(100%-2.25rem)] rounded-xl bg-attention-bg px-3 py-2.5 text-left ring-1 ring-attention-ring"
        >
          <span className="block text-[12px] font-extrabold text-attention-fg">
            {returnTask ? "실물과 대조할 품목" : "개별 반납 기록 안내 · 직원 판단으로 완료 가능"}
          </span>
          <span className="mt-1 block text-[12px] font-semibold leading-relaxed text-attention-fg">
            {returnBlockers.slice(0, 3).map((b) => (
              <span key={b.scheduleId} className="block">
                {b.name}: 반출 {b.expected} / 확인 {b.accounted} / {b.missing ? `미확인 ${b.missing}` : `초과 ${b.over}`}
              </span>
            ))}
            {returnBlockers.length > 3 && <span className="block">외 {returnBlockers.length - 3}개 품목</span>}
          </span>
        </button>
      )}

      {/* 접힌 상태 메모 미리보기 — 펼치기 전에도 메모 존재와 내용이 보여야 한다 */}
      {!open && <CollapsedMemoPreview trade={trade} onOpen={() => setOpen(true)} />}

      {/* 상세 */}
      {open && (
        <div className="px-4 pl-5 pt-1">
          <HandoverChecklist trade={trade} phase={phase} />
          <div className="mt-2 border-t border-line/60">
            {isCheckout && !trade.returnDone && <FieldQuality key={trade.tradeId+"prep"} tradeId={trade.tradeId} initialSection="prep" hint={prepHint(trade)} />}
            <FieldQuality key={trade.tradeId+"issue"} tradeId={trade.tradeId} initialSection="issue" />
          </div>
          <RiskPanel warnings={trade.riskWarnings} phase={phase} equipments={trade.equipments} />
        </div>
      )}

      {/* 사진은 완료 카드가 접혀도 항상 접근할 수 있어야 한다. */}
      <div className="px-4 pb-4 pl-5">
        <PhotoStrip tradeId={trade.tradeId} photos={trade.photos} showThumbnails={open} />
        {!returnTask && <PaymentControls trade={trade} />}
      </div>

      {customerOpen && <CustomerSheet tradeId={trade.tradeId} name={trade.customerName} phone={trade.customerPhone} onClose={() => setCustomerOpen(false)} />}
    </div>
  );
});

function CollapsedMemoPreview({ trade, onOpen }: { trade: Trade; onOpen: () => void }) {
  const itemMemoCount = trade.equipments.filter(
    (e) => String(e.memoCheckout || "").trim() || String(e.memoCheckin || "").trim()
  ).length;
  if (!itemMemoCount) return null;
  return (
    <button type="button" onClick={onOpen} className="tap mx-4 mb-3.5 ml-5 mt-2.5 block w-[calc(100%-2.25rem)] text-left">
      <div className="space-y-1 rounded-xl bg-warn-bg/60 px-2.5 py-2 ring-1 ring-warn-ring/70">
        {itemMemoCount > 0 && (
          <div className="text-[11px] font-bold text-warn-fg/80">📌 품목 특이사항 {itemMemoCount}건 — 눌러서 확인</div>
        )}
      </div>
    </button>
  );
}
