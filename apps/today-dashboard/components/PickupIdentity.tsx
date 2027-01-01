"use client";

import { useEffect, useId, useState } from "react";
import { authFetch } from "@/lib/data/authFetch";
import type { Trade } from "@/lib/domain/types";
import { isSupabase } from "@/lib/supabase/client";

const proofs = { card: "학생증", enrollment: "재학증명서", not_student: "비학생" };
type Proof = keyof typeof proofs;
type Pending = { status: "pending"; revision: string; student: boolean; missed: boolean; uncertain: boolean };
type State = { rentals?: number; points?: number; offer?: number } & (Pending | { status: "verified"; proof: Proof; at: string; staff: string | null }
  | { status: "repeat"; history?: boolean } | { status: "error" });
const url = "/api/checkout/identity";
const changed = "pickup-identity-changed";
const queue = new Map<string, Set<(v: State) => void>>();
let timer: ReturnType<typeof setTimeout> | undefined;

// Visible cards and reminders for collapsed pickups share one read. No cross-login storage.
function read(id: string, receive: (v: State) => void) {
  if (!queue.has(id)) queue.set(id, new Set());
  queue.get(id)!.add(receive);
  if (timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    const batch = new Map(queue);
    queue.clear();
    const ids = [...batch.keys()];
    for (let i = 0; i < ids.length; i += 80) {
      const page = ids.slice(i, i + 80);
      void (async () => {
        let cards: Record<string, State> = {};
        try {
          const response = await authFetch(url, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ids: page }), signal: AbortSignal.timeout(12000),
          });
          if (response.ok) cards = await response.json() ?? {};
        } catch { /* A failed read must not clear a pickup. */ }
        for (const key of page) batch.get(key)?.forEach(fn => fn(cards[key] ?? { status: "error" }));
      })();
    }
  }, 25);
}

export function usePickupIdentity(t: Trade, enabled: boolean) {
  const active = enabled && isSupabase && !t.returnDone && t.contractStatus !== "반납완료" && t.contractStatus !== "취소";
  const key = active ? JSON.stringify([t.tradeId, t.customerName, t.customerPhone, t.checkoutAt, t.discountType]) : "";
  const [result, set] = useState<{ key: string; state: State }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!key) { set(undefined); return; }
    let sequence = 0;
    const refresh = () => {
      const request = ++sequence;
      read(t.tradeId, state => { if (sequence === request) set({ key, state }); });
    };
    const onChange = (event: Event) => {
      const applies = (event as CustomEvent).detail?.applies;
      if (!applies || applies((t.customerPhone || "").replace(/\D/g, "").slice(-8))) refresh();
    };
    const onVisible = () => { if (!document.hidden) refresh(); };
    refresh();
    window.addEventListener(changed, onChange);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      sequence++;
      window.removeEventListener(changed, onChange);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [key, t.tradeId, t.customerPhone, attempt]);
  const state = key && key === result?.key ? result.state : undefined;
  return {
    state, active, blocked: active && state?.status !== "verified" && state?.status !== "repeat",
    retry: () => { set(undefined); retry(v => v + 1); },
    accept: (state: State) => {
      set({ key, state });
      window.dispatchEvent(new Event(changed));
    },
  };
}

type Identity = ReturnType<typeof usePickupIdentity>;
const panel = "mx-4 mt-3 rounded-xl bg-attention-bg p-3 text-[13px] text-attention-fg ring-1 ring-attention-ring";
const action = "tap min-h-10 shrink-0 rounded-lg bg-ink px-3 py-2 text-[13px] font-bold text-white disabled:opacity-45";

function CheckForm({ tradeId, pending, identity, afterPickup }: {
  tradeId: string; pending: Pending; identity: Identity; afterPickup: boolean;
}) {
  const group = useId();
  const [open, expand] = useState(false);
  const [checked, check] = useState(false);
  const [proof, choose] = useState<Proof>();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const ready = checked && proof && !(pending.student && proof === "not_student");
  async function confirm() {
    if (!ready || busy) return;
    setBusy(true);
    fail("");
    try {
      const response = await authFetch(url, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tradeId, revision: pending.revision, idChecked: checked, proof }),
        signal: AbortSignal.timeout(12000),
      });
      const data = await response.json();
      if (response.ok && data?.status === "verified") identity.accept(data);
      else fail(data?.error || "저장 여부를 다시 확인해 주세요.");
    } catch {
      fail("저장 여부를 다시 확인해 주세요.");
    } finally { setBusy(false); }
  }

  const title = pending.student ? "신분증·학생증 미확인" : "신분증·학생 여부 미확인";
  return <section className={panel} aria-label="반출 전 본인 확인">
    <div className="flex items-center justify-between gap-1.5">
      <div>
        <p className="text-[12px] font-bold">{afterPickup ? "반출 후 누락 · 반납 때 확인" : pending.missed
          ? "이전 방문 누락 · 반출 전 필수" : pending.uncertain ? "방문 이력 불명 · 반출 전 필수" : "첫 방문 · 반출 전 필수"}</p>
        <p className="text-[15px] font-extrabold">{title}</p>
      </div>
      <button type="button" aria-expanded={open} disabled={busy} onClick={() => expand(!open)} className={action}>
        {open ? "접기" : "확인하기"}
      </button>
    </div>
    {open && <fieldset disabled={busy} className="mt-2 min-w-0 rounded-lg bg-white p-3 text-ink">
      <p className="text-[12px] text-ink-soft">현장에서 직접 대조하세요. 사진이나 번호는 남기지 마세요.</p>
      <label className="flex min-h-11 items-center gap-2 font-bold">
        <input type="checkbox" checked={checked} onChange={e => check(e.target.checked)} className="h-5 w-5 shrink-0 accent-brand-600" />
        신분증 이름·사진과 예약자 일치
      </label>
      <div className="border-t border-line pt-2 font-bold">학생 증빙{pending.student ? " 필수" : " 또는 비학생 확인"}</div>
      <div className="flex flex-wrap gap-x-3">
        {(Object.keys(proofs) as Proof[]).map(p => p === "not_student" && pending.student ? null :
          <label key={p} className="flex min-h-11 items-center gap-1.5 font-semibold">
            <input type="radio" name={group} value={p} checked={proof === p} onChange={() => choose(p)} className="h-4 w-4 accent-brand-600" />
            {proofs[p]}
          </label>)}
      </div>
      <button type="button" className={action + " w-full"} disabled={!ready || busy} onClick={confirm}>
        {busy ? "기록 중…" : "직접 확인한 내용 저장"}
      </button>
      {error && <p role="alert" className="mt-2 text-attention-fg">{error} <button type="button" onClick={identity.retry} className="font-bold underline">다시 조회</button></p>}
    </fieldset>}
  </section>;
}

export function PickupIdentity({ trade, identity }: { trade: Trade; identity: Identity }) {
  const { state } = identity;
  if (!identity.active) return null;
  if (state?.status === "repeat") return !trade.setupDone && (state.history || state.rentals !== undefined)
    ? <p className="mx-5 mt-2 text-[12px] font-semibold text-ink-soft">
      {state.history ? "재방문 · 과거 이용 기록과 이름·연락처 일치" : "재방문"}
      {state.rentals !== undefined && <span> · 누적 {state.rentals}회</span>}
      {state.points !== undefined && <span> · 적립 {state.points}회</span>}
      {!!state.offer && <strong className="block text-brand-700">추가 {state.offer}% 할인 · 고객명에서 확인</strong>}
    </p> : null;
  if (!state) return <p className="mx-5 mt-2 text-xs text-ink-mute">방문 이력 확인 중…</p>;
  if (state.status === "error") return <p role="alert" className={panel}>본인 확인 기록 조회 실패
    <button type="button" onClick={identity.retry} className="ml-3 font-bold underline">다시 조회</button></p>;
  if (state.status === "verified") return <p className="mx-5 mt-2 text-[12px] font-bold text-checkin-fg">
    신분증·{proofs[state.proof]} 확인 완료 · {state.staff && state.staff + " · "}
    {new Date(state.at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}
  </p>;
  return <CheckForm key={state.revision + state.student} tradeId={trade.tradeId} pending={state}
    identity={identity} afterPickup={trade.setupDone || trade.contractStatus === "반출"} />;
}

// Already-dispatched trades are normally hidden in the collapsed completed list.
export function MissedPickup({ trade, show }: { trade: Trade; show: (id: string) => void }) {
  const identity = usePickupIdentity(trade, trade.setupDone);
  const state = identity.state;
  if (state?.status === "error") return <button type="button" className="text-sm font-bold text-attention-fg" onClick={identity.retry}>
    {trade.customerName} 본인 확인 기록 다시 조회</button>;
  if (state?.status !== "pending") return null;
  return <button type="button" onClick={() => show(trade.tradeId)}
    className="tap flex w-full items-center justify-between gap-2 rounded-xl bg-attention-bg p-3 text-left text-sm font-bold text-attention-fg ring-1 ring-attention-ring">
    <span>{trade.customerName} · 반출 후 {state.student ? "신분증·학생증" : "본인 확인"} 누락</span>
    <span className="shrink-0 underline">기록 열기</span>
  </button>;
}
