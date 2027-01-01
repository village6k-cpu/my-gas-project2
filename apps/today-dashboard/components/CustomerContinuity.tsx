"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/data/authFetch";
import {
  dropoffOptions, inquiryKit, pickupOptions, type CustomerContinuityData, type RentalCard,
  type PreviousRental, type RentalPreferences,
} from "@/lib/domain/customerContinuity";

type Props = {
  customerName: string;
  phone: string;
  tradeId?: string;
  defaultOpen?: boolean;
  catalogNames?: readonly string[];
  onUseKit?: (kit: ReturnType<typeof inquiryKit>) => void;
};

const reasons = {
  shared: "같은 번호로 여러 이름이 등록돼 있어 이전 대여와 연결하지 않았습니다. 예약자를 먼저 확인해 주세요.",
  incomplete: "예약자명과 전체 휴대폰 번호가 있어야 안전하게 이력을 볼 수 있습니다.",
  changed: "거래의 예약자 정보가 변경됐거나 취소됐습니다. 일정을 다시 확인해 주세요.",
  none: "이름과 휴대폰 번호가 모두 일치하는 대여 기록이 없습니다.",
};
const line = (items: { name: string; qty: number }[]) => items.map(i => i.name + " ×" + i.qty).join(" · ");

export function CustomerContinuity(props: Props) {
  // A new inquiry or a corrected phone must clear the previous customer's result and edits immediately.
  return <ContinuityPanel key={JSON.stringify([props.tradeId, props.customerName, props.phone])} {...props} />;
}

function RentalSummary({ card, customer, reload }: { card: RentalCard; customer: Pick<Props, "tradeId" | "phone" | "customerName">; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function apply(b: RentalCard["benefits"][number]) {
    if (busy || !customer.tradeId) return;
    const amount = b.original ?? card.amount;
    if (!amount) return;
    const discount = Math.round(amount * b.rate / 100);
    if (b.state !== "applying" && !window.confirm(customer.customerName + " · " + customer.tradeId +
      "\n" + amount.toLocaleString() + "원에서 " + b.rate + "% 할인해 약 " +
      (amount - discount).toLocaleString() + "원으로 변경합니다.\n계약서와 결제 금액에 반영할까요?")) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await authFetch("/api/customer/benefit", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...customer, n: b.n, amount, confirmed: true }),
      });
      const result = await response.json();
      if (response.ok && result.applied) {
        window.dispatchEvent(new Event("pickup-identity-changed"));
        await reload();
      } else setMessage(result.error || "적용 결과를 다시 확인하세요.");
    } catch {
      setMessage("결제 전 적용 결과를 다시 확인하세요.");
    } finally { setBusy(false); }
  }
  if (card.failed) return <p role="alert">고객DB를 불러오지 못했습니다. 다시 조회해 주세요.</p>;
  if (card.shared) return <p className="font-bold text-attention-fg">이름·휴대폰 확인 필요 · 혜택 연결 보류</p>;
  const proof = { card: "학생증 확인", enrollment: "재학증명서 확인", not_student: "비학생" };
  const date = card.at && new Date(card.at).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" });
  return <section aria-label="이용 기록과 회차 할인" className="space-y-2 rounded-xl bg-white p-3 text-ink ring-1 ring-line">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
      <strong className="text-[16px]">누적 대여 {card.rentals}회</strong>
      <span className="font-bold text-brand-700">할인 적립 {card.points}회</span>
    </div>
    <p>첫 방문 {card.undated ? "날짜 미상" : card.earliest || "방문 전"}
      {!!card.earliest && !card.observed && !card.undated && " (대여일 기준)"}
      {card.last && <span className="text-ink-soft"> · 최근 {card.last}</span>}
    </p>
    {!!card.undated && <p className="text-xs text-ink-soft">이전 {card.undated}회는 날짜 기록 없음{card.earliest && " · 가장 이른 기록 " + card.earliest}</p>}
    <p className={card.missed ? "font-bold text-attention-fg" : "text-ink-soft"}>
      {card.proof ? <>신분증 확인 · {proof[card.proof]}<br />{date} {card.staff}</>
        : card.missed ? "신분증·학생 증빙 누락 · 현장 확인 필수" : "신분증·학생 증빙 확인 기록 없음"}
    </p>
    <div className="border-t border-line pt-2">
      <b>{card.next - card.points}회 더 이용하면 {card.nextRate}% 추가 할인</b>
      <p className="text-xs text-ink-soft">2027년부터 반납·입금 완료 기준 · {card.next}회 달성 시 적립</p>
    </div>
    {card.benefits.map(b => {
      const ready = b.state === "available" && card.canApply && card.amount && card.amount >= b.min;
      const check = b.state === "applying" && b.trade === customer.tradeId;
      return <div key={b.n} className="rounded-lg bg-brand-50 p-2.5">
        <b>{b.n === 1 ? "첫 대여 후 재방문" : b.n + "회 혜택"} · {b.rate}% 추가 할인</b>
        {b.state === "applied" ? <p>{b.trade} 사용 완료 · {b.final?.toLocaleString()}원</p>
          : b.state === "applying" ? <p>{b.trade} 반영 확인 중 · 결제 보류</p> :
          <p>{b.min / 10000}만 원 이상 · {b.state === "later" && b.from + "부터 "}{b.until}까지</p>}
        {ready && card.amount && <p>예상 할인 {Math.round(card.amount * b.rate / 100).toLocaleString()}원 · 쿠폰 중복 불가</p>}
        {b.state === "available" && customer.tradeId && !ready &&
          <p className="text-xs">최소 금액을 충족한 결제 전 예약에서 사용 가능</p>}
        {(ready || check) && <button type="button" disabled={busy} onClick={() => void apply(b)}
          className="tap mt-2 min-h-10 w-full rounded-lg bg-brand-600 px-3 font-bold text-white disabled:opacity-50">
          {busy ? "계약서와 수납 금액 확인 중…" : check ? "적용 결과 다시 확인" : "이 예약에 할인 적용"}
        </button>}
      </div>;
    })}
    {message && <p role="alert" className="text-attention-fg">{message} <button type="button"
      onClick={() => void reload()} className="font-bold underline">다시 조회</button></p>}
  </section>;
}

function ContinuityPanel({ tradeId, customerName, phone, onUseKit, catalogNames, defaultOpen = false }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const [data, setData] = useState<CustomerContinuityData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async (change?: RentalPreferences) => {
    setOpen(true);
    setBusy(true);
    setError("");
    setSaved(false);
    if (!change) { setData(null); setEditing(false); }
    try {
      const response = await authFetch("/api/customer/continuity", {
        method: change ? "PATCH" : "POST",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tradeId, customerName, phone,
          change: change && { ...change, confirmed: true },
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        if ([401, 403].includes(response.status)) { setData(null); setEditing(false); }
        setError(result.error || "기록을 확인하지 못했습니다.");
        return;
      }
      setData(result);
      setEditing(false);
      setSaved(!!change);
    } catch {
      setError(change ? "저장 결과를 확인하지 못했습니다. 다시 조회해 주세요." : "기록을 불러오지 못했습니다.");
    } finally { setBusy(false); }
  }, [tradeId, customerName, phone]);

  // Only the staff-opened customer sheet requests details at mount. Schedule cards stay idle.
  const requested = useRef(false);
  useEffect(() => {
    if (defaultOpen && !requested.current) { requested.current = true; void load(); }
  }, [defaultOpen, load]);

  const record = data?.status === "ok" ? data : null;
  const lastDay = record?.history[0]?.checkout.slice(0,10).replaceAll(".","-");
  const returning = record && record.history.length>1 && lastDay && Date.now()-Date.parse(lastDay+"T00:00:00+09:00")>=90*86400000;
  const prefs = record?.preferences;
  const pending = record?.pending;
  const checks = [pending?.followup && "남은 약속", pending?.equipment && "장비 문제 후속 조치",
    pending?.billing && "결제·증빙 상태", pending?.manager && "대표와 확인할 사항"].filter(Boolean);
  return (
    <div className={tradeId && !defaultOpen ? "px-4 pl-5 pt-1" : ""}>
      <button type="button" aria-expanded={open} disabled={busy} onClick={() => {
        if (open) { setOpen(false); setData(null); setEditing(false); }
        else void load();
      }} className="tap flex min-h-9 w-full items-center justify-between gap-2 text-left text-[13px] font-bold text-brand-700">
        <span>이용 횟수·할인 · 지난 대여 구성 · 고객 요청</span>
        <span>{open ? "접기" : "확인하기"}</span>
      </button>
      {open && <div aria-busy={busy} className="space-y-2 break-words rounded-xl bg-paper p-3 text-[13px] leading-5 text-ink-soft ring-1 ring-line">
        {busy && <p role="status">{data ? "요청 저장 중…" : "대여 기록 확인 중…"}</p>}
        {error && <div role="alert" className="font-semibold text-attention-fg">
          {error} <button type="button" disabled={busy} className="tap underline" onClick={() => void load()}>다시 조회</button>
        </div>}
        {data?.membership && <RentalSummary card={data.membership} customer={{ tradeId, customerName, phone }} reload={load} />}
        {data && data.status !== "ok" && !(data.status === "none" && data.membership) && <p>{reasons[data.status]}</p>}
        {record && prefs && <>
          {returning && <p className="rounded-lg bg-brand-50 p-2 font-bold text-brand-700">이전 대여 이후 90일 이상 지났습니다. 지난 구성과 미해결 건을 먼저 살피고 이번에 달라진 요청만 확인하세요.</p>}
          {checks.length > 0 && <p className="rounded-lg bg-warn-bg px-2 py-1.5 font-bold text-warn-fg">
            응대 전 확인 · {checks.join(" / ")}
          </p>}
          {editing ? <PreferenceEditor initial={prefs} disabled={busy} onCancel={() => setEditing(false)} onSave={load} /> :
            <div className="rounded-lg bg-white px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <b className="text-ink">다음 대여 요청</b>
                {tradeId && <button type="button" className="tap min-h-8 font-bold text-brand-700" onClick={() => { setSaved(false); setEditing(true); }}>
                  {prefs.pickup || prefs.dropoff || prefs.note ? "수정" : "요청 기록"}
                </button>}
              </div>
              {prefs.pickup || prefs.dropoff || prefs.note ? <>
                <p>{[prefs.pickup && "수령 " + prefs.pickup, prefs.dropoff && "반납 " + prefs.dropoff].filter(Boolean).join(" · ")}</p>
                {prefs.note && <p className="whitespace-pre-wrap font-semibold text-ink">{prefs.note}</p>}
                <p className="text-xs text-ink-mute">{prefs.date} 기록 · 이번에도 같은지 확인해 주세요.</p>
              </> : <p>저장한 요청이 없습니다.</p>}
              {saved && <p role="status" className="font-semibold text-checkin-fg">저장한 내용을 확인했습니다.</p>}
            </div>}
          {record.proof && <div>
            <b>지난 증빙</b> · {record.proof.date} 대여분 {record.proof.kind} 발행 완료
            {record.proof.company && <span> · {record.proof.company}</span>}
            <p className="font-semibold text-brand-700">이번 증빙 종류와 발행처는 고객에게 다시 확인해 주세요.</p>
          </div>}
          {record.history.length === 0 && <p>이전에 반납을 완료한 대여가 없습니다.</p>}
          {record.history.map((rental, index) => (
            <Rental key={index} rental={rental} latest={index === 0} onUseKit={onUseKit} catalogNames={catalogNames} />
          ))}
        </>}
      </div>}
    </div>
  );
}

function Rental({ rental, latest, onUseKit, catalogNames }: {
  rental: PreviousRental; latest: boolean; onUseKit?: Props["onUseKit"]; catalogNames?: readonly string[];
}) {
  const main = rental.items.filter(item => !item.component);
  const parts = [...rental.items.filter(item => item.component), ...rental.parts];
  const kit = inquiryKit(rental, catalogNames ?? []);
  return <details open={latest} className="border-t border-line pt-2">
    <summary className="tap cursor-pointer font-semibold text-ink">
      {rental.checkout}{rental.return && " → " + rental.return} · 반납 완료
    </summary>
    <p className="mt-1">{line(main) || "주 장비 기록 없음"}</p>
    {parts.length > 0 && <details className="mt-1">
      <summary className="tap cursor-pointer text-brand-700">구성품 보기</summary>
      <p>{line(parts)}</p>
    </details>}
    {onUseKit && kit.length > 0 && <div className="mt-2">
      <button className="tap min-h-9 rounded-lg bg-brand-600 px-3 font-bold text-white" type="button"
        onClick={() => onUseKit(kit)}>이 장비 목록을 문의에 넣기</button>
      <p className="mt-1 text-xs">주 장비만 복사합니다. 구성품과 가용 여부는 다시 확인해 주세요.</p>
    </div>}
  </details>;
}

function PreferenceEditor({ initial, disabled, onSave, onCancel }: {
  initial: RentalPreferences; disabled: boolean; onSave: (v: RentalPreferences) => void; onCancel: () => void;
}) {
  const [prefs, setPrefs] = useState(initial);
  const [confirmed, setConfirmed] = useState(false);
  const changed = initial.pickup !== prefs.pickup || initial.dropoff !== prefs.dropoff || initial.note !== prefs.note.trim();
  function update(key: "pickup" | "dropoff" | "note", value: string) {
    setPrefs(prev => ({ ...prev, [key]: value }));
    setConfirmed(false);
  }
  return <fieldset disabled={disabled} className="min-w-0 space-y-2">
    <legend className="font-bold text-ink">고객이 다음 대여에 요청한 내용</legend>
    <div className="grid grid-cols-2 gap-2">
      {(["pickup", "dropoff"] as const).map(key => <label key={key}>
        {key === "pickup" ? "수령 방식" : "반납 방식"}
        <select value={prefs[key]} onChange={e => update(key, e.target.value)} className="block min-h-10 w-full rounded-lg border border-line bg-white px-2">
          {(key === "pickup" ? pickupOptions : dropoffOptions).map(option => <option key={option} value={option}>{option || "지정 없음"}</option>)}
        </select>
      </label>)}
    </div>
    <label className="block">다음 준비 요청
      <textarea rows={2} maxLength={180} value={prefs.note} onChange={e => update("note", e.target.value)}
        className="block w-full rounded-lg border border-line p-2" placeholder="예) 모니터는 HDMI 케이블로 준비" />
    </label>
    <p className="text-xs">연락처·주소·결제정보는 적지 마세요. 요청을 지우려면 모든 항목을 비우고 저장하세요.</p>
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
      고객이 요청한 내용과 변경 여부를 확인했습니다.
    </label>
    <div className="flex gap-2">
      <button type="button" className="tap min-h-9 rounded-lg bg-brand-600 px-3 font-bold text-white disabled:opacity-40"
        disabled={!confirmed || !changed} onClick={() => onSave(prefs)}>요청 저장</button>
      <button type="button" className="tap px-2" onClick={onCancel}>취소</button>
    </div>
  </fieldset>;
}
