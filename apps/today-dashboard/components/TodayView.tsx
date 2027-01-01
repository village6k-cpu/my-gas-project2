"use client";
import { FieldQuality } from "./FieldQuality";
import { DeskBanner } from "./ServiceDesk";

import { useEffect, useMemo, useState } from "react";
import type { TabKey, Trade } from "@/lib/domain/types";
import { loadDay, repairSearchResults, useDashboard } from "@/lib/data/store";
import {
  addDays,
  attentionBreakdown,
  ATTENTION_FACETS,
  ATTENTION_FACET_LABEL,
  type AttentionFacet,
  buildAttentionInbox,
  cardDone,
  formatDateLabel,
  searchTradeEvents,
  shortDate,
  tabCounts,
  type TradeSearchEvent,
  timeBand,
  timeSortKey,
  tradesForTab,
  ymd,
} from "@/lib/domain/status";
import { ScheduleCard } from "@/components/ScheduleCard";
import { MissedPickup } from "@/components/PickupIdentity";
import { ViewHeader } from "@/components/ViewHeader";
import { HandoverBoard } from "@/components/HandoverBoard";
import { ClosingView } from "@/components/ClosingView";
import { Toast } from "@/components/Toast";
import { Calendar, Check, ChevronLeft, ChevronRight, Moon, Refresh, Search } from "@/components/icons";

const TABS: { key: TabKey; label: string }[] = [
  { key: "checkout", label: "반출" },
  { key: "checkin", label: "반납" },
  { key: "all", label: "전체" },
  { key: "attention", label: "확인필요" },
];

export function TodayView() {
  const [date, setDate] = useState("");
  const [tab, setTab] = useState<TabKey>("checkout");
  const [q, setQ] = useState("");
  const [returnTask, setReturnTask] = useState<{ id: string; internal: boolean } | null>(null);
  const [lookupDone, setLookupDone] = useState(false);
  const [attentionQuery, setAttentionQuery] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [attentionFacet, setAttentionFacet] = useState<AttentionFacet | null>(null);
  const [showAttentionArchive, setShowAttentionArchive] = useState(false);
  // 마감 조종석 — 오늘 정리 + 내일 준비 + 보고 복사
  const [closingOpen, setClosingOpen] = useState(false);
  const data = useDashboard();
  // 완료되면 카드는 완료 목록으로 이동하므로 직전 작업의 다음 동작은 상단에서 유지한다.
  const [recent, setRecent] = useState<{ tradeId: string; phase: "checkout" | "checkin" } | null>(null);
  useEffect(() => { setRecent(null); }, [date, tab, q]);
  const finished = recent && data.trades.find(t => t.tradeId === recent.tradeId &&
    t.contractStatus !== "취소" && recent.phase === "checkout" && t.setupDone && !t.returnDone);

  // 마운트 시 오늘 날짜 로드 (하이드레이션 안전) + ?tid 로 진입 시 해당 거래 검색
  useEffect(() => {
    const today = ymd(new Date());
    setDate(today);
    loadDay(today);
    const params = new URLSearchParams(window.location.search);
    const id = params.get("returnTask");
    if (id !== null) {
      const valid = /^\d{6}-\d{3,5}$/.test(id);
      setReturnTask({ id: valid ? id : "", internal: window.location.hash === "#internal" });
      if (valid) setQ(id);
      else setLookupDone(true);
    } else if (params.get("tid")) setQ(params.get("tid")!);
  }, []);

  const go = (d: string) => {
    setDate(d);
    loadDay(d);
    setQ("");
    setAttentionQuery("");
  };

  const counts = useMemo(
    () => (data.trades.length ? tabCounts(data.trades, date) : { checkout: 0, checkin: 0, all: 0, attention: 0 }),
    [data.trades, date],
  );

  // 확인필요 숫자를 '주된 이유'별로 분해 — 왜 이 숫자인지 한눈에. 합계 = counts.attention.
  const attnBreakdown = useMemo(
    () => (tab === "attention" && data.trades.length ? attentionBreakdown(data.trades, date) : null),
    [data.trades, date, tab],
  );

  const attentionInbox = useMemo(
    // 상단 배지는 어느 탭에서도 현재 건수를 표시한다. 숨겨진 사유별 상세 집계만 생략한다.
    () => buildAttentionInbox(data.trades, date || ymd(new Date()), attentionFacet, 7, attentionQuery, tab === "attention"),
    [data.trades, date, tab, attentionFacet, attentionQuery],
  );

  const searching = q.trim().length > 0;
  const attentionSearching = attentionQuery.trim().length > 0;
  const searchEvents = useMemo<TradeSearchEvent[]>(() => (searching ? searchTradeEvents(data.trades, q) : []), [q, data.trades, searching]);

  useEffect(() => {
    if (!searching || returnTask) return;
    const timer = setTimeout(() => repairSearchResults(q), 350);
    return () => clearTimeout(timer);
  }, [q, searching, returnTask]);

  useEffect(() => {
    if (!returnTask?.id || data.remoteStatus !== "ready") return;
    let active = true;
    const finish = () => { if (active) setLookupDone(true); };
    const timer = setTimeout(() => repairSearchResults(returnTask.id).then(finish, finish), 0);
    return () => { active = false; clearTimeout(timer); };
  }, [returnTask, data.remoteStatus]);

  useEffect(() => {
    if (attentionSearching) setShowAttentionArchive(true);
  }, [attentionSearching]);

  const list = useMemo(
    () => tab === "attention" ? attentionInbox.current : tradesForTab(data.trades, date, tab),
    [data.trades, date, tab, attentionInbox.current],
  );

  // 처리 완료 카드는 아래로 분리 (검색 모드에선 분리 안 함)
  const activeList = useMemo(() => (searching ? list : list.filter((t) => !cardDone(t, date, tab))), [searching, list, date, tab]);
  const doneList = useMemo(
    () =>
      searching
        ? []
        : list.filter((t) => cardDone(t, date, tab)).sort((a, b) => timeSortKey(tab === "checkin" ? a.returnAt : a.checkoutAt) - timeSortKey(tab === "checkin" ? b.returnAt : b.checkoutAt)),
    [searching, list, date, tab],
  );

  // 시간대 그룹핑 (진행 중인 것만)
  const groups = useMemo(() => {
    const byBand: Record<string, Trade[]> = {};
    const keyTime = (t: Trade) => (tab === "checkin" ? t.returnAt : t.checkoutAt);
    for (const t of [...activeList].sort((a, b) => timeSortKey(keyTime(a)) - timeSortKey(keyTime(b)))) {
      const band = timeBand(keyTime(t));
      (byBand[band] ||= []).push(t);
    }
    return Object.entries(byBand);
  }, [activeList, tab]);

  const searchGroups = useMemo(() => {
    const byGroup: Record<string, TradeSearchEvent[]> = {};
    for (const event of searchEvents) {
      (byGroup[event.groupLabel] ||= []).push(event);
    }
    return Object.entries(byGroup);
  }, [searchEvents]);

  if (!date) {
    return <div className="flex h-screen items-center justify-center text-ink-faint">불러오는 중…</div>;
  }
  if (data.remoteStatus === "loading") {
    return <div className="flex h-screen items-center justify-center text-ink-faint">일정 불러오는 중…</div>;
  }
  if (data.remoteStatus === "error") {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 px-6 text-center text-ink-mute">
        <div className="font-bold text-ink">일정을 불러오지 못했습니다</div>
        <div className="text-[13px]">네트워크를 확인한 뒤 다시 시도해주세요.</div>
        <button
          type="button"
          onClick={() => loadDay(date)}
          className="tap rounded-xl bg-brand-600 px-4 py-2 text-[13px] font-bold text-white"
        >
          다시 시도
        </button>
      </div>
    );
  }

  // A search also matches partial IDs and memos. Only open the exact check-in event.
  const checkin = searchEvents.find(e => e.phase === "checkin" && e.trade.tradeId === q.trim());
  if (returnTask) {
    return (
      <div className="safe-top min-h-screen bg-paper pb-32">
        <ViewHeader title="반납 확인"><a className="tap p-2 text-sm font-bold text-brand-700" href="/">오늘 일정</a></ViewHeader>
        <div className="mx-auto max-w-xl px-3 pt-3">
          {checkin && checkin.trade.tradeId === returnTask.id ? (
            <ScheduleCard key={checkin.key} trade={checkin.trade} date={checkin.date} tab="checkin"
              returnTask internalOnly={returnTask.internal} defaultOpen />
          ) : (
            <p role="status" className="py-8 text-center text-sm text-ink-mute">
              {lookupDone ? "이 반납 건을 찾을 수 없습니다. 계약번호와 취소 여부를 확인해 주세요." : "반납 기록을 불러오는 중…"}
            </p>
          )}
        </div>
        <Toast />
      </div>
    );
  }

  const isToday = date === ymd(new Date());

  let cardIndex = -1;

  return (
    <div className="flex min-h-screen flex-col bg-paper lg:min-h-full">
      {/* 상단 고정 헤더 */}
      <header className="safe-top sticky top-0 z-30 bg-paper/90 backdrop-blur-md ring-1 ring-line/70">
        <ViewHeader title="오늘 일정">
          <button
            onClick={() => setClosingOpen(true)}
            className="tap flex h-9 items-center gap-1 rounded-full bg-ink px-3 text-[12.5px] font-bold text-white"
            title="마감 — 오늘 정리 + 내일 준비"
          >
            <Moon className="h-3.5 w-3.5" /> 마감
          </button>
          <button onClick={() => go(date)} className="tap flex h-9 w-9 items-center justify-center rounded-full bg-white ring-1 ring-line/60 text-ink-soft" title="새로고침">
            <Refresh className="h-4 w-4" />
          </button>
        </ViewHeader>

        {recent && finished ? <div className="mx-4 max-h-[44dvh] overflow-y-auto rounded-xl bg-white ring-1 ring-line">
          <FieldQuality key={recent.tradeId+recent.phase} tradeId={recent.tradeId} recent={finished.customerName}
            initialSection="prep" onDismiss={() => setRecent(null)} />
        </div> : <DeskBanner />}

        {/* 날짜 내비 */}
        <div className="flex items-center gap-2 px-4 pt-2">
          <button onClick={() => go(addDays(date, -1))} className="tap flex h-9 w-9 items-center justify-center rounded-lg bg-white ring-1 ring-line/60 text-ink-soft">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="flex-1 text-center">
            <div className="text-[15px] font-extrabold text-ink">{isToday ? "오늘" : formatDateLabel(date).split("(")[0].trim()}</div>
            <div className="text-[11.5px] text-ink-mute">{formatDateLabel(date)}</div>
          </div>
          <button onClick={() => go(addDays(date, 1))} className="tap flex h-9 w-9 items-center justify-center rounded-lg bg-white ring-1 ring-line/60 text-ink-soft">
            <ChevronRight className="h-5 w-5" />
          </button>
          <label className="tap relative flex h-9 w-9 items-center justify-center rounded-lg bg-white ring-1 ring-line/60 text-ink-soft">
            <Calendar className="h-4 w-4" />
            <input type="date" value={date} onChange={(e) => e.target.value && go(e.target.value)} className="absolute inset-0 opacity-0" />
          </label>
          {!isToday && (
            <button onClick={() => go(ymd(new Date()))} className="tap rounded-lg bg-brand-600 px-2.5 text-[12px] font-bold text-white">
              오늘
            </button>
          )}
        </div>

        {/* 전체 검색 — 확인필요 탭은 아래의 전용 검색을 사용한다. */}
        {tab !== "attention" && (
          <div className="px-4 pb-2.5 pt-2">
            <div className="flex items-center gap-2 rounded-xl bg-white ring-1 ring-line/60 px-3 py-2">
              <Search className="h-4 w-4 text-ink-faint" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="이름·연락처·장비·거래ID 전체 검색"
                className="flex-1 bg-transparent text-[13.5px] text-ink outline-none placeholder:text-ink-faint"
              />
              {q && (
                <button type="button" onClick={() => setQ("")} className="text-ink-faint" aria-label="전체 검색어 지우기">✕</button>
              )}
            </div>
          </div>
        )}

        {/* 오늘일정 내부 필터 (반출/반납/전체/확인필요) — 세그먼트 */}
        <div className="flex items-stretch gap-1 px-3 pb-2">
          {TABS.map((t) => {
            const active = !searching && tab === t.key;
            const isAttn = t.key === "attention";
            // 이전 누적이 다시 심리적 병목이 되지 않도록 탭 배지는 지금 처리할 건만 센다.
            const count = isAttn ? attentionInbox.currentTotal : counts[t.key];
            return (
              <button
                key={t.key}
                onClick={() => {
                  setQ("");
                  setTab(t.key);
                }}
                className={`tap relative flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 ${
                  active ? "bg-brand-50 text-brand-700 ring-1 ring-brand-100" : "text-ink-mute"
                }`}
              >
                <span className="text-[12.5px] font-bold">{t.label}</span>
                <span
                  className={`min-w-[18px] rounded-full px-1 text-center text-[10.5px] font-bold tabular-nums ${
                    isAttn && count > 0 ? "bg-attention-fg text-white" : active ? "bg-brand-600 text-white" : "bg-line/40 text-ink-mute"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {/* 본문 */}
      <main className="flex-1 space-y-3 px-4 pb-24 pt-3">
        {!searching && tab === "checkout" && doneList.map(t =>
          <MissedPickup key={t.tradeId} trade={t} show={setQ} />)}
        {/* 확인필요 새 출발: 최근 7일+향후만 전면에 두고, 사유 숫자는 실제 필터 버튼으로 쓴다. */}
        {!searching && tab === "attention" && counts.attention > 0 && attnBreakdown && (
          <div className="rounded-xl2 bg-white p-3 shadow-card ring-1 ring-line/70">
            <div className="flex items-baseline justify-between">
              <span className="text-[13px] font-extrabold text-ink">지금 확인할 건 {attentionInbox.currentTotal}건</span>
              <span className="text-[11px] text-ink-faint">최근 7일 + 향후</span>
            </div>
            <div className="mt-2 flex items-center gap-2 rounded-xl bg-paper/70 px-3 py-2 ring-1 ring-line/70">
              <Search className="h-4 w-4 shrink-0 text-ink-faint" />
              <input
                value={attentionQuery}
                onChange={(event) => setAttentionQuery(event.target.value)}
                aria-label="확인필요 검색"
                placeholder="확인필요 검색: 이름·연락처·거래ID·장비"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-faint"
              />
              {attentionQuery && (
                <button
                  type="button"
                  onClick={() => setAttentionQuery("")}
                  className="tap text-ink-faint"
                  aria-label="확인필요 검색어 지우기"
                >
                  ✕
                </button>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={attentionFacet === null}
                onClick={() => setAttentionFacet(null)}
                className={`tap inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-bold ring-1 ${
                  attentionFacet === null ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-soft ring-line"
                }`}
              >
                전체 <span className="tabular-nums">{counts.attention}</span>
              </button>
              {ATTENTION_FACETS
                .filter((k) => attentionInbox.facetCounts[k] > 0)
                .sort((a, b) => attentionInbox.facetCounts[b] - attentionInbox.facetCounts[a])
                .map((k) => (
                  <button
                    type="button"
                    key={k}
                    aria-pressed={attentionFacet === k}
                    onClick={() => setAttentionFacet((current) => current === k ? null : k)}
                    className={`tap inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-bold ring-1 ${
                      attentionFacet === k ? "bg-attention-fg text-white ring-attention-fg" : "bg-attention-bg text-attention-fg ring-attention-ring"
                    }`}
                  >
                    {ATTENTION_FACET_LABEL[k]} <span className="tabular-nums">{attentionInbox.facetCounts[k]}</span>
                  </button>
                ))}
            </div>
            {attentionFacet && (
              <div className="mt-2 text-[11.5px] font-semibold text-ink-mute">
                {ATTENTION_FACET_LABEL[attentionFacet]}만 표시 중 · 같은 건이 여러 사유에 함께 포함될 수 있어요.
              </div>
            )}
            {attentionSearching && (
              <div className="mt-2 text-[11.5px] font-semibold text-ink-mute">
                “{attentionQuery.trim()}” 검색 결과 {attentionInbox.current.length + attentionInbox.archived.length}건
                <span className="font-normal text-ink-faint"> · 지금 {attentionInbox.current.length} · 이전 {attentionInbox.archived.length}</span>
              </div>
            )}
            {attnBreakdown.overdue > 0 && (
              <div className="mt-2 text-[11.5px] leading-snug text-ink-mute">
                <b className="text-ink-soft">미마감 {attnBreakdown.overdue}건</b>은 반납일이 지났는데 앱에서 <b>반납완료</b>로 안 찍힌 건이에요. 실제로 반납된 거면 카드에서 반납완료 처리하면 이 숫자가 줄어듭니다.
              </div>
            )}
          </div>
        )}

        {!searching && <HandoverBoard notes={data.notes} />}

        {searching && (
          <div className="text-[12.5px] font-semibold text-ink-mute">
            검색 결과 {searchEvents.length}건 — “{q.trim()}”
            {checkin && <a href={"/?returnTask=" + encodeURIComponent(checkin.trade.tradeId)}
              className="tap mt-2 block rounded-xl bg-checkin-bg px-4 py-3 text-center text-sm font-bold text-checkin-fg">
              {checkin.trade.customerName} · 반납 카드 바로 열기
            </a>}
          </div>
        )}

        {(searching ? searchGroups.length === 0 : tab !== "attention" && groups.length === 0 && doneList.length === 0) && (
          <div className="rounded-xl2 bg-white py-16 text-center text-[14px] text-ink-faint shadow-card ring-1 ring-line/70">
            {searching ? "검색 결과가 없습니다" : "해당 항목이 없습니다"}
          </div>
        )}

        {!searching && tab === "attention" && attentionInbox.current.length === 0 && (
          <div className="rounded-xl2 bg-white py-12 text-center shadow-card ring-1 ring-line/70">
            <div className="text-[14px] font-bold text-ink-soft">
              {attentionSearching
                ? `“${attentionQuery.trim()}” 검색 결과가 지금 확인할 건에는 없습니다`
                : attentionFacet
                  ? `${ATTENTION_FACET_LABEL[attentionFacet]}에 해당하는 지금 할 일이 없습니다`
                  : "최근 7일과 향후 확인할 일이 없습니다"}
            </div>
            {attentionSearching && attentionInbox.archived.length > 0
              ? <div className="mt-1 text-[12px] text-ink-faint">이전 누적 {attentionInbox.archived.length}건을 아래에 표시했어요.</div>
              : attentionInbox.archivedTotal > 0 && <div className="mt-1 text-[12px] text-ink-faint">지난 건은 아래 이전 누적에서 볼 수 있어요.</div>}
          </div>
        )}

        {/* 진행 중 (전부 완료되면 축하 메시지) */}
        {!searching && groups.length === 0 && doneList.length > 0 && (
          <div className="rounded-xl2 bg-checkin-bg/50 py-10 text-center shadow-card ring-1 ring-checkin-ring">
            <div className="text-[15px] font-extrabold text-checkin-fg">오늘 {tab === "checkin" ? "반납" : tab === "checkout" ? "반출" : ""} 다 처리했어요 🎉</div>
            <div className="mt-1 text-[12.5px] text-ink-mute">완료 {doneList.length}건</div>
          </div>
        )}

        {/* ScheduleCard는 React.memo — 내려주는 props는 원시값(date/tab/defaultOpen)과
            안정 참조(trade, setRecent)만 유지할 것. 렌더마다 새로 만든 객체/콜백을 내려주면 memo가 무력화된다. */}
        {searching
          ? searchGroups.map(([group, events]) => (
              <div key={group} className="space-y-2.5">
                <div className="flex items-center gap-2 pl-1 pt-1">
                  <span className="text-[12px] font-bold text-ink-mute">{group}</span>
                  <span className="text-[11px] text-ink-faint">{events.length}건</span>
                  <span className="h-px flex-1 bg-line/60" />
                </div>
                {events.map((event) => {
                  cardIndex += 1;
                  return (
                    <ScheduleCard onFinished={setRecent}
                      key={event.key}
                      trade={event.trade}
                      date={event.date}
                      tab={event.phase}
                      defaultOpen={cardIndex === 0}
                    />
                  );
                })}
              </div>
            ))
          : tab === "attention"
            ? attentionInbox.current.map((t, index) => (
              <div key={t.tradeId} className="space-y-1.5">
                <div className="pl-1 text-[11.5px] font-bold text-ink-faint">반납 {shortDate(t.returnAt)}</div>
                <ScheduleCard onFinished={setRecent}
                  trade={t}
                  date={date}
                  tab="attention"
                  defaultOpen={index === 0}
                />
              </div>
            ))
            : groups.map(([band, items]) => (
              <div key={band} className="space-y-2.5">
                <div className="flex items-center gap-2 pl-1 pt-1">
                  <span className="text-[12px] font-bold text-ink-mute">{band}</span>
                  <span className="text-[11px] text-ink-faint">{items.length}건</span>
                  <span className="h-px flex-1 bg-line/60" />
                </div>
                {items.map(t => (
                  <ScheduleCard key={t.tradeId} onFinished={setRecent} trade={t} date={date} tab={tab} />
                ))}
              </div>
            ))}

        {!searching && tab === "attention" && attentionInbox.archivedTotal > 0 && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowAttentionArchive((shown) => !shown)}
              className="tap flex w-full items-center gap-2 rounded-xl bg-line/25 px-3 py-2.5 ring-1 ring-line/70"
            >
              <span className="text-[13px] font-bold text-ink-soft">
                이전 누적 {attentionFacet || attentionSearching ? attentionInbox.archived.length : attentionInbox.archivedTotal}건
              </span>
              {(attentionFacet || attentionSearching) && <span className="text-[11px] text-ink-faint">전체 {attentionInbox.archivedTotal}건</span>}
              <ChevronRight className={`ml-auto h-4 w-4 text-ink-mute transition-transform ${showAttentionArchive ? "-rotate-90" : "rotate-90"}`} />
            </button>
            {showAttentionArchive && (
              <div className="mt-2.5 space-y-2.5">
                {attentionInbox.archived.length > 0 ? attentionInbox.archived.map((t) => (
                  <div key={`${t.tradeId}-archive`} className="space-y-1.5">
                    <div className="pl-1 text-[11.5px] font-bold text-ink-faint">반납 {shortDate(t.returnAt)}</div>
                    <ScheduleCard onFinished={setRecent} trade={t} date={date} tab="attention" />
                  </div>
                )) : (
                  <div className="rounded-xl bg-white py-8 text-center text-[13px] text-ink-faint ring-1 ring-line/70">
                    {attentionSearching
                      ? `“${attentionQuery.trim()}” 검색 결과가 이전 누적에 없습니다`
                      : `${ATTENTION_FACET_LABEL[attentionFacet!]}에 해당하는 이전 누적이 없습니다`}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 완료 — 아래로 치움 (펼쳐서 되돌리기) */}
        {doneList.length > 0 && (
          <div className="pt-1">
            <button
              onClick={() => setShowDone((s) => !s)}
              className="tap flex w-full items-center gap-2 rounded-xl bg-checkin-bg/60 px-3 py-2.5 ring-1 ring-checkin-ring"
            >
              <Check className="h-4 w-4 text-checkin-fg" />
              <span className="text-[13px] font-bold text-checkin-fg">완료 {doneList.length}건</span>
              <ChevronRight className={`ml-auto h-4 w-4 text-checkin-fg transition-transform ${showDone ? "-rotate-90" : "rotate-90"}`} />
            </button>
            {showDone && (
              <div className="mt-2.5 space-y-2.5">
                {doneList.map((t) => (
                  <ScheduleCard onFinished={setRecent}
                    key={t.tradeId + "-done"}
                    trade={t}
                    date={date}
                    tab={tab}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      <Toast />
      {closingOpen && <ClosingView onClose={() => setClosingOpen(false)} />}
    </div>
  );
}
