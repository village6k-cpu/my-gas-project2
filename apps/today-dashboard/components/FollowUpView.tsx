"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { authFetch } from "@/lib/data/authFetch";
import { IncidentView } from "./IncidentView";
import { ServiceDesk } from "./ServiceDesk";
import { ViewHeader } from "@/components/ViewHeader";
import { Refresh } from "@/components/icons";
import { actionBody, buildInboxView } from "@/lib/followups/inbox-model.mjs";
import { OwnerTriageView } from "@/components/OwnerTriageView";
import { AutomationAuditView } from "@/components/AutomationAuditView";
import dynamic from "next/dynamic";

const InvoiceRequestsView = dynamic(() => import("@/components/InvoiceRequestsView").then(mod => mod.InvoiceRequestsView));

type ViewKey = "now" | "snoozed" | "completed";
type FollowUpSection = ViewKey | "automation" | "invoices" | "owner";
type CategoryKey = "schedule" | "quote" | "settlement" | "customer" | "operations";
type WorkState = "open" | "in_progress" | "snoozed" | "resolved" | "dismissed";
type Priority = "p0" | "urgent" | "normal" | "low";
type FilterState = { view: ViewKey; category: CategoryKey | null };
type WorkAction =
  | { type: "progress" | "ack_p0" | "request_resolve" | "complete" | "dismiss" }
  | { type: "snooze"; snoozedUntil: string };
type WorkStep = {
  id: string;
  version: number;
  category: CategoryKey;
  workTypeLabel: string;
  priority: Priority;
  state: WorkState;
  taskLabel: string;
  dueAt: string | null;
  snoozedUntil: string | null;
  updatedAt: string;
};
type InquiryCase = {
  id: string;
  state: ViewKey;
  priority: Priority;
  title: string;
  ownerBrief: string;
  requestSummary: string;
  problemSummary: string;
  nextActionSummary: string;
  receivedAt: string;
  updatedAt: string;
  categories: CategoryKey[];
  completedStepCount: number;
  totalStepCount: number;
  steps: WorkStep[];
  receivedLabel: string;
  ageLabel: string;
  progressLabel: string;
  previewLines: { label: "요청" | "문제" | "할 일"; text: string }[];
};
type InboxPayload = {
  ok: true;
  source: "work_items_v2_cases";
  summary: {
    now: number;
    snoozed: number;
    completed: number;
    p0: number;
    byCategory: Record<CategoryKey, number>;
  };
  cases: InquiryCase[];
  nextCursor: string | null;
  omittedCount: number;
};
type InboxModel = {
  tabs: { key: ViewKey; label: string; count: number }[];
  categories: { key: CategoryKey; label: string; count: number }[];
  rows: InquiryCase[];
  selected: InquiryCase | null;
  emptyLabel: string;
};
type Snapshot = { filterKey: string; after: string | null; model: InboxModel; payload: InboxPayload };

const VIEW_LABELS: Record<ViewKey, string> = {
  now: "지금 할 일",
  snoozed: "미뤄둔 일",
  completed: "완료",
};
const CATEGORY_LABELS: Record<CategoryKey, string> = {
  schedule: "예약·스케줄",
  quote: "견적·가격",
  settlement: "정산·서류",
  customer: "고객 응대",
  operations: "운영·예외",
};
const CASE_STATE_LABELS: Record<ViewKey, string> = {
  now: "처리 필요",
  snoozed: "미뤄둠",
  completed: "완료",
};
const STEP_STATE_LABELS: Record<WorkState, string> = {
  open: "대기",
  in_progress: "진행 중",
  snoozed: "미뤄둠",
  resolved: "완료",
  dismissed: "업무 아님",
};
const PRIORITY_LABELS: Record<Priority, string> = {
  p0: "즉시 확인",
  urgent: "긴급",
  normal: "보통",
  low: "낮음",
};

function currentFilterKey(filter: FilterState) {
  return `${filter.view}:${filter.category || "all"}`;
}

function formatDateTime(value: string | null) {
  if (!value) return "기한 없음";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "기한 없음";
  return date.toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function oneHourLater() {
  return new Date(Date.now() + 60 * 60 * 1000).toISOString();
}

function caseTone(caseItem: InquiryCase) {
  if (caseItem.priority === "p0") return "border-attention-ring bg-attention-bg/55";
  if (caseItem.steps.some((stepItem) => stepItem.dueAt && Date.parse(stepItem.dueAt) <= Date.now())) {
    return "border-warn-ring bg-warn-bg/45";
  }
  return "border-line bg-white";
}

export function FollowUpView({ active: paneActive = true }: { active?: boolean }) {
  const [,updateInvoiceCount]=useState(0);
  const [sectionKey,setKey]=useState<string|null>(null);
  useEffect(()=>{if(paneActive)setKey(new URLSearchParams(window.location.search).get("section")||"desk");},[paneActive]);
  if(sectionKey===null) return null;
  if(sectionKey==="history" || sectionKey==="repeats") return <IncidentView active={paneActive} repeatsOnly={sectionKey==="repeats"} />;
  if(sectionKey==="invoices") return <div className="safe-top min-h-screen bg-paper pb-24">
    <ViewHeader title="계산서 요청"><a href="/follow-ups" className="font-bold text-brand-700">← 근무 후속업무</a></ViewHeader>
    <InvoiceRequestsView active={paneActive} refreshVersion={0} onCount={updateInvoiceCount} />
  </div>;
  return ["owner","original","automation"].includes(sectionKey)
    ? <SourceView active={paneActive}/> : <ServiceDesk active={paneActive} initial={sectionKey==="decision" ? "decision" : "staff"}/>;
}

function SourceView({active:paneActive}:{active:boolean}) {
  const [section, setSection] = useState<FollowUpSection>("now");
  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("section");
    if (initial === "automation") setSection("automation");
    if (initial === "owner") setSection("owner");
    if (initial === "invoices") { setSection("invoices"); setInvoiceVisited(true); }
  }, []);
  const [status, setStatus] = useState<FilterState>({ view: "now", category: null });
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [pageCursors, setPageCursors] = useState<(string | null)[]>([null]);
  const after = pageCursors.at(-1) || null;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [auditRefreshVersion, setAuditRefreshVersion] = useState(0);
  const [invoiceRefreshVersion, setInvoiceRefreshVersion] = useState(0);
  const [invoiceCount, setInvoiceCount] = useState<number | null>(null);
  const [invoiceVisited, setInvoiceVisited] = useState(false);
  const sheetDragStartY = useRef<number | null>(null);

  const closeMobileDetail = useCallback(() => setMobileDetailOpen(false), []);

  useEffect(() => {
    if (!mobileDetailOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMobileDetail();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [closeMobileDetail, mobileDetailOpen]);

  const load = useCallback(async (filter: FilterState, after: string | null = null) => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    const params = new URLSearchParams({ view: filter.view, limit: "200" });
    if (filter.category) params.set("category", filter.category);
    if (after) params.set("after", after);
    try {
      const response = await authFetch(`/api/follow-ups?${params.toString()}`);
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error("read failed");
      const model = buildInboxView({
        payload,
        view: filter.view,
        category: filter.category,
        selectedId: selectedIdRef.current,
        now: new Date().toISOString(),
      }) as InboxModel;
      if (requestId !== requestIdRef.current) return;
      setSnapshot({ filterKey: currentFilterKey(filter), after, model, payload: payload as InboxPayload });
      const nextSelected = model.selected?.id || null;
      selectedIdRef.current = nextSelected;
      setSelectedId(nextSelected);
      setUnavailable(false);
      setNotice("");
    } catch {
      if (requestId !== requestIdRef.current) return;
      setUnavailable(true);
      setNotice("후속업무 정보를 불러오지 못했습니다. 마지막으로 확인한 내용을 표시합니다.");
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!paneActive) return;
    if (section === "automation" || section === "invoices" || section === "owner") return;
    load(status, after);
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      load(status, after);
    };
    const timer = setInterval(tick, 30_000);
    const onVisible = () => {
      if (typeof document !== "undefined" && !document.hidden) load(status, after);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [status, after, section, load, paneActive]);

  useEffect(() => {
    if (!paneActive) return;
    let cancelled = false;
    authFetch("/api/follow-ups/invoices?count=1").then(async response => {
      const data = await response.json();
      if (!cancelled && response.ok && data.ok && Number.isSafeInteger(data.count)) setInvoiceCount(data.count);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [paneActive]);

  const model = snapshot?.model || null;
  const dataIsCurrent = snapshot?.filterKey === currentFilterKey(status) && snapshot.after === after;
  const selected = useMemo(
    () => model?.rows.find((caseItem) => caseItem.id === selectedId) || model?.rows[0] || null,
    [model, selectedId],
  );

  const selectRow = useCallback((id: string) => {
    selectedIdRef.current = id;
    setSelectedId(id);
    setMobileDetailOpen(true);
  }, []);

  const changeFilter = useCallback((next: FilterState) => {
    setSection(next.view);
    setStatus(next);
    setPageCursors([null]);
    setMobileDetailOpen(false);
    setUnavailable(false);
    setNotice("");
  }, []);

  const changeSection = useCallback((next: FollowUpSection) => {
    setMobileDetailOpen(false);
    setUnavailable(false);
    setNotice("");
    setSection(next);
    if (next === "invoices") setInvoiceVisited(true);
    setPageCursors([null]);
    // status identity also owns the existing polling lifecycle, so changing to the
    // independent audit section tears down the work poll without adding a second poll.
    setStatus((current) => next === "automation" || next === "invoices" || next === "owner" ? { ...current } : { ...current, view: next });
  }, []);

  const submitAction = useCallback(async (stepItem: WorkStep, action: WorkAction) => {
    if (unavailable || actionBusy) return;
    setActionBusy(true);
    setNotice("");
    try {
      const response = await authFetch("/api/follow-ups", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(actionBody(stepItem, action)),
      });
      const payload = await response.json().catch(() => null);
      if (response.status === 409) {
        await load(status, after);
        setNotice("다른 곳에서 이미 변경되었습니다. 최신 내용으로 다시 확인해 주세요.");
        return;
      }
      if (!response.ok || !payload?.ok || !payload.item) throw new Error("mutation failed");
      await load(status, after);
      if (action.type === "complete") {
        setMobileDetailOpen(false);
        setNotice("완료 처리했습니다.");
      } else {
        setNotice("처리 요청을 접수했습니다.");
      }
    } catch {
      setNotice("처리 요청을 반영하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setActionBusy(false);
    }
  }, [actionBusy, after, load, status, unavailable]);

  const mutationDisabled = unavailable || !dataIsCurrent || loading || actionBusy;

  return (
    <div className="flex min-h-screen flex-col bg-paper">
      <header className="safe-top sticky top-0 z-40 border-b border-line/70 bg-paper/95 backdrop-blur-md">
        <ViewHeader title="후속업무">
          <a href="/follow-ups" className="text-sm font-bold text-brand-700">← 근무 후속업무</a>
          <button type="button" onClick={() => (section === "automation" || section === "owner") ? setAuditRefreshVersion((value) => value + 1) : section === "invoices" ? setInvoiceRefreshVersion(value => value + 1) : load(status, after)} aria-label="새로고침" className={`tap flex h-9 w-9 items-center justify-center rounded-full bg-white text-ink-soft ring-1 ring-line/70 ${loading ? "animate-spin" : ""}`}>
            <Refresh className="h-4 w-4" />
          </button>
        </ViewHeader>

        <div className="overflow-x-auto px-3 pb-2">
          <div className="flex min-w-max gap-1.5">
            {[...(model?.tabs || ([
              { key: "now", label: "지금 할 일", count: 0 },
              { key: "snoozed", label: "미뤄둔 일", count: 0 },
              { key: "completed", label: "완료", count: 0 },
            ] as InboxModel["tabs"])).slice(0, 1), { key: "invoices" as const, label: "계산서 요청", count: invoiceCount },
            ...(model?.tabs || ([{ key: "snoozed", label: "미뤄둔 일", count: 0 }, { key: "completed", label: "완료", count: 0 }] as InboxModel["tabs"])).filter(tab => tab.key !== "now"),
            { key: "owner" as const, label: "대표 확인", count: null }, { key: "automation" as const, label: "자동처리", count: null }].map((tab) => (
              <button type="button" key={tab.key} onClick={() => changeSection(tab.key)} className={`tap rounded-full px-3 py-2 text-[13px] font-extrabold ${section === tab.key ? "bg-ink text-white" : "bg-white text-ink-soft ring-1 ring-line/70"}`}>
                {tab.label}{tab.count === null ? null : <span className={`ml-1 tabular-nums ${tab.key === "invoices" && tab.count > 0 && section !== "invoices" ? "rounded-full bg-brand-600 px-1.5 text-white" : "opacity-70"}`}>{tab.count}</span>}
              </button>
            ))}
          </div>
        </div>

        {section !== "automation" && section !== "invoices" && section !== "owner" && <div className="overflow-x-auto border-t border-line/50 px-3 py-2">
          <div className="flex min-w-max gap-1.5">
            <CategoryButton active={status.category === null} label="전체" onClick={() => changeFilter({ ...status, category: null })} />
            {(model?.categories || (Object.entries(CATEGORY_LABELS).map(([key, label]) => ({ key, label, count: 0 })) as InboxModel["categories"])).map((category) => (
              <CategoryButton key={category.key} active={status.category === category.key} label={category.label} count={category.count} onClick={() => changeFilter({ ...status, category: category.key })} />
            ))}
          </div>
        </div>}
      </header>

      {invoiceVisited && <div className={section === "invoices" ? "" : "hidden"}><InvoiceRequestsView active={paneActive && section === "invoices"} refreshVersion={invoiceRefreshVersion} onCount={setInvoiceCount} /></div>}
      {section === "invoices" ? null : section === "owner" ? <OwnerTriageView active={paneActive} refreshVersion={auditRefreshVersion} /> : section === "automation" ? <AutomationAuditView active={paneActive && section === "automation"} refreshVersion={auditRefreshVersion} /> : <main className="flex-1 p-3 pb-24 lg:p-4">
        {(pageCursors.length > 1 || snapshot?.payload.nextCursor) && (
          <nav aria-label="확인 업무 페이지" className="mb-3 flex items-center justify-between gap-2">
            <button type="button" disabled={pageCursors.length <= 1 || loading || actionBusy} className="tap rounded-lg bg-white px-3 py-2 text-sm font-bold ring-1 ring-line disabled:opacity-40"
              onClick={() => {selectedIdRef.current=null;setMobileDetailOpen(false);setPageCursors(current=>current.slice(0,-1));}}>이전 목록</button>
            <span className="text-sm text-ink-mute">{pageCursors.length}쪽</span>
            <button type="button" disabled={!snapshot?.payload.nextCursor || !dataIsCurrent || loading || unavailable || actionBusy} className="tap rounded-lg bg-white px-3 py-2 text-sm font-bold ring-1 ring-line disabled:opacity-40"
              onClick={() => {const next=snapshot?.payload.nextCursor;if(next){selectedIdRef.current=null;setMobileDetailOpen(false);setPageCursors(current=>current.at(-1)===next?current:[...current,next]);}}}>다음 목록</button>
          </nav>
        )}
        {notice && (
          <div className={`mb-3 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold ring-1 ${unavailable ? "bg-attention-bg text-attention-fg ring-attention-ring" : "bg-checkin-bg text-checkin-fg ring-checkin-ring"}`}>
            {notice}
          </div>
        )}

        {model && model.rows.length > 0 ? (
          <div className="lg:grid lg:grid-cols-[minmax(320px,0.9fr)_minmax(420px,1.1fr)] lg:gap-4">
            <section aria-label={`${VIEW_LABELS[status.view]} 목록`} className="min-w-0 space-y-2.5">
              <div className="flex items-end justify-between px-1 pb-1">
                <div>
                  <h2 className="text-[15px] font-extrabold text-ink">{VIEW_LABELS[status.view]}</h2>
                  <p className="mt-0.5 text-[12px] text-ink-mute">고객 문의별로 처리할 일을 묶었습니다.</p>
                </div>
                <span className="text-[12px] font-bold tabular-nums text-ink-mute">{model.rows.length}건</span>
              </div>
              {model.rows.map((caseItem) => <CaseRow key={caseItem.id} caseItem={caseItem} selected={selected?.id === caseItem.id} onSelect={() => selectRow(caseItem.id)} />)}
              {(snapshot?.payload.omittedCount ?? 0) > 0 && (
                <div className="rounded-xl border border-line bg-white px-3 py-2 text-center text-[12px] font-semibold text-ink-mute">
                  남은 문의 {snapshot?.payload.omittedCount}건은 ‘다음 목록’에서 확인할 수 있습니다.
                </div>
              )}
            </section>

            <aside className="hidden min-w-0 lg:block">
              <div className="lg:sticky lg:top-[188px]">{selected ? <CaseDetail caseItem={selected} disabled={mutationDisabled} busy={actionBusy} onAction={submitAction} /> : <EmptyDetail />}</div>
            </aside>
          </div>
        ) : loading && !model ? (
          <div className="rounded-xl2 bg-white py-20 text-center text-[14px] font-bold text-ink-mute ring-1 ring-line/70">문의별 업무를 정리하고 있습니다…</div>
        ) : (
          <div className="rounded-xl2 border border-dashed border-line bg-white py-20 text-center">
            <div className="text-[15px] font-extrabold text-ink-soft">{model?.emptyLabel || "후속업무 정보를 불러오지 못했습니다"}</div>
            <div className="mt-1.5 text-[13px] text-ink-mute">{model ? "처리할 문의가 생기면 여기에 표시됩니다." : "잠시 후 새로고침해 주세요."}</div>
          </div>
        )}
      </main>}

      {section !== "automation" && section !== "invoices" && section !== "owner" && mobileDetailOpen && selected && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button type="button" aria-label="상세 배경 닫기" onClick={closeMobileDetail} className="absolute inset-0 bg-ink/35" />
          <section role="dialog" aria-modal="true" aria-label={`${selected.title} 상세`} className="absolute inset-x-0 bottom-0 max-h-[86vh] overflow-y-auto rounded-t-[24px] bg-white p-3 pb-[calc(env(safe-area-inset-bottom)+12px)] shadow-2xl ring-1 ring-line">
            <div
              className="sticky top-0 z-10 mb-2 flex touch-none items-center justify-between bg-white pb-2"
              onPointerDown={(event) => { sheetDragStartY.current = event.clientY; }}
              onPointerUp={(event) => {
                const startY = sheetDragStartY.current;
                sheetDragStartY.current = null;
                if (startY !== null && event.clientY - startY >= 72) closeMobileDetail();
              }}
              onPointerCancel={() => { sheetDragStartY.current = null; }}
            >
              <span aria-hidden="true" className="ml-auto h-1.5 w-12 rounded-full bg-line" />
              <button type="button" onClick={closeMobileDetail} aria-label="상세 닫기" className="tap ml-auto rounded-full px-3 py-1.5 text-[13px] font-extrabold text-ink-soft ring-1 ring-line">닫기</button>
            </div>
            <CaseDetail caseItem={selected} disabled={mutationDisabled} busy={actionBusy} onAction={submitAction} />
          </section>
        </div>
      )}
    </div>
  );
}

function CategoryButton({ active, label, count, onClick }: { active: boolean; label: string; count?: number; onClick: () => void }) {
  return <button type="button" onClick={onClick} className={`tap rounded-lg px-2.5 py-1.5 text-[12px] font-bold ${active ? "bg-brand-600 text-white" : "bg-white text-ink-soft ring-1 ring-line/70"}`}>{label}{count === undefined ? "" : ` ${count}`}</button>;
}

function CaseRow({ caseItem, selected, onSelect }: { caseItem: InquiryCase; selected: boolean; onSelect: () => void }) {
  return (
    <button type="button" onClick={onSelect} className={`tap w-full rounded-xl border p-3.5 text-left shadow-sm transition ${caseTone(caseItem)} ${selected ? "ring-2 ring-ink/25" : "hover:ring-2 hover:ring-line"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {caseItem.priority !== "normal" && <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${caseItem.priority === "p0" ? "bg-attention-fg text-white" : "bg-warn-bg text-warn-fg"}`}>{PRIORITY_LABELS[caseItem.priority]}</span>}
            <span className="rounded-full bg-white/85 px-2 py-0.5 text-[11px] font-bold text-ink-mute ring-1 ring-line/60">{caseItem.progressLabel}</span>
          </div>
          <h3 className="text-[17px] font-extrabold leading-snug text-ink [word-break:keep-all]">{caseItem.title}</h3>
          <div className="mt-2.5 space-y-1.5 rounded-lg bg-white/65 px-2.5 py-2">
            {caseItem.previewLines.map((line) => (
              <p key={line.label} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-1.5 text-[12.5px] leading-relaxed">
                <span className="font-extrabold text-ink-mute">{line.label}</span>
                <span className="line-clamp-2 text-ink-soft">{line.text}</span>
              </p>
            ))}
          </div>
        </div>
        <span className="shrink-0 text-[12px] font-bold text-ink-mute">{CASE_STATE_LABELS[caseItem.state]}</span>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {caseItem.categories.map((category) => <span key={category} className="rounded-full bg-white/85 px-2 py-0.5 text-[11px] font-bold text-ink-mute ring-1 ring-line/60">{CATEGORY_LABELS[category]}</span>)}
      </div>
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/50 pt-2.5 text-[11.5px] font-semibold text-ink-mute">
        <span>{caseItem.receivedLabel}</span>
        <span className="font-extrabold text-brand-600">{caseItem.ageLabel}</span>
      </div>
    </button>
  );
}

function CaseDetail({ caseItem, disabled, busy, onAction }: { caseItem: InquiryCase; disabled: boolean; busy: boolean; onAction: (stepItem: WorkStep, action: WorkAction) => Promise<void> }) {
  return (
    <article className="rounded-xl2 bg-white p-4 shadow-card ring-1 ring-line/70">
      <div className="flex flex-wrap items-center gap-1.5">
        {caseItem.priority !== "normal" && <span className={`rounded-full px-2.5 py-1 text-[11.5px] font-extrabold ${caseItem.priority === "p0" ? "bg-attention-fg text-white" : "bg-warn-bg text-warn-fg"}`}>{PRIORITY_LABELS[caseItem.priority]}</span>}
        {caseItem.categories.map((category) => <span key={category} className="rounded-full bg-brand-50 px-2.5 py-1 text-[11.5px] font-extrabold text-brand-600">{CATEGORY_LABELS[category]}</span>)}
      </div>
      <h2 className="mt-3 text-[22px] font-extrabold leading-snug text-ink [word-break:keep-all]">{caseItem.title}</h2>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] font-semibold text-ink-mute">
        <span>{CASE_STATE_LABELS[caseItem.state]}</span>
        <span>{caseItem.receivedLabel}</span>
        <span className="font-extrabold text-brand-600">{caseItem.ageLabel}</span>
      </div>

      <DetailSection title="고객 요청">
        <p className="text-[14px] leading-relaxed text-ink-soft">{caseItem.requestSummary}</p>
      </DetailSection>

      <DetailSection title="현재 문제">
        <p className="text-[14px] leading-relaxed text-ink-soft">{caseItem.problemSummary}</p>
      </DetailSection>

      <DetailSection title="처리할 일">
        <p className="text-[14px] font-semibold leading-relaxed text-ink">{caseItem.nextActionSummary}</p>
      </DetailSection>

      <section className="mt-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[13px] font-extrabold text-ink">세부 업무</h3>
          <span className="text-[12px] font-bold text-ink-mute">{caseItem.progressLabel}</span>
        </div>
        <ol className="space-y-2.5">
          {caseItem.steps.map((stepItem, index) => (
            <StepCard key={stepItem.id} stepItem={stepItem} index={index} disabled={disabled} onAction={onAction} />
          ))}
        </ol>
      </section>

      <DetailSection title="접수 정보">
        <div className="flex items-center justify-between gap-3 text-[13px] font-semibold text-ink-soft">
          <span>{caseItem.receivedLabel}</span>
          <span>{caseItem.ageLabel}</span>
        </div>
      </DetailSection>
      {busy && <p className="mt-3 text-center text-[12px] font-semibold text-ink-mute">처리 요청 중…</p>}
      {disabled && !busy && caseItem.state !== "completed" && <p className="mt-3 text-center text-[12px] font-semibold text-attention-fg">최신 목록을 확인한 뒤 처리할 수 있습니다.</p>}
    </article>
  );
}

function StepCard({ stepItem, index, disabled, onAction }: { stepItem: WorkStep; index: number; disabled: boolean; onAction: (stepItem: WorkStep, action: WorkAction) => Promise<void> }) {
  const completed = stepItem.state === "resolved" || stepItem.state === "dismissed";
  return (
    <li className={`rounded-xl border p-3 ${completed ? "border-checkin-ring bg-checkin-bg/45" : "border-line bg-paper/60"}`}>
      <div className="flex items-start gap-2.5">
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-black ${completed ? "bg-checkin-fg text-white" : "bg-white text-ink-soft ring-1 ring-line"}`}>{completed ? "✓" : index + 1}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h4 className={`text-[14px] font-extrabold leading-snug [word-break:keep-all] ${completed ? "text-ink-mute line-through" : "text-ink"}`}>{stepItem.taskLabel}</h4>
            <span className="shrink-0 text-[11px] font-bold text-ink-mute">{STEP_STATE_LABELS[stepItem.state]}</span>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-[11px] font-semibold text-ink-mute">
            <span>{CATEGORY_LABELS[stepItem.category]}</span>
            <span>{stepItem.workTypeLabel}</span>
            {stepItem.dueAt && <span>기한 {formatDateTime(stepItem.dueAt)}</span>}
          </div>
        </div>
      </div>
      {!completed && (
        <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-line/60 pt-2.5">
          {stepItem.state !== "in_progress" && <ActionButton primary disabled={disabled} onClick={() => onAction(stepItem, { type: "progress" })}>진행 시작</ActionButton>}
          <ActionButton disabled={disabled} onClick={() => onAction(stepItem, { type: "snooze", snoozedUntil: oneHourLater() })}>1시간 미루기</ActionButton>
          {stepItem.priority === "p0" && <ActionButton disabled={disabled} onClick={() => onAction(stepItem, { type: "ack_p0" })}>긴급 확인</ActionButton>}
          <ActionButton primary disabled={disabled} onClick={() => onAction(stepItem, { type: "complete" })}>완료</ActionButton>
          <ActionButton disabled={disabled} onClick={() => onAction(stepItem, { type: "dismiss" })}>업무 아님</ActionButton>
        </div>
      )}
    </li>
  );
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="mt-4 rounded-xl bg-paper/70 p-3.5 ring-1 ring-line/60"><h3 className="mb-1.5 text-[11px] font-extrabold tracking-wide text-ink-mute">{title}</h3>{children}</section>;
}

function ActionButton({ children, disabled, onClick, primary = false }: { children: ReactNode; disabled: boolean; onClick: () => void; primary?: boolean }) {
  return <button type="button" disabled={disabled} onClick={onClick} className={`tap min-h-[42px] rounded-lg px-2.5 text-[12px] font-extrabold disabled:cursor-not-allowed disabled:opacity-40 ${primary ? "bg-brand-600 text-white" : "bg-white text-ink-soft ring-1 ring-line"}`}>{children}</button>;
}

function EmptyDetail() {
  return <div className="rounded-xl2 border border-dashed border-line bg-white py-16 text-center text-[13px] font-bold text-ink-mute">왼쪽에서 문의를 선택해 주세요.</div>;
}
