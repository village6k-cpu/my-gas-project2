"use client";

import { useEffect, useId, useRef, useState } from "react";
import { isSupabase, supabase } from "@/lib/supabase/client";
import { signOut } from "./AuthGate";

type Change = {
  trade_id: string;
  revision: number;
  previous_staff: string | null;
  assigned_staff: string;
  changed_by: string | null;
  reason: string;
  source: string;
  changed_at: string;
};
type Card = {
  me: string;
  manager: boolean;
  staff: Record<string, string>;
  choices: string[];
  events: Change[];
  notices?: Record<string, { state: string; reason?: string }>;
};
type Result = Card | "unmapped" | "offline";
const clock = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

// Many cards mount together. One read per batch, without a cross-login cache.
const queue = new Map<string, Set<(card: Result) => void>>();
let timer: ReturnType<typeof setTimeout> | undefined;
function readCard(id: string, receive: (card: Result) => void) {
  if (!queue.has(id)) queue.set(id, new Set());
  queue.get(id)!.add(receive);
  if (!timer) timer = setTimeout(() => {
    timer = undefined;
    const batch = new Map(queue);
    queue.clear();
    const ids = [...batch.keys()];
    for (let i = 0; i < ids.length; i += 80) {
      const page = ids.slice(i, i + 80);
      void (async () => {
        let result: Result = "offline";
        try {
          const { data, error } = await supabase!.rpc("return_owner_cards", { p_ids: page });
          if (error?.code === "42501") result = "unmapped";
          else if (!error && data?.me && Array.isArray(data.events)) result = data as Card;
        } catch { /* Preserve a visible retry instead of displaying an unassigned trade. */ }
        for (const key of page) {
          const card = typeof result === "string" ? result :
            { ...result, events: result.events.filter(e => e.trade_id === key) };
          batch.get(key)?.forEach(fn => fn(card));
        }
      })();
    }
  }, 30);
}

const control = "tap min-h-10 rounded-lg px-3 py-2 text-[13px] font-bold";
const field = "block w-full rounded-lg bg-white px-3 py-2.5 text-[14px] text-ink ring-1 ring-line focus:ring-2 focus:ring-brand-500";

export function ReturnOwner({ tradeId, expanded }: { tradeId: string; expanded: boolean }) {
  const [value, setValue] = useState<Result | null>(null);
  const [visible, setVisible] = useState(false);
  const [form, setForm] = useState<{ revision: number; to: string; reason: string; viewer: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const panel = useId();
  const submitting = useRef(false);

  useEffect(() => {
    if (!isSupabase) return;
    let active = true, seq = 0;
    const read = () => {
      const requested = ++seq;
      readCard(tradeId, card => { if (active && requested === seq) setValue(card); });
    };
    const changed = (event: Event) => { if ((event as CustomEvent).detail === tradeId) read(); };
    read();
    window.addEventListener("village-return-saved", changed);
    window.addEventListener("focus", read);
    const poll = visible || expanded ? setInterval(() => {
      if (!document.hidden) read();
    }, 30000) : undefined;
    return () => {
      active = false;
      clearInterval(poll);
      window.removeEventListener("focus", read);
      window.removeEventListener("village-return-saved", changed);
    };
  }, [tradeId, visible, expanded, refresh]);

  if (!isSupabase) return null;
  if (!value || typeof value === "string") return (
    <div className="mx-4 ml-5 mt-3 flex items-center justify-between gap-2 rounded-lg bg-paper px-3 py-2 text-[13px] text-ink-soft" role="status">
      {value === "unmapped" ? <>반납 담당자 미등록 계정<button className={control} onClick={() => signOut()}>계정 변경</button></> :
        value === "offline" ? <>담당자 조회 실패<button className={control} onClick={() => setRefresh(n => n+1)}>다시 조회</button></> : "반납 담당자 확인 중…"}
    </div>
  );
  const card = value;
  const delivery = card.notices?.[tradeId];
  const states: Record<string, string> = {
    queued: "발송 대기", held: "보류", expired: "미발송", sending: "접수 확인 중",
    accepted: "전송 결과 확인 중", delivered: "전송 완료", failed: "전송 실패", unknown: "결과 확인 필요",
  };
  const current = card.events[0];
  const owner = current?.assigned_staff;
  const revision = current?.revision ?? 0;
  const choices = card.choices.filter(k => k !== owner && (card.manager || (owner ? owner === card.me : k === card.me)));
  const stale = form && (form.revision !== revision || form.viewer !== card.me);
  const title = owner ? "인수인계" : card.manager ? "담당자 지정" : "내가 담당";
  async function save() {
    if (!form || !supabase || submitting.current || stale || form.reason.trim().length < 2 || !form.to) return;
    submitting.current = true;
    setBusy(true); setNotice("");
    try {
      const { data, error } = await supabase.rpc("transfer_return_owner", {
        p_trade: tradeId, p_viewer: form.viewer, p_to: form.to,
        p_expected: form.revision, p_reason: form.reason.trim(),
      });
      if (error || data?.revision !== form.revision+1 || data.assigned !== form.to) {
        setNotice(error?.code === "40001" ? "담당자가 변경됐습니다. 최신 이력을 확인해 주세요." :
          "저장 결과를 확인할 수 없습니다. 이력을 확인한 후 다시 시도해 주세요.");
      } else {
        setForm(null);
        setNotice(card.staff[form.to] + " 담당으로 저장했습니다.");
      }
    } catch { setNotice("연결이 끊겼습니다. 최신 이력을 확인해 주세요."); }
    finally {
      submitting.current = false;
      setBusy(false);
      setRefresh(n=>n+1);
    }
  }

  return (
    <section aria-label="반납 담당자" className="mx-4 ml-5 mt-3 rounded-xl bg-paper px-3 py-2 ring-1 ring-line">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="text-[13px] text-ink-soft">
          반납 담당 <strong className="ml-1 text-[14px] text-ink">{owner ? card.staff[owner] : "미배정"}</strong>
          {current?.source === "shift" && <span className="ml-1 text-[12px]">검수 전</span>}
          <span className="ml-2 text-[12px] text-ink-mute">로그인 {card.staff[card.me]}</span>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" aria-expanded={visible} aria-controls={panel} className={control+" text-ink-soft"}
            onClick={() => setVisible(!visible)}>이력 {card.events.length}</button>
          {choices.length > 0 && !form && <button type="button" className={control+" bg-white text-brand-700 ring-1 ring-line"}
            onClick={() => { setNotice(""); setVisible(true); setForm({revision,viewer:card.me,to:choices.length===1?choices[0]:"",reason:""}); }}>
            {title}
          </button>}
        </div>
      </div>
      {delivery && (visible || expanded || ["expired","failed","unknown","held"].includes(delivery.state)) &&
        <p className="pt-1 text-xs font-semibold text-ink-soft" role="status">
          반납 알림톡 · {states[delivery.state] || "확인 필요"}{delivery.reason && " · " + delivery.reason}
        </p>}
      {!owner && !form && <p className="pb-1 text-xs text-ink-mute">첫 반납 검수 저장 시 직원 계정으로 자동 배정됩니다.</p>}
      {form && <div className="space-y-3 border-t border-line py-3">
        <label className="block text-xs font-bold text-ink-soft">인수할 직원
          <select className={field+" mt-1"} value={form.to} disabled={busy || !!stale}
            onChange={e=>setForm({...form,to:e.target.value})}>
            <option value="">직원 선택</option>
            {choices.map(key=><option value={key} key={key}>{card.staff[key]}</option>)}
          </select>
        </label>
        <label className="block text-xs font-bold text-ink-soft">사유와 남은 업무
          <textarea className={field+" mt-1"} rows={2} maxLength={240} disabled={busy}
            placeholder="예) 배터리 1개 미회수, 금요일 오전에 재확인"
            value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}/>
        </label>
        {stale && <div role="alert" className="text-sm text-attention-fg">담당자가 바뀌었습니다. 취소 후 이력을 확인해 주세요.</div>}
        <div className="flex justify-end gap-2">
          <button type="button" className={control} disabled={busy} onClick={()=>setForm(null)}>취소</button>
          <button type="button" className={control+" bg-brand-600 text-white disabled:opacity-40"}
            disabled={busy || !!stale || !form.to || form.reason.trim().length<2}
            onClick={save}>{busy?"저장 중…":owner?"인계 확정":"담당자 지정"}</button>
        </div>
      </div>}
      {notice && <p role="status" className="py-1 text-[13px] text-ink-soft">{notice}</p>}
      <div hidden={!visible} id={panel}>
        {card.events.length===0 && <p className="py-2 text-xs text-ink-mute">담당자 이력이 없습니다.</p>}
        {card.events.map(e=><div key={e.revision} className="space-y-1 border-t border-line py-2 text-[13px]">
          <div className="font-bold text-ink">
            {e.previous_staff && e.previous_staff!==e.assigned_staff ? card.staff[e.previous_staff]+" → " : ""}
            {card.staff[e.assigned_staff]}
          </div>
          <p className="whitespace-pre-wrap break-words text-ink-soft">{e.reason}</p>
          <p className="text-xs text-ink-mute">{clock.format(new Date(e.changed_at))} · {e.changed_by ? card.staff[e.changed_by]+" 기록" : "시스템 배정"}</p>
        </div>)}
      </div>
    </section>
  );
}
