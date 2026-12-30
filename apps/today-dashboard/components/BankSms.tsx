"use client";

import { useEffect, useState } from "react";
import { authFetch } from "@/lib/data/authFetch";

type Alert = {
  at: string;
  received: string;
  sender: string;
  amount: number;
  named: boolean;
  overlap: boolean;
  stage: "sms" | "ledger" | "linked" | "other";
};
type Snapshot = {
  trade: string;
  name: string;
  balance: number | null;
  checked: string;
  review: boolean;
  mirror: boolean;
  paidAmount?: number;
  supplyAdjustment?: number;
  supplyPending?: boolean;
  vatRequested?: boolean;
  vatReceived?: boolean;
  rows: Alert[];
};
type State = { snapshot?: Snapshot; error?: string };

const won = (n: number) => n.toLocaleString("ko-KR") + "원";
function clock(time: string, seconds = false) {
  return new Date(time).toLocaleTimeString("ko-KR", {
    timeZone: "Asia/Seoul", hour12: false, hour: "2-digit", minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
  });
}

// One in-flight request per visible dialog. Hide old evidence on lookup failure,
// tab backgrounding, a changed trade or a changed payer.
export function watchBankSms(trade: string, sender: string, update: (state: State) => void) {
  let timer: ReturnType<typeof setTimeout>;
  let current: AbortController | undefined;
  let disposed = false;
  async function read() {
    if (disposed || document.hidden) return;
    const controller = new AbortController();
    current = controller;
    const timeout = setTimeout(() => controller.abort(), 8000);
    let retry = true;
    try {
      const response = await authFetch("/api/follow-ups/bank", {
        method: "POST", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sms", trade, sender }),
      });
      const data = await response.json();
      if (current !== controller) return;
      if (controller.signal.aborted) throw new Error("timeout");
      if (!response.ok) {
        retry = ![400, 401, 403, 404].includes(response.status);
        update({ error: data.error || "은행 알림 조회 실패" });
      } else if (data.trade === trade && Array.isArray(data.rows)) {
        update({ snapshot: data });
      } else throw new Error("invalid response");
    } catch {
      if (current === controller) update({ error: "은행 알림 조회가 지연돼 다시 확인 중입니다. 재입금을 요청하지 마세요." });
    } finally {
      clearTimeout(timeout);
      if (current === controller && retry) timer = setTimeout(read, 3000);
    }
  }
  function cancel() {
    clearTimeout(timer);
    const pending = current;
    current = undefined;
    pending?.abort();
  }
  function visibility() {
    cancel();
    update({});
    if (!document.hidden) void read();
  }
  document.addEventListener("visibilitychange", visibility);
  if (sender) timer = setTimeout(read, 350);
  else void read();
  return () => {
    disposed = true;
    cancel();
    document.removeEventListener("visibilitychange", visibility);
  };
}

export function BankSms({trade, sender}: {trade: string; sender: string}) {
  const [state, setState] = useState<State>({});
  useEffect(() => watchBankSms(trade, sender, setState), [trade, sender]);
  if (state.error) return <p role="alert" className="rounded-xl bg-attention-bg p-3 text-attention-fg">{state.error}</p>;
  return state.snapshot ? <SmsEvidence data={state.snapshot}/> : <p role="status">은행 입금 내역 확인 중…</p>;
}

export function SmsEvidence({data}: {data: Snapshot}) {
  const row = data.rows[0];
  if (data.vatReceived && data.balance === 0 && data.paidAmount) {
    return <p role="status" className="rounded-xl bg-paper p-3 font-bold">{data.name} · 부가세 포함 {won(data.paidAmount)} 입금 확인</p>;
  }
  if (data.vatRequested && data.supplyAdjustment) {
    return <p role="status" className="rounded-xl bg-paper p-3">{data.name} · 공급가액 입금 완료. 계산서 요청이 있어 부가세 {won(data.supplyAdjustment)}을 원장에서 확인하세요. 중복 입금을 요청하지 마세요.</p>;
  }
  if (data.supplyAdjustment && data.balance === 0 && data.paidAmount) {
    return <section role="status" className="rounded-xl bg-paper p-3">
      <b>{data.name} · 공급가액 정산 완료</b>
      <p>실입금 {won(data.paidAmount)} · 남은 금액 0원</p>
      <p className="text-xs text-ink-mute">원청구액 {won(data.paidAmount + data.supplyAdjustment)} · 차액 {won(data.supplyAdjustment)}은 청구하지 마세요.</p>
    </section>;
  }
  if (data.supplyPending && data.paidAmount) {
    return <p role="status" className="rounded-xl bg-attention-bg p-3 text-attention-fg">
      {data.name} · 공급가액 {won(data.paidAmount)} 입금 확인. 계산서 요청·후불·분할 여부를 확인하기 전에는 차액을 청구하지 마세요.
    </p>;
  }
  const duplicate = data.rows.length > 1 || row?.overlap;
  const exact = row && row.named && row.amount === data.balance && !duplicate && !data.review;
  const warning = !row ? "" :
    data.rows.some(r => r.stage === "other") ? "다른 거래에 연결된 입금이 있습니다. 중복 처리하지 마세요." :
    duplicate ? "같은 조건의 거래나 입금이 여러 건입니다. 이체 내역을 대조하세요." :
    row.stage === "linked" ? "이 거래에 이미 연결된 입금입니다." :
    data.review || data.balance === null ? "장부 금액을 다시 확인하세요." :
    row.amount * 11 === data.balance * 10 ? "공급가액과 일치합니다. 원장 대조 전에는 차액을 청구하지 마세요." :
    row.amount !== data.balance ? "남은 금액과 다릅니다. 이체 내역을 대조하세요." :
    !row.named ? "예약과 다른 입금자입니다. 이체 내역을 대조하세요." :
    row.stage === "ledger" ? "은행 원장에도 표시됐습니다. 수납 연결을 확인하세요." :
    "이름·금액 일치 · 고객의 이체 시각도 확인하세요.";
  return (
    <section aria-label="최근 30분 은행 입금 알림" className="rounded-xl bg-paper p-3">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <b>{data.name} · {data.balance === null ? "장부 확인 중" : "남은 금액 " + won(data.balance)}</b>
        <span className="text-xs text-ink-mute">{clock(data.checked, true)} 조회 · 자동 갱신</span>
      </div>
      <div aria-live="polite">
        {!row ? <p className="mt-2">{!data.mirror && <b className="block text-attention-fg">은행 알림 동기화 지연 · 은행 원장도 확인하세요.</b>}최근 30분간 일치하는 입금 알림이 없습니다. 이 결과만으로 미입금을 판단하지 마세요.</p> :
          <>
            {data.rows.map((item, i) => (
              <div key={i} className="mt-2 border-t border-line pt-2">
                <div className="flex flex-wrap justify-between gap-1 text-base font-bold">
                  <span className="break-all">{item.sender}</span><span>{won(item.amount)}</span>
                </div>
                <p className="text-xs text-ink-soft">우리은행 {clock(item.at)} 입금 · {clock(item.received, true)} 알림 수신</p>
              </div>
            ))}
            <p className={"mt-2 font-bold " + (exact && row.stage !== "other" ? "text-brand-700" : "text-attention-fg")}>{warning}</p>
            {data.rows.some(r => r.stage === "sms") && <p className="mt-1 text-xs text-ink-soft">은행 알림만 확인됐습니다. 수납은 은행 원장으로 처리됩니다.</p>}
          </>}
      </div>
    </section>
  );
}
