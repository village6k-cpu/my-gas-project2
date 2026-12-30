"use client";

import { useState } from "react";
import type { Summary } from "@/lib/domain/growth";
import { targetGap } from "@/lib/domain/growthPlan";
import { employeeStorageKey } from "@/lib/supabase/client";

const num = (n: number) => n.toLocaleString("ko-KR");
const md = (s: string) => s.slice(5).replace("-", ".");
const won = (v: number | null) => (v === null ? "미확인" : num(Math.round(v)) + "원");

export function RevenueTrend({ a, b, prev, next }: { a: Summary; b: Summary; prev: string; next: string }) {
  const [view, setView] = useState<"revenue" | "orders">("revenue");
  const [index, select] = useState(b.daily.length - 1);
  const unit = view === "orders" ? "건" : "원";
  const current = b.daily[index],
    prior = a.daily[index];
  const max = Math.max(0, ...a.daily.concat(b.daily).map((d) => d[view] ?? 0));
  const amount = (v: number | null) => (v === null ? "미확인" : num(v) + unit);
  const label = (row: typeof current) =>
    md(row.day) +
    " " +
    amount(row[view]) +
    (view === "revenue" && row.priced < row.orders ? " (" + row.priced + "/" + row.orders + "건)" : "");
  const tick = Math.max(1, Math.ceil(b.daily.length / 5));
  return (
    <figure className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <figcaption className="flex flex-wrap gap-x-3 text-xs text-ink-mute">
          <span>
            <i className="mr-1 inline-block h-2 w-2 bg-brand-500" />
            {next} {md(b.from)}–{md(b.daily.at(-1)!.day)}
          </span>
          <span>
            <i className="mr-1 inline-block h-2 w-2 bg-[#b9b6b0]" />
            {prev} {md(a.from)}–{md(a.daily.at(-1)!.day)}
          </span>
        </figcaption>
        <div className="flex gap-3 text-xs" role="group" aria-label="일별 차트 기준">
          {(["revenue", "orders"] as const).map((k) => (
            <button
              key={k}
              onClick={() => setView(k)}
              aria-pressed={view === k}
              className={
                "py-2 " +
                (view === k
                  ? "font-bold text-ink underline decoration-brand-500 underline-offset-4"
                  : "text-ink-mute")
              }
            >
              {k === "revenue" ? "청구액" : "예약 수"}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-2 text-[11px] text-ink-mute">
        {max ? amount(max) : "일별 " + (view === "revenue" ? "청구액" : "예약 수")}
      </div>
      <div className="relative mt-1 flex h-32 border-y border-line/80" role="group" aria-label="날짜별 비교">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-line/80"
        />
        {b.daily.map((d, i) => {
          const left = a.daily[i],
            selected = i === index;
          return (
            <button
              key={d.day}
              type="button"
              aria-label={next + " " + label(d) + ", " + prev + " " + label(left)}
              aria-pressed={selected}
              onClick={() => select(i)}
              onFocus={() => select(i)}
              className={
                "relative flex min-w-0 flex-1 items-end justify-center gap-px focus-visible:outline-ink " +
                (selected ? "bg-brand-50" : "hover:bg-paper")
              }
            >
              {[left, d].map((day, j) => {
                const n = day[view];
                return (
                  <span
                    key={day.day}
                    aria-hidden
                    className={
                      "w-[35%] max-w-6 rounded-t-[2px] " +
                      (n === null ? "border border-dashed border-ink-mute" : j ? "bg-brand-500" : "bg-[#c2bfb9]")
                    }
                    style={{ height: n === null ? "10px" : n === 0 ? "0" : Math.max(1, (n / max) * 100) + "%" }}
                  />
                );
              })}
              {(i === 0 || i === b.daily.length - 1 || (i % tick === 0 && b.daily.length - i > tick)) && (
                <span
                  aria-hidden
                  className={
                    "absolute top-full mt-1 whitespace-nowrap text-[10px] text-ink-mute " +
                    (i === 0 ? "left-0" : i === b.daily.length - 1 ? "right-0" : "")
                  }
                >
                  {md(d.day)}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div
        aria-live="polite"
        className="mt-7 flex flex-wrap justify-between gap-x-2 gap-y-1 rounded-md bg-paper/80 px-2.5 py-2 text-xs"
      >
        <strong className="text-brand-700">
          {next} {label(current)}
        </strong>
        <span className="text-ink-mute">
          {prev} {label(prior)}
        </span>
      </div>
      {view === "revenue" && a.daily.concat(b.daily).some((d) => d.revenue === null) && (
        <p className="mt-1 text-xs text-warn-fg">점선 막대는 청구액 미확인입니다.</p>
      )}
    </figure>
  );
}

export function TargetTool({ summary: s, days }: { summary: Summary; days: number }) {
  const key = () => employeeStorageKey("village-growth-target-v1-" + days);
  const [input, setInput] = useState(() => {
    try {
      return localStorage.getItem(key()) || "";
    } catch {
      return "";
    }
  });
  const [status, setStatus] = useState("");
  const plan = targetGap(s, Number(input));
  function save() {
    try {
      if (input) localStorage.setItem(key(), input);
      else localStorage.removeItem(key());
      setStatus(input ? "이 기기에 저장했습니다." : "목표를 지웠습니다.");
    } catch {
      setStatus("저장할 수 없어 이번 화면에서만 계산합니다.");
    }
  }
  return (
    <details className="mt-4 border-t border-line pt-2">
      <summary className="cursor-pointer py-2 text-sm font-bold">
        최근 {days}일 목표 계산{" "}
        {plan && <span className="float-right text-brand-700">{plan.progress.toFixed(1)}% 달성</span>}
      </summary>
      <label className="text-xs text-ink-mute" htmlFor="sales-goal">
        {days}일간 목표 청구액 (원)
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          id="sales-goal"
          className="min-w-0 flex-1 rounded-md border border-line px-3 py-2 text-base font-semibold"
          inputMode="numeric"
          value={input ? num(Number(input)) : ""}
          placeholder="목표 금액 입력"
          onChange={(e) => {
            setInput(e.target.value.replace(/[^0-9]/g, "").slice(0, 12));
            setStatus("");
          }}
        />
        <button
          type="button"
          onClick={save}
          disabled={!!input && !Number(input)}
          className="rounded-md bg-ink px-3 py-2 text-[13px] font-bold text-white disabled:opacity-50"
        >
          {input ? "목표 저장" : "초기화"}
        </button>
      </div>
      <div aria-live="polite" className="mt-2 space-y-1 text-[13px] leading-relaxed">
        {plan ? (
          <>
            <p className="font-bold">
              {plan.gap === 0
                ? "기간 목표를 달성했습니다."
                : "목표까지 " +
                  won(plan.gap) +
                  (plan.needed === null ? "" : " · 약 " + num(plan.needed) + "건 더 필요")}
            </p>
            {!!plan.gap && (
              <p className="text-xs text-ink-mute">
                {plan.needed === null
                  ? "평균을 계산할 수 없습니다."
                  : "확인된 평균 " + won(s.ticket) + "을 적용한 가정입니다."}{" "}
                금액 미확인 건은 제외합니다.
              </p>
            )}
          </>
        ) : (
          input && <p>목표 금액과 기간 청구액을 확인해 주세요.</p>
        )}
        <p className="text-xs text-ink-mute">{status || "저장한 목표는 이 기기의 내 계정에만 적용됩니다."}</p>
      </div>
    </details>
  );
}
