"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/data/authFetch";
import {
  addDays,
  decompose,
  displayedChange,
  LAUNCH,
  LENGTHS,
  type GrowthData,
  type Length,
  type Mode,
  type Summary,
  type Window as Span,
} from "@/lib/domain/growth";
import { RevenueTrend, TargetTool } from "./RevenueTrend";
import { EquipmentDemand } from "./EquipmentDemand";
import { rankModels } from "@/lib/domain/growthPlan";

export type BoardPage = "sales" | "demand" | "field";
type Navigation = { navigate: (page: BoardPage) => void; pending?: number; risks?: number };

const num = (value: number) => value.toLocaleString("ko-KR");
const won = (v: number | null) => (v === null ? "—" : num(Math.round(v)) + "원");
const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "");
const changeMoney = (n: number) => sign(n) + won(Math.abs(n));
const short = (s: string) => s.slice(5).replace("-", ".");
const dates = (range: Span) => {
  const last = addDays(range.until, -1);
  const year = last.slice(0, 4) === range.from.slice(0, 4);
  const fmt = (s: string) => (year ? short(s) : s.slice(2).replaceAll("-", "."));
  return range.from === last ? fmt(last) : fmt(range.from) + "–" + fmt(last);
};
type Metric = {
  label: string;
  key: "perQuote" | "ticket" | "repeatRate" | "invited";
  digits: number;
  unit: string;
};
const metrics: Metric[] = [
  { label: "견적당 장비 수", key: "perQuote", digits: 2, unit: "개" },
  { label: "평균 거래금액", key: "ticket", digits: 0, unit: "원" },
  { label: "재예약률", key: "repeatRate", digits: 1, unit: "%" },
  { label: "소개 신규 고객", key: "invited", digits: 0, unit: "명" },
];
function metric(m: Metric, n: number | null, delta = false) {
  if (n === null) return "—";
  const rounded = Number(n.toFixed(m.digits));
  return (
    (delta ? sign(rounded) : "") +
    Math.abs(rounded).toLocaleString("ko-KR", { minimumFractionDigits: m.digits }) +
    (m.key === "repeatRate" && delta ? "%p" : m.unit)
  );
}
function tone(n: number | null) {
  return !n ? "text-ink-mute" : n > 0 ? "text-checkin-fg" : "text-attention-fg";
}
function SummaryNotes({ title, s, hasGear }: { title: string; s: Summary; hasGear: boolean }) {
  return (
    <div className="border-t border-line/70 py-2">
      <div className="font-bold text-ink">
        {title} · {dates(s)}
      </div>
      <div>
        {hasGear && (
          <>
            장비 {num(s.units)}개 / 견적 {num(s.quotes)}건 ·{" "}
          </>
        )}
        재예약 {num(s.repeats)}건 / 식별 {num(s.known)}건
      </div>
      <div>
        재예약 청구액 {won(s.repeatRevenue)} {s.repeats > 0 && "(" + s.repeatPriced + "/" + s.repeats + "건)"} ·
        소개 청구액 {won(s.inviteRevenue)}{" "}
        {s.invited !== null && s.invited > 0 && "(" + s.invitePriced + "/" + s.invited + "건)"}
      </div>
    </div>
  );
}
export function GrowthComparison({
  report,
  mode,
  length,
  page,
  navigate,
  pending,
  risks,
}: Navigation & { report: GrowthData; mode: Mode; length: Length; page: BoardPage }) {
  const row = report[mode].find((r) => r.length === length)!;
  const { before: a, after: b, days } = row;
  const rising = row.equipment && rankModels(row.equipment, "rising", "")[0];
  const launch = mode === "launch";
  const prev = launch ? "개선 전" : "직전",
    next = launch ? "개선 후" : "최근";
  const change = a.revenue !== null && b?.revenue != null ? b.revenue - a.revenue : null;
  const pct = change !== null && a.revenue ? (change * 100) / a.revenue : null;
  const effect = b && decompose(a, b);

  const rows = b ? [a, b] : [a];
  const issues = [
    report.missing.ledger && "청구 원장 조회 실패",
    report.missing.gear && "장비 내역 조회 실패",
    report.missing.referrals && "소개 원장 조회 실패",
    !report.missing.ledger && rows.some((s) => s.orders !== s.priced) && "금액이 없는 건은 청구액과 평균에서 제외",
    !report.missing.gear && rows.some((s) => s.orders !== s.quotes) && "장비 미확인 건 제외",
    rows.some((s) => s.orders !== s.known) && "연락처 미확인 건은 재예약률에서 제외",
  ].filter(Boolean);
  const period = (
    <p className="mt-2 flex flex-wrap gap-x-3 text-xs leading-relaxed text-ink-mute">
      <span>
        {next} {b ? dates(b) : "첫 마감 대기"}
      </span>
      <span>
        {prev} {dates(a)}
      </span>
      {launch && (
        <span>
          {LAUNCH.replaceAll("-", ".")} 적용일 제외 · {days}/{length}일 마감
        </span>
      )}
    </p>
  );

  return (
    <>
      <div hidden={page !== "demand"}>
        {period}
        <EquipmentDemand row={row} />
      </div>
      <div hidden={page !== "sales"}>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
          <div>
            <h2 className="text-[13px] font-bold text-ink-soft">
              {next} {b ? days + "일" : ""} 예약 청구액
            </h2>
            <div className="mt-1 text-[clamp(25px,5vw,34px)] font-extrabold leading-tight tracking-tight">
              {won(b?.revenue ?? null)}
            </div>
          </div>
          <div className="text-[13px]">
            <p className="text-ink-mute">
              {prev} {won(a.revenue)}
            </p>
            {change !== null && (
              <strong className={tone(change)}>
                {changeMoney(change)}
                {pct !== null && " (" + sign(pct) + Math.abs(pct).toFixed(1) + "%)"}
              </strong>
            )}
          </div>
        </div>
        {b && (
          <p className="mt-1.5 text-xs text-ink-mute">
            등록일 기준 · 확정 {num(b.orders)}건 중 금액 확인 {num(b.priced)}건 · {prev} {a.priced}/{a.orders}건
            확인
          </p>
        )}
        {launch && period}
        {!b && <p className="mt-2 text-xs text-warn-fg">적용 다음 날부터 하루가 마감되면 비교할 수 있습니다.</p>}
        {b && days > 1 && <RevenueTrend key={mode + length + b.until} a={a} b={b} prev={prev} next={next} />}
        {b && (
          <div className="my-4 flex flex-wrap items-center justify-between gap-2 border-y border-line py-3">
            <div className="text-[13px]">
              <p className="font-bold">현재 수납액 · {won(b.received)}</p>
              <p className="mt-1 text-xs text-ink-mute">
                수납원장 대조 {b.matched}/{b.orders}건 · 예약 등록일 기준
              </p>
            </div>
            <a href="/payments" className="py-1 text-[13px] font-bold text-brand-700">
              수납 확인 →
            </a>
          </div>
        )}
        <h3 className="mb-2 mt-4 text-sm font-extrabold">예약과 객단가</h3>
        <table className="w-full table-fixed text-right text-[clamp(11px,3.1vw,13px)] [&_td]:break-words">
          <caption className="sr-only">
            예약 등록일 기준 핵심 지표 비교 · {prev} / {next}
          </caption>
          <thead className="bg-paper/80 text-ink-mute">
            <tr>
              <th className="w-[29%] rounded-l-md py-1.5 pl-1.5 text-left font-semibold">지표</th>
              <th className="font-semibold">{prev}</th>
              <th className="font-semibold">{next}</th>
              <th className="rounded-r-md pr-1 font-semibold">증감</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-line/60">
              <th scope="row" className="py-2.5 pl-1 text-left font-semibold text-ink-soft">
                확정 예약
              </th>
              <td>{num(a.orders)}건</td>
              <td className="font-extrabold">{b ? num(b.orders) + "건" : "—"}</td>
              <td className={"pr-1 font-semibold " + tone(b ? b.orders - a.orders : null)}>
                {b ? sign(b.orders - a.orders) + Math.abs(b.orders - a.orders) + "건" : "—"}
              </td>
            </tr>
            {metrics.map((m) => {
              const left = a[m.key],
                right = b?.[m.key] ?? null;
              const delta = displayedChange(left, right, m.digits);
              return (
                <tr key={m.key} className="border-b border-line/60">
                  <th scope="row" className="py-2.5 pl-1 text-left font-semibold text-ink-soft">
                    {m.label}
                  </th>
                  <td className="font-medium text-ink-soft">{metric(m, left)}</td>
                  <td className="font-extrabold text-ink">{metric(m, right)}</td>
                  <td className={"pr-1 font-semibold " + tone(delta)}>{metric(m, delta, true)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="mt-2 space-y-1 break-keep text-[12px] leading-relaxed text-ink-mute">
          {!launch && (
            <p>
              어제까지 마감된 {length}일과 직전 {length}일을 비교합니다.
            </p>
          )}
          {!!issues.length && <p className="text-warn-fg">{issues.join(" · ")}</p>}
          {effect && (
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div>
                금액 확인 건수 변화분<strong className="block text-ink-soft">{changeMoney(effect.volume)}</strong>
              </div>
              <div>
                평균 금액 변화분<strong className="block text-ink-soft">{changeMoney(effect.ticket)}</strong>
              </div>
            </div>
          )}
        </div>
        {b && !launch && <TargetTool key={length} summary={b} days={length} />}
        <section className="my-3 border-y border-line py-3">
          <h3 className="mb-1 text-sm font-extrabold">오늘 점검할 일</h3>
          <div className="divide-y divide-line/70 text-[13px]">
            <button
              onClick={() => navigate("field")}
              className="flex w-full items-center justify-between gap-3 py-3 text-left"
            >
              <span>
                미확정 예약 <b>{pending == null ? "—" : pending + "건"}</b> · 재고 경고{" "}
                <b>{risks == null ? "—" : risks + "건"}</b>
              </span>
              <span className="shrink-0 font-bold text-brand-700">확인 →</span>
            </button>
            <button
              onClick={() => navigate("demand")}
              className="flex w-full items-center justify-between gap-3 py-3 text-left"
            >
              <span>
                {rising ? (
                  <>
                    <b>{rising.name}</b> 예약 {rising.priorOrders} → {rising.orders}건
                  </>
                ) : (
                  "모델별 수요와 함께 제안할 장비 확인"
                )}
              </span>
              <span className="shrink-0 font-bold text-brand-700">견적 구성 →</span>
            </button>
            {b && b.priced < b.orders && (
              <a href="/payments" className="flex items-center justify-between gap-3 py-3">
                <span>
                  청구액 미확인 <b>{b.orders - b.priced}건</b>
                </span>
                <span className="font-bold text-brand-700">수납 내역 →</span>
              </a>
            )}
          </div>
          <details className="text-[13px]">
            <summary className="cursor-pointer py-2 font-semibold">유입 경로 점검</summary>
            <p className="mb-2 text-xs leading-relaxed text-ink-mute">
              광고 클릭, 견적 담기, 친구 순증은 각 관리 화면에서 확인합니다. 이 화면에서는 유입 경로별 매출을
              추정하지 않습니다.
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-2 font-bold text-brand-700">
              <a
                href="https://ads.naver.com/manage/ad-accounts/1789746/sa/campaigns/cmp-a001-01-000000004318473"
                target="_blank"
                rel="noopener noreferrer"
              >
                네이버 검색광고 ↗
              </a>
              <a
                href="https://analytics.naver.com/event/eventStatus.html"
                target="_blank"
                rel="noopener noreferrer"
              >
                홈페이지 행동 ↗
              </a>
              <a
                href="https://business.kakao.com/space/353491/channel/_xhPMls/statistics/friend"
                target="_blank"
                rel="noopener noreferrer"
              >
                카카오 친구 ↗
              </a>
            </div>
          </details>
        </section>
        <details className="mt-2 break-keep text-[12px] leading-relaxed text-ink-mute">
          <summary className="cursor-pointer py-1 font-bold text-ink-soft">재예약·소개 청구액과 집계 기준</summary>
          <SummaryNotes title={prev} s={a} hasGear={!report.missing.gear} />
          {b && <SummaryNotes title={next} s={b} hasGear={!report.missing.gear} />}
          <div className="space-y-1.5 border-t border-line/70 pt-2">
            <p>
              한국 시간 거래번호 발급일 기준으로 예약·반출·반납완료 건을 집계합니다. 취소와 오늘 등록분은
              제외합니다. 취소나 금액 수정이 있으면 과거 수치도 바뀝니다.
            </p>
            <p>
              예약 청구액은 거래내역에 금액이 확인된 건의 합계입니다. 입금액과 다를 수 있습니다. 평균 거래금액은 이
              합계를 금액 확인 건수로 나눕니다.
            </p>
            <p>
              수납액은 청구액이 같은 예약의 현재 수납원장 금액입니다. 기존 수납 기준액과 유효한 배분액을 더하며
              검토 중인 거래는 제외합니다. 청구액과의 차이에는 반출 전 예약과 미대조 건도 포함될 수 있습니다.
            </p>
            <p>
              견적당 장비 수는 예약이 확정된 견적의 현재 장비 수량 합계 ÷ 장비 확인 건수입니다. 세트 1개는 1개로
              세며 구성품·현장 추가·삭제 품목과 예약 전 웹 견적은 제외합니다.
            </p>
            <p>
              재예약률은 휴대전화로 식별한 예약 중 같은 번호의 이전 확정 거래가 있는 비율입니다. 계약 이력은{" "}
              {report.firstDay.replaceAll("-", ".")}부터 확인됩니다.
            </p>
            <p>
              소개 신규 고객은 소개할인 원장에서 첫 대여 거래번호와 연락처가 일치하는 고객입니다. 확인 중인 요청과
              중복 기록은 제외합니다.
            </p>
            {effect && (
              <p>
                금액 확인 건수 변화분은 금액이 확인된 거래의 건수 차이에 이전 평균 금액을 곱한 값입니다. 나머지
                차이는 평균 금액 변화분입니다.
              </p>
            )}
            <p>
              증감은 두 기간에 관측된 차이입니다. 성수기, 광고, 단체 대여 등 다른 요인도 함께 반영됩니다. — 는
              미집계 또는 계산 불가를 뜻합니다.
            </p>
          </div>
        </details>
      </div>
    </>
  );
}

export function GrowthPanel({
  active,
  page,
  navigate,
  refresh,
  pending: unconfirmed,
  risks,
}: Navigation & { active: boolean; page: BoardPage; refresh: number }) {
  const lastRefresh = useRef(refresh);
  const [mode, setMode] = useState<Mode>("recent");
  const [length, setLength] = useState<Length>(7);
  const [report, setReport] = useState<GrowthData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const pending = useRef(false);
  const fetchReport = useCallback(async (force = false) => {
    if (pending.current) return;
    pending.current = true;
    setLoading(true);
    setError("");
    try {
      const res = await authFetch("/api/operations/growth" + (force ? "?refresh=1" : ""), { cache: "no-store" });
      if (!res.ok) {
        if (res.status === 401) setReport(null);
        throw new Error();
      }
      const result = await res.json();
      if (
        !result.launch?.length ||
        !result.recent?.length ||
        !result.live ||
        !result.recent[0].before.daily ||
        !result.recent[0].together
      )
        throw new Error();
      setReport(result);
    } catch {
      setError("성과를 업데이트하지 못했습니다.");
    } finally {
      setLoading(false);
      pending.current = false;
    }
  }, []);
  useEffect(() => {
    if (!active) return;
    const tick = () => {
      if (!document.hidden) void fetchReport();
    };
    if (lastRefresh.current !== refresh) {
      lastRefresh.current = refresh;
      void fetchReport(true);
    } else tick();
    const timer = setInterval(tick, 600000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [active, fetchReport, refresh]);
  const segment = (selected: boolean) =>
    "tap rounded-md px-2 py-2 text-[12px] font-bold " +
    (selected ? "bg-ink text-white" : "text-ink-mute hover:bg-paper");
  return (
    <section
      aria-label="매출 개선 성과"
      className="min-w-0 rounded-xl border border-line bg-white px-3.5 py-4 tabular-nums sm:px-5"
    >
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1 border-b border-line pb-3">
        <div className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
          <h2 className="font-bold text-ink-soft">오늘 등록분</h2>
          {report && (
            <>
              <strong className="text-base">
                {report.live.orders}건 · {won(report.live.revenue)}
              </strong>
              {report.live.priced !== report.live.orders && (
                <span className="text-xs text-warn-fg">{report.live.priced}건 금액 확인</span>
              )}
            </>
          )}
        </div>
        <span className="text-xs text-ink-mute">
          {loading
            ? "조회 중…"
            : report &&
              new Date(report.readAt).toLocaleString("ko-KR", {
                month: "numeric",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                hourCycle: "h23",
                timeZone: "Asia/Seoul",
              }) + " 기준"}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-1">
        <div role="group" aria-label="비교 방식" className="flex gap-0.5">
          {(["recent", "launch"] as const).map((m) => (
            <button key={m} className={segment(mode === m)} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m === "launch" ? "개선 전후" : "최근 추이"}
            </button>
          ))}
        </div>
        <div role="group" aria-label="비교 기간" className="flex gap-0.5">
          {LENGTHS.map((n) => (
            <button
              key={n}
              className={segment(n === length)}
              aria-pressed={length === n}
              onClick={() => setLength(n)}
            >
              {n}일
            </button>
          ))}
        </div>
      </div>
      {error && (
        <p className="mt-2 text-xs text-attention-fg" role="alert">
          {error} {report && "직전 조회 결과입니다."}{" "}
          <button className="underline" onClick={() => fetchReport(true)}>
            다시 조회
          </button>
        </p>
      )}
      {!error && !report && (
        <p role="status" className="py-6 text-center text-[13px] text-ink-mute">
          예약·청구·소개 내역을 대조하고 있습니다.
        </p>
      )}
      {report && (
        <GrowthComparison
          report={report}
          mode={mode}
          length={length}
          page={page}
          navigate={navigate}
          pending={unconfirmed}
          risks={risks}
        />
      )}
    </section>
  );
}
