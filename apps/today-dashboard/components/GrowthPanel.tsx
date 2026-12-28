"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/data/authFetch";
import {
  addDays,
  decompose,
  LAUNCH,
  LENGTHS,
  type GrowthData,
  type Length,
  type Mode,
  type Summary,
  type Window as Span,
} from "@/lib/domain/growth";
import { Refresh } from "./icons";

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
function RangeSummary({ s, title, peak }: { s: Summary | null; title: string; peak: number }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
        <span className="font-bold text-ink-soft">{title}</span>
        <span className="text-ink-mute">{s && dates(s)}</span>
      </div>
      <p className="mt-1 whitespace-nowrap text-[clamp(15px,4.6vw,22px)] font-extrabold leading-tight tracking-tight text-ink">
        {s ? won(s.revenue) : "집계 대기"}
      </p>
      <div aria-hidden className="my-2 h-1.5 overflow-hidden rounded-full bg-paper">
        {s?.revenue != null && (
          <div
            style={{ width: (peak > 0 ? (s.revenue / peak) * 100 : 0) + "%" }}
            className={
              "h-full rounded-full " + (title === "개선 전" || title === "직전" ? "bg-ink-faint" : "bg-brand-500")
            }
          />
        )}
      </div>
      <div className="text-[11.5px] text-ink-mute">
        {s ? "예약 " + num(s.orders) + "건 · 금액 확인 " + num(s.priced) + "건" : "첫날 마감 후 표시"}
      </div>
    </div>
  );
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
        재예약 청구액 {won(s.repeatRevenue)} ({s.repeatPriced}/{s.repeats}건) · 소개 청구액 {won(s.inviteRevenue)}{" "}
        {s.invited !== null && "(" + s.invitePriced + "/" + s.invited + "건)"}
      </div>
    </div>
  );
}
export function GrowthComparison({ report, mode, length }: { report: GrowthData; mode: Mode; length: Length }) {
  const { before: a, after: b, days } = report[mode].find((row) => row.length === length)!;
  const launch = mode === "launch";
  const prev = launch ? "개선 전" : "직전",
    next = launch ? "개선 후" : "최근";
  const change = a.revenue !== null && b?.revenue != null ? b.revenue - a.revenue : null;
  const pct = change !== null && a.revenue ? (change * 100) / a.revenue : null;
  const effect = b && decompose(a, b);
  const peak = Math.max(a.revenue ?? 0, b?.revenue ?? 0);
  const rows = b ? [a, b] : [a];
  const issues = [
    report.missing.ledger && "청구 원장 조회 실패",
    report.missing.gear && "장비 내역 조회 실패",
    report.missing.referrals && "소개 원장 조회 실패",
    !report.missing.ledger && rows.some((s) => s.orders !== s.priced) && "금액이 없는 건은 청구액과 평균에서 제외",
    !report.missing.gear && rows.some((s) => s.orders !== s.quotes) && "장비 미확인 건 제외",
    rows.some((s) => s.orders !== s.known) && "연락처 미확인 건은 재예약률에서 제외",
  ].filter(Boolean);
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-1">
        <h3 className="text-[13px] font-bold text-ink">
          예약 청구액 <span className="font-medium text-ink-mute">· 등록일 기준</span>
        </h3>
        {change !== null && (
          <span className={"text-[13px] font-bold " + tone(change)}>
            {changeMoney(change)}
            {pct !== null && " (" + sign(pct) + Math.abs(pct).toFixed(1) + "%)"}
          </span>
        )}
      </div>
      <div className="my-3 flex gap-4 sm:gap-7">
        <RangeSummary title={prev} s={a} peak={peak} />
        <RangeSummary title={next} s={b} peak={peak} />
      </div>
      <table className="w-full table-fixed text-right text-[clamp(11px,3.1vw,13px)]">
        <caption className="sr-only">
          예약 등록일 기준 {prev}와 {next} 핵심 지표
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
          {metrics.map((m) => {
            const left = a[m.key],
              right = b?.[m.key] ?? null;
            const delta = left !== null && right !== null ? right - left : null;
            return (
              <tr key={m.key} className="border-b border-line/60">
                <th scope="row" className="py-2.5 pl-1 text-left font-semibold text-ink-soft">
                  {m.label}
                </th>
                <td className="font-medium text-ink-soft">{metric(m, left)}</td>
                <td className="font-extrabold text-ink">{metric(m, right)}</td>
                <td
                  className={"pr-1 font-semibold " + tone(delta === null ? null : Number(delta.toFixed(m.digits)))}
                >
                  {metric(m, delta, true)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="mt-2 space-y-1 break-keep text-[12px] leading-relaxed text-ink-mute">
        {launch ? (
          <p>
            {LAUNCH.replaceAll("-", ".")} 배포일 제외 ·{" "}
            {!b
              ? "12월 29일 실적부터 집계해 30일에 첫 비교를 표시합니다."
              : "첫 " + length + "일 중 마감된 " + days + "일씩 비교"}
          </p>
        ) : (
          <p>
            어제까지 {length}일과 그 직전 {length}일 비교 · 배포일과 무관한 최근 추이
          </p>
        )}
        {!!issues.length && <p className="text-warn-fg">{issues.join(" · ")}</p>}
        {effect && (
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              거래 건수 변화분<strong className="block text-ink-soft">{changeMoney(effect.volume)}</strong>
            </div>
            <div>
              평균 금액 변화분<strong className="block text-ink-soft">{changeMoney(effect.ticket)}</strong>
            </div>
          </div>
        )}
      </div>
      <details className="mt-2 break-keep text-[12px] leading-relaxed text-ink-mute">
        <summary className="cursor-pointer py-1 font-bold text-ink-soft">재예약·소개 청구액과 집계 기준</summary>
        <SummaryNotes title={prev} s={a} hasGear={!report.missing.gear} />
        {b && <SummaryNotes title={next} s={b} hasGear={!report.missing.gear} />}
        <div className="space-y-1.5 border-t border-line/70 pt-2">
          <p>
            한국 시간 거래번호 발급일 기준으로 예약·반출·반납완료 건을 집계합니다. 취소와 오늘 등록분은 제외합니다.
            취소나 금액 수정이 있으면 과거 수치도 바뀝니다.
          </p>
          <p>
            예약 청구액은 거래내역에 금액이 확인된 건의 합계입니다. 입금액과 다를 수 있습니다. 평균 거래금액은 이
            합계를 금액 확인 건수로 나눕니다.
          </p>
          <p>
            견적당 장비 수는 예약이 확정된 견적의 현재 장비 수량 합계 ÷ 장비 확인 건수입니다. 세트 1개는 1개로 세며
            구성품·현장 추가·삭제 품목과 예약 전 웹 견적은 제외합니다.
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
              거래 건수 변화분은 금액이 확인된 거래의 건수 차이에 이전 평균 금액을 곱한 값입니다. 나머지 차이는
              평균 금액 변화분입니다.
            </p>
          )}
          <p>
            증감은 두 기간에 관측된 차이입니다. 성수기, 광고, 단체 대여 등 다른 요인도 함께 반영됩니다. — 는 미집계
            또는 계산 불가를 뜻합니다.
          </p>
        </div>
      </details>
    </>
  );
}

export function GrowthPanel({ active }: { active: boolean }) {
  const [mode, setMode] = useState<Mode>("launch");
  const [length, setLength] = useState<Length>(28);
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
      if (!result.launch?.length || !result.recent?.length) throw new Error();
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
    tick();
    const timer = setInterval(tick, 600000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [active, fetchReport]);
  const segment = (selected: boolean) =>
    "tap rounded-md px-2 py-2 text-[12px] font-bold " +
    (selected ? "bg-ink text-white" : "text-ink-mute hover:bg-paper");
  return (
    <section
      aria-label="매출 개선 성과"
      className="rounded-xl bg-white p-3.5 tabular-nums shadow-card ring-1 ring-line/80"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-[16px] font-extrabold text-ink">매출 개선 성과</h2>
        <div className="flex items-center gap-1 text-[11px] text-ink-mute">
          {loading
            ? "조회 중…"
            : report &&
              new Date(report.readAt).toLocaleString("ko-KR", {
                month: "numeric",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
                timeZone: "Asia/Seoul",
              }) + " 기준"}
          <button
            disabled={loading}
            aria-label="매출 개선 성과 다시 조회"
            className="tap p-2"
            onClick={() => fetchReport(true)}
          >
            <Refresh className={"h-3.5 w-3.5 " + (loading ? "animate-spin" : "")} />
          </button>
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-1">
        <div role="group" aria-label="비교 방식" className="flex gap-0.5">
          {(["launch", "recent"] as const).map((m) => (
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
      {report && <GrowthComparison report={report} mode={mode} length={length} />}
    </section>
  );
}
