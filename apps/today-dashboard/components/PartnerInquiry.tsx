"use client";

import { useEffect, useId, useState } from "react";
import { currentInventory, durationText, inquiryPeriod, inquiryPlan, inquiryText, type RiskAlert } from "@/lib/domain/partnerInquiry";
import { Clipboard } from "./icons";

type Plan = NonNullable<ReturnType<typeof inquiryPlan>>;

function CopyMessage({ text, generatedAt, from }: { text: string; generatedAt?: string; from: number }) {
  const [status, setStatus] = useState<"idle" | "copied" | "manual" | "expired">("idle");
  useEffect(() => {
    if (status !== "copied") return;
    const timer = setTimeout(() => setStatus("idle"), 2500);
    return () => clearTimeout(timer);
  }, [status]);

  async function copy() {
    if (!currentInventory(generatedAt) || from <= Date.now()) return setStatus("expired");
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copied");
    } catch {
      setStatus("manual");
    }
  }
  return (
    <>
      <p className="select-all whitespace-pre-wrap break-words rounded-lg bg-white px-3 py-2 text-[13px] leading-relaxed text-ink ring-1 ring-line/70">{text}</p>
      <button type="button" onClick={copy}
        className="tap flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-[#FEE500] px-3 text-[13px] font-extrabold text-[#301d16] active:opacity-70">
        <Clipboard className="h-4 w-4" />
        <span aria-live="polite">{status === "copied" ? "복사 완료 · 카톡에 붙여넣으세요" : "카톡 문구 복사"}</span>
      </button>
      {status === "manual" && <p role="status">자동 복사가 차단됐습니다. 위 문구를 길게 눌러 복사하세요.</p>}
      {status === "expired" && <p role="alert">일정과 재고를 새로 확인한 뒤 복사하세요.</p>}
    </>
  );
}

export function PartnerInquiry({ alert, plans, generatedAt, sourceIssue }: {
  alert: RiskAlert; plans: Plan[]; generatedAt?: string; sourceIssue: boolean;
}) {
  const group = useId();
  const [first, setFirst] = useState("");
  const [included, setIncluded] = useState<string[]>([]);
  const plan = inquiryPlan(alert, first);
  if (sourceIssue || !plan || !currentInventory(generatedAt) || plan.lines.some(l => l.from <= Date.now())) {
    return <p className="mt-2 text-[12px] text-warn-fg">외부 협력 문의 전 최신 재고와 반출 일정을 확인하세요.</p>;
  }

  const primary = plan.lines[0];
  const samePickup = plans.filter(p => p.lines[0].equipment !== primary.equipment &&
    p.lines.every(l => l.from === primary.from) && plan.lines.every(l => l.from === primary.from));
  const extras = samePickup.filter(p => included.includes(inquiryText(p.lines))).flatMap(p => p.lines);
  const text = inquiryText([...plan.lines, ...extras]);
  const recommended = primary.id === plan.options[0].id;
  const multiple = plan.lines.length > 1;

  return (
    <section aria-label={primary.equipment + " 외부 협력"} className="mt-3 space-y-2 rounded-xl bg-paper p-3 text-[12px] text-ink-soft">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <strong className="text-brand-700">{recommended ? "외부 협력 추천" : "외부 협력 선택"}</strong>
        <span className="font-bold">{plan.lines.map(b => b.customer + " " + b.qty + b.unit).join(" · ")}</span>
        {!multiple && <span>{durationText(primary.until - primary.from)}{plan.saved > 0 && " · " + durationText(plan.saved) + " 짧음"}</span>}
      </div>
      {(plan.options.length > 1 || samePickup.length > 0) && (
        <details>
          <summary className="cursor-pointer py-1 font-bold">
            {[plan.options.length > 1 && "일정 비교", samePickup.length > 0 && "다른 장비 함께 문의"].filter(Boolean).join(" · ")}
          </summary>
          {plan.options.length > 1 && <fieldset className="mt-1">
            <legend className="text-ink-mute">대여 시간이 짧은 순 · 업체 요금과 퀵비는 별도 확인</legend>
            {plan.options.map(b => (
              <label key={b.id} className="flex min-h-10 cursor-pointer items-center gap-2">
                <input type="radio" name={group} checked={primary.id === b.id} onChange={() => setFirst(b.id)} />
                <span>{b.customer} · {inquiryPeriod(b)} · {durationText(b.until - b.from)}</span>
              </label>
            ))}
          </fieldset>}
          {samePickup.map(p => {
            const key = inquiryText(p.lines);
            const sameReturn = p.lines.every(b => b.until === primary.until) && !multiple;
            return <label key={key} className="flex min-h-10 cursor-pointer items-center gap-2 border-t border-line/70 py-2">
              <input type="checkbox" checked={included.includes(key)}
                onChange={e => setIncluded(e.target.checked ? [...included, key] : included.filter(x => x !== key))} />
              <span>{p.lines[0].equipment} {p.lines.reduce((n,l) => n + l.qty, 0)}{p.lines[0].unit}도 함께 문의
                <span className="block text-ink-mute">{sameReturn ? "반출·반납 시간 동일" : "반출 시간 동일 · 반납 시간 별도"}</span>
              </span>
            </label>;
          })}
        </details>
      )}
      <CopyMessage key={text} text={text} generatedAt={generatedAt} from={Math.min(...plan.lines.map(b => b.from))} />
    </section>
  );
}
