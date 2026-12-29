"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { authFetch } from "@/lib/data/authFetch";
import { PREP, SHOP, STAGES, RESOLVED, canPrint, koreaDay,
  type FieldEvent, type QualityCommand, type QualityData } from "@/lib/domain/fieldQuality";

const tabs = { prep: "출고 점검", shop: "매장 정리", issue: "고장 대응", draft: "마감 안내" };
type Section = keyof typeof tabs;
type Run = (command?: QualityCommand) => Promise<boolean>;
const action = "tap min-h-10 rounded-lg bg-ink px-3 py-2 text-[13px] font-bold text-white disabled:opacity-40";
const input = "w-full min-w-0 rounded-lg border border-line bg-white px-2 py-2 text-base text-ink";
const time = (iso: string) => new Date(iso).toLocaleString("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hourCycle: "h23", hour: "2-digit", minute: "2-digit",
});

export function FieldQuality({ tradeId, initialSection }: { tradeId: string; initialSection?: Section }) {
  const [section, setSection] = useState<Section | undefined>(initialSection);
  const [data, setData] = useState<QualityData>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [printing, setPrinting] = useState<QualityData>();
  const lock = useRef(false);
  const closePrint = useCallback(() => setPrinting(undefined), []);

  const run: Run = async command => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    setPrinting(undefined);
    try {
      const res = await authFetch("/api/field-quality" + (command ? "" : "?tradeId=" + encodeURIComponent(tradeId)), {
        method: command ? "POST" : "GET", cache: "no-store", signal: AbortSignal.timeout(command?.action === "draft" ? 65000 : 20000),
        ...(command && {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...command, tradeId, day: data?.day, snapshot: data?.snapshot,
            revision: command.action === "shop" ? data?.shopRevision : data?.revision }),
        }),
      });
      const next = await res.json();
      if (!res.ok || next.tradeId !== tradeId) {
        if (res.status !== 422) setData(undefined);
        else setData(old => old && { ...old, draft: undefined });
        setError(next.error || "새로 읽고 기록을 확인해 주세요.");
        return false;
      }
      setData(next);
      if (command?.action === "issue") window.dispatchEvent(new Event("field-quality-changed"));
      if (command?.action === "print") setPrinting(next);
      return true;
    } catch {
      setData(undefined);
      setError("서버 기록을 확인할 수 없습니다. 새로 읽고 확인해 주세요.");
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  // 일정 목록을 한번에 열어도 점검을 직접 펼친 거래만 요청한다.
  useEffect(() => {
    if (section) void run();
    else { setData(undefined); setError(""); }
    // 읽기에는 이전 응답의 버전이 필요 없다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tradeId, section]);
  const ready = data?.tradeId === tradeId ? data : undefined;
  return <section aria-label="현장 점검" className="min-w-0 text-[13px]">
    <div className="grid grid-cols-4 gap-1 rounded-xl bg-paper p-1">
      {(Object.keys(tabs) as Section[]).map(key => <button type="button" key={key} disabled={busy}
        aria-expanded={section === key} onClick={() => { setSection(s => s === key ? undefined : key); setData(undefined); }}
        className={`tap min-h-9 rounded-lg px-1 text-xs font-bold ${section === key ? "bg-white text-brand-700 shadow-sm" : "text-ink-soft"}`}>
        {tabs[key]}
      </button>)}
    </div>
    {section && <div className="mt-1.5 space-y-2 rounded-xl border border-line bg-white p-2.5">
      <div className="flex items-center justify-between gap-2 text-xs text-ink-mute">
        <span>{ready && `${ready.customer} · ${tradeId} · 로그인 ${ready.staff}`}</span>
        <button type="button" disabled={busy} className="tap min-h-8 shrink-0 px-1 font-bold underline" onClick={() => void run()}>
          {busy ? "확인 중…" : "새로 읽기"}
        </button>
      </div>
      {error && <p role="alert" className="rounded-lg bg-attention-bg p-2 font-semibold text-attention-fg">{error}</p>}
      {ready && <fieldset disabled={busy} className="min-w-0 space-y-2">
        {(section === "prep" || section === "shop") && <CheckPanel key={section} shop={section === "shop"} data={ready} run={run} />}
        {section === "issue" && <IssuePanel data={ready} run={run} />}
        {section === "draft" && <DraftPanel data={ready} run={run} busy={busy} />}
      </fieldset>}
    </div>}
    {printing && <InspectionPrint data={printing} close={closePrint} />}
  </section>;
}

function CheckPanel({ shop, data, run }: { shop: boolean; data: QualityData; run: Run }) {
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState("");
  const checks = shop ? data.shop : data.checks;
  const actionType = shop ? "shop" : "prep";
  const rows: { key: string; label: string; optional?: boolean }[] = shop ? SHOP : PREP;
  return <>
    <div className="flex justify-between gap-2 font-bold">
      <span>{shop ? `${data.day} · 전 직원 공통` : "출고 전 실물 점검"}</span>
      <span className="text-checkout-fg">{Object.keys(checks).length} / {rows.length}</span>
    </div>
    {!shop && <>
      <div className="max-h-36 overflow-auto rounded-lg bg-paper p-2">
        {data.items.map(({ id, label, qty }) => <div key={id} className="flex justify-between gap-2 py-0.5">
          <span className="break-words">{label}</span><b className="shrink-0 tabular-nums">× {qty}</b>
        </div>)}
      </div>
      {data.returned ? <p className="text-ink-mute">반납한 거래에는 새 출고 점검을 추가할 수 없습니다.</p> :
        data.prepBlock ? <p className="text-attention-fg">{data.prepBlock}</p> :
        <p className="text-xs text-ink-mute">위 목록과 실제 장비를 대조하고 직접 확인한 항목만 체크하세요. 모델이나 수량이 바뀌면 다시 점검합니다.</p>}
      {data.stale && !canPrint(data) && <p className="text-warn-fg">변경 전 기록은 점검표에서 제외했습니다.</p>}
    </>}
    <div className="divide-y divide-line/60">
      {rows.map(({ key, label, optional }) => {
        const event = checks[key];
        const na = event?.state === "해당 없음";
        const blocked = !shop && (!!data.prepBlock || data.returned);
        return <div key={key}>
          <div className="flex items-center justify-between gap-2">
            <button type="button" disabled={blocked && !event} aria-pressed={!!event}
              onClick={() => void run({ action: actionType, topic: key, state: event ? "취소" : "확인" })}
              className="tap flex min-h-11 flex-1 items-center gap-2 py-1.5 text-left font-semibold disabled:opacity-50">
              <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md ${na ? "bg-paper text-ink-mute" : event ? "bg-checkin-fg text-white" : "border border-line"}`}>
                {na ? "–" : event ? "✓" : ""}
              </span>
              <span>{label}
                {event && <span className="block break-all text-[11px] font-medium text-ink-mute">
                  {na && `해당 없음 · ${event.note} · `}{event.staff_name} · {time(event.created_at)} · 눌러서 확인 취소
                </span>}
              </span>
            </button>
            {optional && !data.required.includes(key) && !event && <button type="button" disabled={blocked}
              className="tap min-h-10 shrink-0 px-1 text-xs font-semibold text-ink-mute underline"
              onClick={() => { setEditing(key === editing ? "" : key); setReason(""); }}>
              {editing === key ? "닫기" : "해당 없음"}
            </button>}
          </div>
          {editing === key && !event && <div className="mb-2 flex min-w-0 gap-1">
            <input className={input} aria-label={label + " 해당 없음 근거"} placeholder="근거 예) 렌즈 없는 조명 대여"
              maxLength={400} value={reason} onChange={e => setReason(e.target.value)} />
            <button type="button" disabled={blocked || reason.trim().length < 2} className={action + " shrink-0"}
              onClick={async () => { if (await run({ action: "prep", topic: key, state: "해당 없음", note: reason })) setEditing(""); }}>기록</button>
          </div>}
        </div>;
      })}
    </div>
    {!shop && <button type="button" className={action + " w-full"} disabled={!canPrint(data)}
      onClick={() => void run({ action: "print" })}>고객용 점검 카드 인쇄</button>}
  </>;
}

function IssueRecord({ history, day, run }: { history?: FieldEvent[]; day: string; run: Run }) {
  const [stage, setStage] = useState("");
  const [note, setNote] = useState("");
  const due = history && koreaDay(history[0].created_at, 1);
  const closed = history?.at(-1)?.state === RESOLVED;
  const canResolve = due && due <= day && history.length > 1;
  return <div className="space-y-2 rounded-lg bg-paper p-2.5">
    {history ? <>
      <p className="font-bold">{closed ? "후속 확인 완료" : `${due} · 고객에게 촬영 결과 확인`}</p>
      {history.map(row => <div className="border-l-2 border-line pl-2" key={row.revision}>
        <p className="text-xs text-ink-mute">{time(row.created_at)} · {row.staff_name}</p>
        <p className="break-words"><b>{row.state}</b> · {row.note}</p>
      </div>)}
    </> : <strong>새 고장 접수</strong>}
    {!closed && <>
      {history && <select className={input} value={stage} aria-label="실제 대응 단계" onChange={e => setStage(e.target.value)}>
        <option value="">실제 대응 선택</option>
        {STAGES.slice(1).map(s => <option key={s} value={s} disabled={s === RESOLVED && !canResolve}>{s}</option>)}
      </select>}
      <textarea className={input} rows={2} maxLength={400} value={note} onChange={e => setNote(e.target.value)}
        aria-label={history ? "실제 조치 결과" : "고장 접수 내용"}
        placeholder={!history ? "장비명, 증상, 촬영에 미치는 영향" : stage === RESOLVED ? "고객과 확인한 촬영 결과와 마무리 내용" : "실제 조치·안내 내용과 다음 연락 시간"} />
      <button type="button" className={action + " w-full"} disabled={note.trim().length < 2 || (!!history && !stage)}
        onClick={async () => {
          if (await run({ action: "issue", issueId: history?.[0].issue_id ?? undefined, stage: history ? stage : STAGES[0], note })) {
            setNote(""); setStage("");
          }
        }}>{history ? "대응 기록" : "접수하고 다음 날 확인 등록"}</button>
    </>}
  </div>;
}
function IssuePanel({ data, run }: { data: QualityData; run: Run }) {
  return <>
    <p className="leading-relaxed">촬영이 멈췄다면 즉시 교체 장비와 퀵 도착 시간을 확인하세요. 더 빠르면 근처 대여점에 재고를 확인하고 고객에게 진행 상황을 알려 주세요.</p>
    <p className="text-xs text-ink-mute">접수하면 직원 할 일에 등록됩니다. 고객 연락과 퀵 요청은 직접 진행하세요.</p>
    {data.issues.map(history => <IssueRecord key={history[0].issue_id} history={history} day={data.day} run={run} />)}
    <IssueRecord day={data.day} run={run} />
  </>;
}

function DraftPanel({ data, run, busy }: { data: QualityData; run: Run; busy: boolean }) {
  const [reviewed, setReviewed] = useState(false);
  return <>
    <p>반납 수량, 수납·증빙, 고장 대응과 약속을 다시 확인한 뒤 안내 초안을 만듭니다.</p>
    <label className="flex items-start gap-2 py-1 font-semibold">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />
      결제와 증빙 발행 내역을 확인했고 카톡·전화·메모에 남은 약속이 없습니다.
    </label>
    <button type="button" disabled={!reviewed} className={action} onClick={() => void run({ action: "draft", reviewed })}>원장 확인 후 초안 보기</button>
    {reviewed && !busy && data.draft && <div className="space-y-1">
      <p className="text-xs font-bold text-ink-mute">직접 검토용 · 자동 발송 안 함</p>
      <p className="select-text whitespace-pre-line rounded-lg bg-paper p-3 leading-relaxed">{data.draft}</p>
    </div>}
  </>;
}

// 인쇄 전용 영역에는 직원용 메모·제외 사유·연락처·다른 거래를 렌더링하지 않는다.
export function InspectionCard({ data }: { data: QualityData }) {
  if (!canPrint(data)) return null;
  return <article className="mx-auto max-w-[116mm] border border-black p-4 text-[10pt] leading-snug text-black">
    <header className="mb-2 border-b-2 border-black pb-2">
      <div className="flex justify-between"><b>VILLAGE · 출고 점검 카드</b><span>{data.tradeId}</span></div>
      <div className="mt-1 flex justify-between"><strong>{data.customer}님</strong><span>반출 {time(data.checkout)}</span></div>
    </header>
    {data.items.map(item => <div key={item.id} className="flex break-inside-avoid justify-between gap-2 py-0.5">
      <span>{item.label}</span><b className="shrink-0">× {item.qty}</b>
    </div>)}
    <div className="mt-2 border-t border-black pt-2 text-[9pt]">
      {PREP.map(({ key, label }) => <div key={key} className="flex break-inside-avoid justify-between gap-2 py-0.5">
        <span>{label}</span><b className="shrink-0">{data.checks[key].state} · {data.checks[key].staff_name}</b>
      </div>)}
    </div>
    <p className="mt-2 border-t border-black pt-2">사용 중 불편이 생기면 빌리지로 바로 연락해 주세요.</p>
  </article>;
}
function InspectionPrint({ data, close }: { data: QualityData; close: () => void }) {
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => window.print());
    window.addEventListener("afterprint", close);
    return () => { window.cancelAnimationFrame(frame); window.removeEventListener("afterprint", close); };
  }, [close]);
  return createPortal(<div id="field-print" className="hidden print:block">
    <style media="print">{`body > :not(#field-print) { display: none !important; } body { background: white !important; height: auto !important; overflow: visible !important; }`}</style>
    <InspectionCard data={data} />
  </div>, document.body);
}
