"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { koreaDay } from "@/lib/domain/growth";
import { GrowthPanel, type BoardPage } from "./GrowthPanel";
import { ReferralPanel } from "./ReferralPanel";
import { authFetch } from "@/lib/data/authFetch";
import { ViewHeader } from "@/components/ViewHeader";
import { Refresh } from "@/components/icons";
import { InventoryRiskPanel, type InventoryRiskViewData } from "@/components/InventoryRiskPanel";

// 예약·재고는 60초, 청구·수납과 장비 수요는 10분 간격으로 조회한다.
// 디자인은 통합앱 토큰으로. 고객명 클릭 → 오늘일정(?tid=)로 이동.

type Eq = { name: string; qty: number };
type Row = { tid?: string; customer?: string; time?: string; items?: Eq[] };
type Imm = Row & { date?: string; daysAway?: number };
type Unconf = {
  reqID?: string;
  customer?: string;
  company?: string;
  checkoutDate?: string;
  checkoutTime?: string;
};
type Maint = { name?: string; status?: string; note?: string };
type Ops = InventoryRiskViewData & {
  success?: boolean;
  date?: string;
  generatedAt?: string;
  week?: { start?: string; end?: string };
  summary?: {
    todayCheckout?: number;
    todayCheckin?: number;
    unconfirmed?: number;
    imminent?: number;
    maintenance?: number;
    weeklyReservations?: number;
  };
  health?: {
    utilization?: { inUse?: number; total?: number; percent?: number };
    checkoutPace?: { thisWeek?: number; avg4Week?: number; percent?: number | null };
  };
  todayCheckout?: Row[];
  todayCheckin?: Row[];
  unconfirmed?: Unconf[];
  imminent?: Imm[];
  maintenance?: Maint[];
};

const WD = ["일", "월", "화", "수", "목", "금", "토"];
function fmtClock(s?: string): string {
  if (!s) return "";
  const d = new Date(String(s).replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
}
function md(ymd?: string): string {
  if (!ymd) return "";
  const [, m, d] = ymd.split("-");
  return m && d ? `${Number(m)}/${Number(d)}` : ymd;
}
function mdDow(ymd?: string): string {
  if (!ymd) return "";
  const dt = new Date(ymd + "T00:00:00");
  if (Number.isNaN(dt.getTime())) return ymd;
  return `${dt.getMonth() + 1}월 ${dt.getDate()}일 (${WD[dt.getDay()]})`;
}

const OPS_CACHE_KEY = "village-operations-cache-v2";
function readOpsCache(): Ops | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(OPS_CACHE_KEY);
    const data = raw ? (JSON.parse(raw) as Ops) : null;
    return data?.date === koreaDay() ? data : null;
  } catch {
    return null;
  }
}
function writeOpsCache(data: Ops) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(OPS_CACHE_KEY, JSON.stringify(data));
  } catch {
    // 저장소가 막혀도 화면은 계속 동작
  }
}

// active: AppShell keep-mounted pane에서 현재 보이는 pane인지 — 숨김 상태에선 폴링을 멈춘다.
export function OperationsView({ active = true }: { active?: boolean }) {
  // 마지막 성공 응답을 즉시 렌더(stale-while-revalidate) — 예전엔 진입/새로고침마다
  // 빈 '불러오는 중…' 화면으로 GAS 콜드스타트(2.6s)를 통째로 기다렸다.
  const [data, setData] = useState<Ops | null>(() => readOpsCache());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const loadingRef = useRef(false);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const res = await authFetch("/api/operations");
      const json = await res.json();
      if (res.status === 401) {
        setData(null);
        try {
          window.sessionStorage.removeItem(OPS_CACHE_KEY);
        } catch {}
      }
      if (!res.ok || !json.success) throw new Error("운영판 불러오기 실패");
      setError("");
      setData(json);
      writeOpsCache(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // 숨김 pane(keep-mounted)에서는 폴링을 걸지 않는다 — active로 돌아오는 순간 즉시 1회 로드.
    if (!active) return;
    load();
    // 백그라운드 탭에서는 폴링하지 않는다(배터리·불필요 GAS 왕복 방지). 포커스 복귀 시 즉시 1회.
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      load();
    };
    const t = setInterval(tick, 60000);
    const onVisible = () => {
      if (typeof document !== "undefined" && !document.hidden) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, active]);

  const [page, setPage] = useState<BoardPage>("sales");
  const [refresh, setRefresh] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  function navigate(next: BoardPage) {
    setPage(next);
    top.current?.scrollIntoView({ block: "start" });
  }
  const s = data?.summary || {};
  const util = data?.health?.utilization;
  const pace = data?.health?.checkoutPace;
  const alerts = data?.inventoryAlerts;
  const conflicts = alerts?.filter((a) => a.severity === "conflict").length;
  const fieldLine = error
    ? "예약·재고 갱신 실패 · 다시 확인"
    : !data
      ? "미확정 예약과 재고를 조회하고 있습니다."
      : data.date !== koreaDay()
        ? "날짜가 바뀌어 새 조회가 필요합니다."
        : [
            s.unconfirmed == null ? "미확정 예약 확인 필요" : "미확정 예약 " + s.unconfirmed + "건",
            !alerts || conflicts == null || !data.inventoryCoverage?.complete
              ? "재고 점검 필요"
              : "재고 부족 " + conflicts + "건 · 기타 경고 " + (alerts.length - conflicts) + "건",
            fmtClock(data.generatedAt),
          ]
            .filter(Boolean)
            .join(" · ");

  return (
    <div ref={top} className="flex min-h-screen flex-col bg-paper text-ink">
      <header className="safe-top sticky top-0 z-40 border-b border-line bg-paper">
        <ViewHeader title="운영판">
          <span className="hidden text-sm font-extrabold lg:inline">운영판</span>
          <button
            aria-label="운영판 새로고침"
            disabled={loading && page === "field"}
            onClick={() => {
              void load();
              setRefresh((n) => n + 1);
            }}
            className="tap flex h-9 w-9 items-center justify-center rounded-full bg-white ring-1 ring-line text-ink-soft"
          >
            <Refresh className={loading ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
          </button>
        </ViewHeader>
        <nav aria-label="운영판 보기" className="mx-auto flex max-w-5xl gap-6 px-4">
          {(
            [
              ["sales", "매출 현황"],
              ["demand", "장비 수요"],
              ["field", "예약·재고"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => navigate(key)}
              aria-pressed={page === key}
              className={
                "-mb-px border-b-2 pb-2.5 pt-1 text-sm font-bold " +
                (page === key ? "border-brand-500 text-ink" : "border-transparent text-ink-mute hover:text-ink")
              }
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      <div className="mx-auto w-full min-w-0 max-w-5xl space-y-3 p-3 pb-28 sm:p-4 sm:pb-28">
        <div hidden={page === "field"}>
          <GrowthPanel
            active={active && page !== "field"}
            page={page}
            navigate={navigate}
            refresh={refresh}
            fieldLine={fieldLine}
          />
        </div>
        <div hidden={page === "demand"}>
          <ReferralPanel />
        </div>
        {error && (
          <div role="alert" className="rounded-lg bg-attention-bg p-3 text-[13px] text-attention-fg">
            예약·재고를 갱신하지 못했습니다. {data && "직전 조회 결과입니다."}
            <button className="ml-2 underline" disabled={loading} onClick={load}>
              {loading ? "다시 확인 중…" : "다시 조회"}
            </button>
          </div>
        )}

        {page === "field" && !data && !error && (
          <p role="status" className="py-12 text-center text-sm text-ink-mute">
            예약·재고를 확인하고 있습니다.
          </p>
        )}
        {page === "field" && data && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-ink-mute">
              <span>
                {mdDow(data.date)} · {fmtClock(data.generatedAt)} 기준
              </span>
              <ReviewLink active={active} />
            </div>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-extrabold">미확정 예약 {s.unconfirmed ?? "—"}건</h2>
              <a href="/confirm" className="py-2 text-[13px] font-bold text-brand-700">
                확인요청 관리 →
              </a>
            </div>
            {!!data.unconfirmed?.length && (
              <div className="divide-y divide-line rounded-xl border border-line bg-white">
                {data.unconfirmed.map((r, i) => (
                  <OpsRow
                    key={r.reqID || i}
                    left={`${md(r.checkoutDate)} ${r.checkoutTime || ""}`}
                    who={r.customer}
                    sub={r.company}
                    pill={r.reqID}
                    pillTone="normal"
                  />
                ))}
              </div>
            )}
            <InventoryRiskPanel data={data} />

            {/* 현장 일정 */}
            <div className="grid grid-cols-3 gap-2.5">
              <Kpi label="오늘 반출" value={s.todayCheckout ?? 0} bar="bg-checkout-fg" />
              <Kpi label="오늘 반납" value={s.todayCheckin ?? 0} bar="bg-checkin-fg" />
              <Kpi label="임박 반출" value={s.imminent ?? 0} bar="bg-brand-500" />
            </div>

            {/* 건강 지표 2카드 */}
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              <Gauge util={util} />
              <Pace pace={pace} />
            </div>

            {/* 리스트 섹션 */}
            <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
              <Section title="오늘 반출" count={data.todayCheckout?.length || 0} empty="오늘 반출 없음">
                {(data.todayCheckout || []).map((r, i) => (
                  <OpsRow key={i} left={r.time} who={r.customer} tid={r.tid} pill={r.tid} date={data.date} />
                ))}
              </Section>
              <Section title="오늘 반납" count={data.todayCheckin?.length || 0} empty="오늘 반납 없음">
                {(data.todayCheckin || []).map((r, i) => (
                  <OpsRow key={i} left={r.time} who={r.customer} tid={r.tid} pill={r.tid} date={data.date} />
                ))}
              </Section>
              <Section title="임박 반출" count={data.imminent?.length || 0} empty="임박 반출 없음">
                {(data.imminent || []).map((r, i) => (
                  <OpsRow
                    key={i}
                    left={`${md(r.date)} ${r.time || ""}`}
                    who={r.customer}
                    tid={r.tid}
                    pill={`D-${r.daysAway}`}
                    pillTone={r.daysAway === 1 ? "urgent" : "high"}
                    date={r.date}
                  />
                ))}
              </Section>
              {(data.maintenance?.length || 0) > 0 && (
                <Section title="정비 중" count={data.maintenance!.length} empty="정비 중 장비 없음">
                  {data.maintenance!.map((m, i) => (
                    <OpsRow key={i} who={m.name} sub={m.note} pill={m.status} pillTone="high" />
                  ))}
                </Section>
              )}
            </div>

            {/* 주간 신규예약 */}
            <div className="flex items-center justify-between rounded-xl bg-white p-3.5 shadow-card ring-1 ring-line/70">
              <div>
                <div className="text-[12px] font-semibold text-ink-mute">이번주 신규 예약</div>
                <div className="text-[11.5px] text-ink-faint">
                  {md(data.week?.start)} ~ {md(data.week?.end)}
                </div>
              </div>
              <div className="text-[24px] font-extrabold tabular-nums text-ink">{s.weeklyReservations ?? 0}건</div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ReviewLink({ active }: { active: boolean }) {
  const [canReview, setCanReview] = useState(false);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    authFetch("/api/incidents?access=only", { cache: "no-store", signal: controller.signal })
      .then(async (r) => r.ok && (await r.json()).canReview === true)
      .then((ok) => {
        if (!controller.signal.aborted) setCanReview(ok);
      })
      .catch(() => {
        if (!controller.signal.aborted) setCanReview(false);
      });
    return () => controller.abort();
  }, [active]);
  return canReview ? (
    <a className="tap py-2 text-[13px] font-bold text-brand-700" href="/follow-ups?section=repeats">
      반복 문제 품목 →
    </a>
  ) : null;
}

function Kpi({ label, value, bar, alert }: { label: string; value: number; bar: string; alert?: boolean }) {
  return (
    <div className="relative overflow-hidden rounded-xl bg-white p-3.5 shadow-card ring-1 ring-line/70">
      <span className={`absolute inset-y-0 left-0 w-[3px] ${bar}`} aria-hidden />
      <div className="text-[12px] font-semibold text-ink-mute">{label}</div>
      <div
        className={`mt-1 text-[24px] font-extrabold leading-none tabular-nums ${alert ? "text-attention-fg" : "text-ink"}`}
      >
        {value}
        <span className="text-[13px] font-bold text-ink-faint">건</span>
      </div>
    </div>
  );
}

function Gauge({ util }: { util?: { inUse?: number; total?: number; percent?: number } }) {
  const pct = util?.percent ?? 0;
  const tone = pct >= 50 ? "text-checkin-fg" : pct >= 30 ? "text-warn-fg" : "text-attention-fg";
  const barColor = pct >= 50 ? "bg-checkin-fg" : pct >= 30 ? "bg-warn-fg" : "bg-attention-fg";
  return (
    <div className="rounded-xl bg-white p-3.5 shadow-card ring-1 ring-line/70">
      <div className="text-[12px] font-semibold text-ink-mute">장비 가동률</div>
      <div className={`mt-1 text-[34px] font-extrabold leading-none tabular-nums ${tone}`}>
        {pct}
        <span className="text-[16px]">%</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-line/40">
        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <div className="mt-1.5 text-[11.5px] text-ink-mute">
        대여 중 {util?.inUse ?? 0}개 / 전체 보유 {util?.total ?? 0}개
      </div>
    </div>
  );
}

function Pace({ pace }: { pace?: { thisWeek?: number; avg4Week?: number; percent?: number | null } }) {
  const pct = pace?.percent;
  const na = pct == null;
  const arrow = na ? "" : pct >= 110 ? "▲" : pct >= 80 ? "▬" : "▼";
  const tone = na
    ? "text-ink-faint"
    : pct! >= 110
      ? "text-checkin-fg"
      : pct! >= 80
        ? "text-ink-soft"
        : "text-attention-fg";
  return (
    <div className="rounded-xl bg-white p-3.5 shadow-card ring-1 ring-line/70">
      <div className="text-[12px] font-semibold text-ink-mute">이번주 출고 페이스</div>
      <div className={`mt-1 text-[34px] font-extrabold leading-none tabular-nums ${tone}`}>
        {na ? (
          "데이터 부족"
        ) : (
          <>
            {arrow} {pct}
            <span className="text-[16px]">%</span>
          </>
        )}
      </div>
      {!na && (
        <div className="relative mt-2 h-2 overflow-hidden rounded-full bg-line/40">
          <div className="absolute inset-y-0 left-1/2 w-px bg-black/20" aria-hidden />
          <div
            className="h-full rounded-full bg-ink-soft"
            style={{ width: `${Math.min(200, Math.max(0, pct!)) / 2}%` }}
          />
        </div>
      )}
      <div className="mt-1.5 text-[11.5px] text-ink-mute">
        이번주 {pace?.thisWeek ?? 0}건 / 4주 평균 {pace?.avg4Week ?? 0}건
      </div>
    </div>
  );
}

function Section({
  title,
  count,
  empty,
  children,
}: {
  title: string;
  count: number;
  empty: string;
  children: ReactNode;
}) {
  const arr = Array.isArray(children) ? children : [children];
  const has = count > 0;
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between px-1">
        <h2 className="text-[14px] font-bold text-ink-soft">{title}</h2>
        <span className="text-[12px] text-ink-mute">{count}건</span>
      </div>
      <div className="overflow-hidden rounded-xl bg-white shadow-card ring-1 ring-line/70">
        {has ? (
          <div className="divide-y divide-line/60">{arr}</div>
        ) : (
          <div className="px-3 py-5 text-center text-[12.5px] font-semibold text-ink-faint">{empty}</div>
        )}
      </div>
    </section>
  );
}

function OpsRow({
  left,
  who,
  sub,
  tid,
  pill,
  pillTone,
  date,
}: {
  left?: string;
  who?: string;
  sub?: string;
  tid?: string;
  pill?: string;
  pillTone?: "urgent" | "high" | "normal";
  date?: string;
}) {
  const tonecls =
    pillTone === "urgent"
      ? "bg-attention-bg text-attention-fg"
      : pillTone === "high"
        ? "bg-warn-bg text-warn-fg"
        : pillTone === "normal"
          ? "bg-checkout-bg text-checkout-fg"
          : "bg-line/40 text-ink-mute";
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 px-3 py-2.5">
      <span className="text-[12.5px] font-bold tabular-nums text-ink-soft">{left || ""}</span>
      <div className="min-w-0">
        {tid ? (
          <a
            href={`/?tid=${encodeURIComponent(tid)}`}
            className="truncate text-[14px] font-bold text-ink underline decoration-dotted underline-offset-2"
          >
            {who || "—"}
          </a>
        ) : (
          <span className="truncate text-[14px] font-bold text-ink">{who || "—"}</span>
        )}
        {sub && <div className="truncate text-[11.5px] text-ink-mute">{sub}</div>}
      </div>
      {pill && (
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${tonecls}`}>{pill}</span>
      )}
    </div>
  );
}
