"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/data/authFetch";
import { ChevronRight, Plus, Search, Refresh, Calendar, Doc } from "./icons";
import { ViewHeader } from "./ViewHeader";
import { BookingPicker, ChatPicker, type Booking, type ChatOption } from "./BookingPicker";
import { BankCheck } from "./BankCheck";
import { IncidentDialog, headline, isPending, isRecent, matchesCase, useIncidents, type DeskIncident } from "./IncidentView";
import { FieldQuality } from "./FieldQuality";

type Brief = {
  now:string; display:string; who:string; manager:boolean; canReview?:boolean; names:Record<string,string>;
  shift?:{staff:string; begins:string; ends:string}; issues:number; invoice:number;
  counts:Record<string,number>; week:Record<string,number>;
};
type Task = {
  id:string; v:number; title:string; detail:string; tip:string; actor:string; kind:string; phase:string;
  tid?:string; old:boolean; bank:boolean; priority:string; origin:string; due:string; at?:string;
  note:string; start:string; changed?:string; refs?:string[]; history?:{event:string;note:string;logged:string;actor:string}[];
};
type Inbox = Brief & {pageSize:number;view:string; count:number; total:number; cards:{room:string;steps:Task[]}[];
  repairs:{trade_id:string;issue_id:string;due_date:string;stage:string;note:string}[]};
const style="tap inline-flex items-center justify-center rounded-xl bg-white px-3 py-2 text-[13px] font-bold text-ink ring-1 ring-line disabled:opacity-40";
const primary="tap rounded-xl bg-ink px-3 py-2 text-[13px] font-bold text-white disabled:opacity-40";
const input="min-w-0 rounded-xl border border-line bg-white px-3 py-2 text-base text-ink";
const path="/api/follow-ups/desk";
const invoices="/follow-ups?section=invoices";
const labels:Record<string,string>={invoice:"계산서 요청 등록",start:"처리 시작",wait:"재확인 예약",decision:"대표 판단 요청",deadline_repaired:"기한 조정",resume:"직원에게 돌려보내기",handover:"다음 근무 인계",done:"처리 완료",checked:"이미 처리됨·중복 등",interim:"고객에게 안내 후 기한 변경",create:"약속 등록",shift:"근무 인계",channel:"답변 확인 필요",promise:"후속 확인",manual:"직접 등록"};
const tabs:Record<string,string>={staff:"할 일",waiting:"대기",decision:"대표 확인",legacy:"기존 미정산",archive:"이전 기록",closed:"완료"};
function stamp(value?:string) {
  if(!value) return "미정";
  return new Date(value).toLocaleString("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
}
function working(d:Brief) {
  return d.shift && Date.parse(d.shift.begins)<=Date.parse(d.now)&&Date.parse(d.now)<Date.parse(d.shift.ends);
}
function useInbox<T extends Brief>(params:string,active:boolean) {
  const [result,setData]=useState<{key:string;body:T}>(),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const seq=useRef(0);
  const load=useCallback(async()=>{
    const n=++seq.current;
    setBusy(true);
    try {
      const r=await authFetch(path+"?"+params,{cache:"no-store"});
      const body=await r.json();
      if(!r.ok||!body?.who) throw Error(r.status===403?"근무 명부에 등록된 계정으로 로그인해 주세요.":body?.error||"목록 확인 실패");
      if(n===seq.current){setData({key:params,body});setError("");}
    } catch(e) {
      if(n===seq.current) setError(e instanceof Error?e.message:"다시 불러와 주세요.");
    } finally { if(n===seq.current)setBusy(false); }
  },[params]);
  useEffect(()=>{setError("");},[params]);
  useEffect(()=>{
    if(!active)return;
    const refresh=()=>{if(!document.hidden)void load();};
    refresh();
    const handle=setInterval(refresh,60000);
    document.addEventListener("visibilitychange",refresh);
    window.addEventListener("field-quality-changed",refresh);
    return ()=>{seq.current++;clearInterval(handle);document.removeEventListener("visibilitychange",refresh);window.removeEventListener("field-quality-changed",refresh);};
  },[load,active]);
  return {data:result?.key===params?result.body:undefined,busy,error,load};
}
type Editor={action:string;task?:Task;room?:string;key:string;canSearch:boolean};
function Entry({edit,close,saved}:{edit:Editor;close:()=>void;saved:(held:boolean)=>void}){
  const {action:a,task:t}=edit;
  const [note,setNote]=useState(""),[time,setTime]=useState(""),[booking,choose]=useState<Booking>(),
    [title,setTitle]=useState(""),[selected,setChat]=useState<ChatOption>(),[all,setAll]=useState(false),
    [error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [hold,setHold]=useState(false),[link,setLink]=useState(false);
  const invoice=a==="invoice";
  const ready=invoice ? !!booking && (!!selected || hold) : !link || !!booking;
  const lock=useRef(false);
  const timed=["create","interim","wait"].includes(a);
  const merged=["done","checked"].includes(a)&&(t?.refs?.length||0)>1;
  const next=time?new Date(time+":00+09:00"):null;
  const draft=next&&a==="interim"?"기다리시게 해서 죄송합니다. "+stamp(next.toISOString())+"까지 진행 상황을 다시 알려드리겠습니다.":"";
  async function submit(){
    if(lock.current||!ready)return;
    lock.current=true;setBusy(true);setError("");
    try{
      const body={action:hold?"create":a,id:t?.id||edit.key,v:t?.v,
        next:hold?new Date(Date.now()+15*60000).toISOString():next?.toISOString(),
        room:invoice?selected?.room:edit.room,trade:booking?.id||t?.tid||"",
        title:hold?booking?.name+" · 카톡 확인 후 계산서 요청 등록":title,
        note:((merged&&all?"전체 대조 · ":"")+note.trim())};
      const r=await authFetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      const result=await r.json();
      if(!r.ok||!result?.ok)throw Error(result?.error||"최신 이력을 확인해 주세요.");
      saved(hold);
    }catch(e){setError(e instanceof Error?e.message:"처리 이력을 확인해 주세요.");}
    finally {setBusy(false);lock.current=false;}
  }
  return <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 p-2 sm:items-center">
    <form role="dialog" aria-modal="true" aria-label={labels[a]} onSubmit={e=>{e.preventDefault();void submit();}}
      className="grid max-h-[90dvh] w-full max-w-lg grid-cols-1 gap-3 overflow-y-auto overscroll-contain rounded-2xl bg-white p-4 text-sm shadow-xl">
      <h2 className="text-lg font-extrabold">{labels[a]}</h2>
      {t&&<p className="break-words font-bold">{taskName(t)}</p>}
      {a==="create" && <>
        <input className={input} placeholder="무엇을 언제까지 해 주기로 했나요?" required maxLength={150} value={title} onChange={e=>setTitle(e.target.value)}/>
        {edit.room && <p className="text-xs font-semibold text-brand-700">현재 카톡 대화에 연결됩니다.</p>}
        {edit.canSearch && <button type="button" className={style} disabled={busy} onClick={()=>{choose(undefined);setLink(!link);}}>
          {link?"예약 없이 등록":"예약 연결 (선택)"}</button>}
      </>}
      {(invoice||link) && <BookingPicker mode={invoice?"invoice":"create"} booking={booking} disabled={busy}
        choose={b=>{choose(b);setChat(undefined);setHold(false);setError("");if(invoice)setNote("");}}/>}
      {invoice && booking && (hold ? <div className="rounded-xl bg-paper p-3">
        <p>발행을 보류하고 15분 내 카톡을 확인할 후속업무를 남깁니다.</p>
        <button type="button" disabled={busy} className="mt-2 font-bold text-brand-700" onClick={()=>{setHold(false);setNote("");}}>카톡 다시 찾기</button>
      </div>:<ChatPicker key={booking.id} booking={booking} current={edit.room} selected={selected} disabled={busy}
        choose={r=>{setChat(r);setError("");if(!r)setNote("");}} hold={()=>setHold(true)}/>)}
      {ready && <>
      <p>{invoice?"고객이 요청한 내용 (6자 이상)":a==="decision"?"대표 판단이 필요한 사유와 제안을 함께 적어 주세요.":a==="checked"?"대화·원장을 확인한 근거와 기발행, 중복, 취소 등 사유를 10자 이상 적어 주세요.":a==="handover"?"진행한 조치와 남은 일, 약속한 시각을 적어 주세요. 기존 기한이 유지됩니다.":a==="interim"?"고객에게 직접 안내한 뒤 저장하세요. 자동 발송되지 않습니다.":a==="done"?"무엇을 처리했고 어떻게 확인했나요?":a==="wait"?"다음에 확인할 내용을 적어 주세요.":"진행 상황과 남은 일을 적어 주세요."}</p>
      <textarea className={input} rows={3} required minLength={a==="checked"?10:a==="decision"||a==="interim"?8:a==="done"||a==="invoice"?6:3} maxLength={550}
        aria-label="조치 내용" placeholder={invoice?"예) 대여료 계산서 요청, 카톡에 등록증 첨부":a==="done"?"예) 요청한 견적서 카톡 전달 확인":undefined} value={note} onChange={e=>setNote(e.target.value)}/>
      {timed&&<label>다음 확인 시각 (한국)<input type="datetime-local" className={input+" mt-1 w-full"} required value={time} onChange={e=>setTime(e.target.value)}/></label>}
      {timed&&<div className="flex gap-2">{[10,30,60].map(m=><button type="button" className={style} key={m}
        onClick={()=>setTime(new Date(Date.now()+(540+m)*60000).toISOString().slice(0,16))}>{m}분 후</button>)}</div>}
      {draft&&<p className="select-text rounded-xl bg-paper p-3">안내 초안 · {draft}</p>}
      {merged&&<label><input type="checkbox" required checked={all} onChange={e=>setAll(e.target.checked)}/> 묶인 원본 {t?.refs?.length}건을 전부 대조했습니다.</label>}
      {invoice && !hold && <p className="text-xs text-ink-soft">요청만 등록합니다. 계산서는 이 화면에서 발행되지 않습니다.</p>}
      </>}
      {error&&<p role="alert" className="text-attention-fg">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" className={style} disabled={busy} onClick={close}>닫기</button>
        {ready && <button disabled={busy} className={primary}>{busy?"저장 중…":hold?"확인 업무 남기기":a==="interim"?"안내 후 저장":labels[a]}</button>}</div>
    </form>
  </div>;
}

type Card = Inbox["cards"][number];
type Open = (action: string, task?: Task, room?: string) => void;
const chat = /^chat:\d{5,26}$/;

function taskName(t: Task) {
  return t.title.replace(/Hermes 결과 확인 필요/gi, "카톡 답변 확인")
    .replace(/예약 자동 대조 · (\d+)건 검토 필요/, "예약 기록 $1건 확인")
    .replace(/ · 반출반납 사진 확인 \(\d{6}-\d{3}\)$/, " · 반출·반납 사진 확인")
    .trim() || "요청 내용 확인";
}

// 같은 대화의 여러 할 일은 함께 보이되 각각의 처리 기록과 기한을 유지한다.
function internal(room: string, t: Task) {
  if (t.at || t.phase === "working" || t.origin !== "work" || t.kind === "tax_invoice") return false;
  return t.old || /^(accessory-photo|reservation-reconciliation|invoice-watch|operations):/.test(room);
}
function rank(room: string, t: Task) {
  const group = internal(room, t) ? 2 : t.old && !t.at && t.phase !== "working" ? 1 : 0;
  return group * 10 + (t.priority === "p0" ? 0 : t.priority === "urgent" ? 1 : 2);
}
export function groupCards(cards: Card[], focus: boolean) {
  if (!focus) return { main: cards, checks: [] };
  const compare = (a: Card, b: Card) => rank(a.room, a.steps[0]) - rank(b.room, b.steps[0])
    || Date.parse(a.steps[0].due) - Date.parse(b.steps[0].due);
  const main: Card[] = [], checks: Card[] = [];
  for (const c of cards) {
    const steps = [...c.steps].sort((a, b) => rank(c.room, a) - rank(c.room, b) || Date.parse(a.due) - Date.parse(b.due));
    (internal(c.room, steps[0]) ? checks : main).push({ room: c.room, steps });
  }
  return { main: main.sort(compare), checks: checks.sort(compare) };
}
function canEnter(d: Brief) {
  return d.manager || (!!working(d) && d.shift?.staff === d.who);
}
function TaskRow({ t, d, open, room }: { t: Task; d: Inbox; open: Open; room: string }) {
  const closed = t.phase === "closed", decision = d.view === "decision", legacy = d.view === "legacy";
  const invoice = t.kind === "tax_invoice";
  const allowed = !closed && d.view !== "archive" && (d.manager || (working(d) && d.who === t.actor));
  const main = decision ? "resume" : invoice ? "" : "done";
  const late = Date.parse(t.due) < Date.parse(d.now) + 60000;
  const actions = decision ? [...(main !== "done" && !invoice ? ["done"] : []), "checked"] :
    [...(t.phase === "working" ? [] : ["start"]), ...(late && !legacy ? [] : ["wait"]), "interim",
      ...(!legacy ? ["handover"] : []), ...(!d.manager ? ["decision"] : []), "checked"];
  const instructions = t.note || t.detail || t.tip;
  return <div className="space-y-3 pb-4 text-sm leading-relaxed">
    {!closed && t.old && <p className="text-warn-fg">이전 요청입니다. 연락 전에 처리 이력을 확인해 주세요.</p>}
    {instructions && instructions !== t.title && <p className="whitespace-pre-line break-words text-ink-soft">{instructions}</p>}
    {!closed && invoice && <p className="font-semibold">기존 발행 내역과 전달 여부를 먼저 확인해 주세요.
      {!d.manager && /입금|수납/.test(t.title+" "+t.detail) && " 입금 확인에서 거래별로 대조하세요."}</p>}
    <div className="flex flex-wrap items-center gap-3 font-bold text-brand-700">
      {chat.test(room) && <a href={"https://business.kakao.com/space/353491/channel/_xhPMls/chats/"+room.slice(5)}
        target="_blank" rel="noopener noreferrer">카톡 열기 ↗</a>}
      {t.tid && <a href={"/?tid="+encodeURIComponent(t.tid)}>거래 {t.tid}</a>}
      {allowed && !legacy && (invoice||t.kind==="payment_check"||t.tid) && <BankCheck key={t.tid||t.id} tradeId={t.tid}/>}
    </div>
    {allowed && <div className="flex flex-wrap items-center gap-2">
      {invoice && !decision && <a className={primary} href={invoices}>계산서 처리</a>}
      {main && <button className={primary} onClick={() => open(main,t)}>{labels[main]}</button>}
      <select aria-label="다른 처리 방법" value="" onChange={e => open(e.target.value,t)}
        className="min-h-10 max-w-[7rem] rounded-lg bg-paper px-2 text-[13px] font-semibold text-ink-soft">
        <option disabled value="">기타 처리</option>
        {actions.map(a => <option key={a} value={a}>{labels[a]}</option>)}
      </select>
    </div>}
    <details className="text-[13px] text-ink-mute">
      <summary className="cursor-pointer py-1 font-semibold">{d.names[t.actor] || "배정 전"} · 상세 내용과 이력</summary>
      <div className="mt-1 space-y-2 break-words">
        <p>{t.title}</p>
        {t.detail && instructions !== t.detail && <p className="whitespace-pre-line">{t.detail}</p>}
        {t.tip && instructions !== t.tip && t.tip !== t.detail && <p>{t.tip}</p>}
        <p>{stamp(t.start)} 접수 · {stamp(t.due)} 기한 {t.at && "· "+stamp(t.at)+" 재확인"}</p>
        <p>원본 {t.refs?.length || 1}건　{t.refs?.map(stamp).join(" / ")}</p>
        {t.history?.map((e,n) => <p key={n}>{stamp(e.logged)} · {d.names[e.actor]||"자동"} · {labels[e.event]||e.event} · {d.names[e.note]||e.note}</p>)}
      </div>
    </details>
  </div>;
}
function When({ t, d }: { t: Task; d: Inbox }) {
  if (d.view === "closed") return <span className="text-ink-mute">{stamp(t.changed)}</span>;
  const waiting = d.view === "waiting" && t.at;
  const at = waiting || t.due;
  const mins = Math.ceil((Date.parse(at) - Date.parse(d.now)) / 60000);
  const text = !waiting && mins < 0 ? stamp(at)+" 지남" : mins >= 0 && mins <= 60 ? mins+"분 후" : stamp(at);
  return <span title={stamp(at)} className={!waiting && mins <= 10 ? "text-attention-fg" : "text-ink-mute"}>{text}</span>;
}

function Conversation({ card, d, open, selected, toggle }: {
  card: Card; d: Inbox; open: Open; selected: boolean; toggle: () => void;
}) {
  const { room, steps } = card;
  const [chosen, choose] = useState("");
  const task = (selected && steps.find(t => t.id === chosen)) || steps[0];
  return <>
    <button className="tap flex min-h-16 w-full items-center gap-3 py-3 text-left" aria-expanded={selected}
      onClick={() => { choose(""); toggle(); }}>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[15px] font-bold leading-snug text-ink">{taskName(task)}
          {!selected && steps.length > 1 && <span className="ml-1.5 whitespace-nowrap text-sm text-brand-700">+{steps.length-1}</span>}
        </span>
        <span className="mt-1 flex flex-wrap gap-x-2 text-xs font-medium">
          {task.phase === "working" && <span className="text-brand-700">처리 중</span>}
          {task.kind === "tax_invoice" && !/계산서/.test(task.title) && <span>계산서</span>}
          {task.old && d.view !== "closed" && <span className="text-ink-mute">이전 요청</span>}
          <When t={task} d={d} />
        </span>
      </span>
      <ChevronRight className={"h-4 w-4 shrink-0 text-ink-mute " + (selected ? "rotate-90" : "")} />
    </button>
    {selected && <>
      <TaskRow key={task.id} t={task} d={d} open={open} room={room} />
      {steps.filter(t => t.id !== task.id).map(t =>
        <button key={t.id} onClick={() => choose(t.id)} className="flex min-h-11 w-full items-center justify-between gap-2 border-t border-line/60 py-2 text-left text-sm font-semibold">
          <span className="break-words">{taskName(t)}</span><span className="shrink-0 text-xs"><When t={t} d={d} /></span>
        </button>)}
      {chat.test(room) && d.view === "staff" && canEnter(d) && <div className="flex gap-4 border-t border-line/60 py-3 text-[13px] font-semibold text-brand-700">
        <button onClick={() => open("create",undefined,room)}>＋ 약속 추가</button>
        {!steps.some(t => t.kind === "tax_invoice") && <button onClick={() => open("invoice",undefined,room)}>＋ 계산서 등록</button>}
      </div>}
    </>}
  </>;
}

type Repair = Inbox["repairs"][number];
type Attention = { key:string; trade:string|null; incident?:DeskIncident; repairs:Repair[] };
type DeskRow = { key:string; card?:Card; alerts:Attention[] };

// 거래번호가 없는 Slack 기록은 스레드별로 유지한다. 대화방을 합치거나 다른 고객에게 연결하지 않는다.
export function deskRows(d:Inbox, search:string, incidents:DeskIncident[], page=0) {
  const focus = d.view==="staff" && !search;
  const {main, checks} = groupCards(d.cards,focus);
  const attention = new Map<string,Attention>();
  const byTrade = new Map<string,DeskRow>();
  const rows = (cards:Card[]) => cards.map(card => {
    const row:DeskRow = {key:card.room, card, alerts:[]};
    for (const t of card.steps) if (t.tid && !byTrade.has(t.tid)) byTrade.set(t.tid,row);
    return row;
  });
  const primary=rows(main), internalRows=rows(checks);
  const standalone:DeskRow[]=[];
  if (d.view==="staff") {
    const now=Date.parse(d.now);
    for (const r of d.repairs) {
      const id=r.trade_id;
      if (search && !byTrade.has(id) && ![id,r.note,r.stage].join(" ").toLowerCase().includes(search.toLowerCase())) continue;
      const group:Attention=attention.get(id) || {key:id,trade:id,repairs:[]};
      group.repairs.push(r);
      attention.set(id,group);
    }
    for (const c of d.canReview ? incidents : []) {
      if (!isPending(c)) continue;
      const id=c.trade_id || c.case_key;
      const linked=byTrade.has(id) || attention.has(id);
      if (search ? !linked && !matchesCase(c,search) :
          !linked && !isRecent(c,now) && c.status!=="처리 중" && !c.next_at) continue;
      const group:Attention=attention.get(id) || {key:id,trade:c.trade_id,repairs:[]};
      group.incident=c;
      attention.set(id,group);
    }
    for (const group of attention.values()) {
      const match=group.trade && byTrade.get(group.trade);
      if (match) match.alerts.push(group);
      else if (!page) standalone.push({key:"alert:"+group.key,alerts:[group]});
    }
  }
  // 과거 기록에 같은 품목명이 있어도 실제 반출 장비가 같다는 뜻은 아니다.
  const historical=(r:DeskRow)=>{
    const a=r.alerts[0], c=a?.incident;
    return focus && !r.card && !a.repairs.length && c?.status==="검토 전" &&
      !isRecent(c,Date.parse(d.now)) && !!c.next_at;
  };
  const next=(row:DeskRow)=>Math.min(...row.alerts.map(a=>a.incident?.next_at ? Date.parse(a.incident.next_at) : Infinity));
  const all=[...primary,...internalRows.filter(r=>r.alerts.length),...standalone];
  const unlinked=(r:DeskRow)=>focus && !r.card && !r.alerts[0].trade && !r.alerts[0].incident?.next_at;
  const priority=(r:DeskRow)=>Number.isFinite(next(r)) ? 0 :
    r.alerts.some(a=>a.repairs.length || a.incident?.status==="새 근거 확인") ? 1 : 2;
  return {
    older:standalone.filter(historical).sort((a,b)=>next(a)-next(b)),
    visible:all.filter(r=>!unlinked(r) && !historical(r)).sort((a,b)=>priority(a)-priority(b) || next(a)-next(b)),
    unlinked:all.filter(unlinked),
    checks:internalRows.filter(r=>!r.alerts.length),
  };
}

function AttentionRow({group, review}:{group:Attention;review:(c:DeskIncident)=>void}) {
  const {trade,incident:c,repairs}=group;
  return <div className="border-t border-line/60 py-2 text-sm first:border-0">
    {c && <button type="button" className="tap flex w-full items-center gap-2 py-1.5 text-left" aria-haspopup="dialog" onClick={()=>review(c)}>
      <span className="min-w-0 flex-1">
        {c.next_at && <span className="mb-1 block break-words font-bold text-attention-fg">같은 품목 다음 반출 {stamp(c.next_at)} · {c.next_item}</span>}
        <span className="line-clamp-2 break-words font-bold leading-snug text-ink">{headline(c)}</span>
        <span className="mt-1 block text-xs text-ink-mute">사건 · {c.status} · {trade || "거래 미연결"} · {stamp(c.occurred_at)}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-ink-mute" />
    </button>}
    {trade && repairs.length>0 && <>
      {repairs.map(r=><div key={r.issue_id} className="py-1">
        <p className="font-bold text-attention-fg">{r.stage} · {trade} · {r.due_date}까지</p>
        <p className="break-words">{r.note}</p>
      </div>)}
      <FieldQuality tradeId={trade} initialSection="issue" />
    </>}
  </div>;
}

export function DeskList({ d, search, open, incidents=[], review=()=>{}, page=0 }: {
  d: Inbox; search: string; open: Open; incidents?: DeskIncident[]; review?:(c:DeskIncident)=>void; page?:number;
}) {
  const [room, setRoom] = useState("");
  const { visible, checks, unlinked, older } = deskRows(d,search,incidents,page);
  const rows = (items:DeskRow[]) => items.map(({key,card,alerts}) =>
    <article key={key} className="min-w-0 px-4">
      {alerts.map(group=><AttentionRow key={group.key} group={group} review={review}/>)}
      {card && <Conversation card={card} d={d} open={open} selected={room===card.room} toggle={() => setRoom(room===card.room ? "" : card.room)} />}
    </article>);
  return <div className="min-w-0 divide-y divide-line/70 rounded-2xl bg-white shadow-sm ring-1 ring-line/60">
    {rows(visible)}
    {!visible.length && !checks.length && !unlinked.length && !older.length && <p className="p-7 text-center text-sm font-semibold text-ink-mute">
      {search ? "검색 결과가 없습니다." : d.view==="staff" ? "지금 할 일이 없습니다." : "이 목록에 업무가 없습니다."}
    </p>}
    {!!older.length && <details>
      <summary className="cursor-pointer px-4 py-4 text-sm font-semibold text-ink-soft">다음 반출 품목의 과거 기록 {older.length}건</summary>
      <div className="divide-y divide-line/70 border-t border-line/70">{rows(older)}</div>
    </details>}
    {!!unlinked.length && <details>
      <summary className="cursor-pointer px-4 py-4 text-sm font-semibold text-ink-soft">거래 미연결 · 사건 {unlinked.length}건</summary>
      <div className="divide-y divide-line/70 border-t border-line/70">{rows(unlinked)}</div>
    </details>}
    {!!checks.length && <details onToggle={e => { if (!e.currentTarget.open && checks.some(c => c.key === room)) setRoom(""); }}>
      <summary className="cursor-pointer px-4 py-4 text-sm font-semibold text-ink-soft">내부 확인 {checks.length}개</summary>
      <div className="divide-y divide-line/70 border-t border-line/70">{rows(checks)}</div>
    </details>}
  </div>;
}
function ActionRow({icon:Icon,title,hint}:{icon:typeof Search;title:string;hint:string}) {
  return <span className="flex min-h-16 items-center gap-3 py-4">
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700"><Icon className="h-5 w-5"/></span>
    <span className="flex-1"><b className="block text-base">{title}</b><span className="mt-0.5 block text-xs text-ink-mute">{hint}</span></span>
    <ChevronRight className="h-4 w-4 text-ink-faint"/>
  </span>;
}

export function ServiceDesk({ active, initial }: { active: boolean; initial:string }) {
  const [view,setView] = useState(initial), [q,setQ] = useState(""), [search,setSearch] = useState(""), [page,setPage] = useState(0);
  const [edit,setEdit] = useState<Editor>(), [notice,setNotice] = useState("");
  const [bank,showBank] = useState(false);
  const [finding,showSearch] = useState(false), [more,showMore] = useState(false);
  const params = new URLSearchParams({view,q:search,page:String(page),group:"shift"}).toString();
  const [selected,review] = useState<DeskIncident>();
  const {data:d,busy,error,load} = useInbox<Inbox>(params,active&&!edit&&!selected&&!bank);
  const ledger = useIncidents(!!(active && d?.canReview && d.view==="staff"),Math.floor((Date.parse(d?.now || "") || 0)/300000));
  function open(action:string,task?:Task,room?:string) {
    setNotice(""); showMore(false); setEdit({action,task,room,key:crypto.randomUUID(),canSearch:!!d && canEnter(d)});
  }
  function select(v:string) {
    setPage(0); setQ(""); setSearch(""); setView(v); setNotice(""); showMore(false); showSearch(false);
  }
  const nav = d?.manager ? ["staff","decision","waiting","closed"] : ["staff","waiting","closed"];
  const size = d?.pageSize || 18;
  const icon = "tap grid h-9 w-9 place-items-center rounded-full text-ink-soft hover:bg-paper";
  return <div className="min-h-screen bg-paper pb-28 text-ink">
    <header className="safe-top border-b border-line bg-white">
      <ViewHeader title="후속업무">
        <button className={icon} aria-label="업무 검색" aria-expanded={finding} onClick={() => {
          if (finding) {setQ(""); setSearch(""); setPage(0);}
          showSearch(!finding); showMore(false);
        }}><Search className="h-5 w-5" /></button>
        {d && <button className={icon} title="업무 추가 및 더보기" aria-label="업무 추가 및 더보기" aria-expanded={more} onClick={() => {showSearch(false); showMore(!more);}}>
          <Plus className={"h-5 w-5 " + (more ? "rotate-45" : "")} />
        </button>}
        <button className={icon} aria-label="새로고침" disabled={busy} onClick={() => { void load(); ledger.reload(); }}>
          <Refresh className={"h-4 w-4 " + (busy ? "animate-spin" : "")} />
        </button>
      </ViewHeader>
    </header>
    <main className="mx-auto max-w-2xl space-y-3 px-3 pt-4 sm:px-5">
      {error && <p role="alert" className="rounded-xl bg-warn-bg p-4 text-warn-fg">{error} · <a href={invoices} className="underline">계산서 보기</a></p>}
      {finding && <form onSubmit={e => {e.preventDefault();setPage(0);setSearch(q.trim());}} className="flex gap-2">
        <input className={input+" flex-1"} aria-label="현재 목록 검색" placeholder="고객명, 장비명, 업무 내용" maxLength={70} value={q} onChange={e=>setQ(e.target.value)}/>
        <button className={primary}>검색</button>
      </form>}
      {active && bank && <BankCheck onClose={()=>showBank(false)} onSaved={()=>void load()}/>}
      {d && more && <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/35 sm:items-center sm:p-4"
        onClick={e=>{if(e.target===e.currentTarget) showMore(false);}}>
        <section role="dialog" aria-modal="true" aria-label="빠른 업무" className="safe-bottom max-h-[90dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl bg-white text-sm text-ink shadow-xl sm:rounded-3xl">
          <div className="px-5 pb-5 pt-3">
            <div className="mb-1 flex items-center justify-between"><h2 className="text-lg font-extrabold">빠른 업무</h2>
              <button className="tap p-3 pr-0 font-bold text-ink-mute" onClick={()=>showMore(false)}>닫기</button></div>
            <div className="divide-y divide-line/70">
              {canEnter(d) && <button className="tap block w-full text-left" onClick={()=>{showMore(false);showBank(true);}}>
                <ActionRow icon={Search} title="입금 확인" hint="예약을 골라 은행 입금 내역 조회"/>
              </button>}
              {canEnter(d) && <button className="tap block w-full text-left" onClick={()=>open("invoice")}>
                <ActionRow icon={Doc} title="계산서 요청 등록" hint="예약과 카톡을 선택해 요청 남기기"/>
              </button>}
              <button className="tap block w-full text-left" onClick={()=>open("create")}>
                <ActionRow icon={Calendar} title="약속 등록" hint="고객에게 할 일과 알림 시각 정하기"/>
              </button>
            </div>
            {!canEnter(d) && <p className="pb-3 text-xs text-ink-mute">입금 확인과 계산서 등록은 담당 근무 시간에 열립니다.</p>}
            {d.manager && <details className="border-t border-line">
              <summary className="cursor-pointer py-4 font-semibold text-ink-soft">관리 도구</summary>
              <div className="grid grid-cols-2 gap-2 pb-4">
                <a className={style} href="/payments">전체 수납 내역</a>
                {["legacy","archive"].map(v=><button className={style} key={v} onClick={()=>select(v)}>{tabs[v]}</button>)}
                <a className={style} href="/follow-ups?section=original">원본과 자동화</a>
              </div>
            </details>}
            <details className="border-t border-line text-ink-soft">
              <summary className="cursor-pointer py-4 font-semibold">근무 정보와 최근 7일 기록</summary>
              <p>{d.display} · {d.shift ? (working(d)?"근무 중":"다음 근무")+" "+d.names[d.shift.staff]+" "+stamp(d.shift.begins)+" – "+stamp(d.shift.ends) : "근무표 확인 필요"}</p>
              <p className="mt-2">완료 {d.week.done} · 기처리 확인 {d.week.checked} · 중간 안내 {d.week.interim} · 대표 요청 {d.week.escalated}</p>
              <p>현재 기한 경과 {d.counts.overdue}건 · 자동 종료와 원본 작업대 완료 제외</p>
            </details>
          </div>
        </section>
      </div>}
      {!d && !error && <p className="py-5 text-center text-sm text-ink-mute">업무를 불러오는 중…</p>}
      {d && !error && <>
        <nav aria-label="후속업무 목록" className="flex flex-wrap items-center gap-x-3 px-1 text-sm font-bold">
          {nav.map(v => <button key={v} onClick={() => select(v)} aria-current={d.view===v?"page":undefined}
            className={"tap min-h-11 border-b-2 " + (d.view===v?"border-ink text-ink":"border-transparent text-ink-mute")}>
            {tabs[v]}{v==="decision" && d.counts.decision>0 ? " "+d.counts.decision : ""}</button>)}
          {d.canReview && <a className="tap py-3 text-ink-mute" href="/follow-ups?section=history">이력</a>}
          <a className="ml-auto inline-flex min-h-11 items-center gap-1 text-sm text-brand-700" href={invoices}>
            계산서{d.invoice>0 && " "+d.invoice}<ChevronRight className="h-3.5 w-3.5" />
          </a>
        </nav>
        {!nav.includes(d.view) && <h2 className="px-1 font-bold">{tabs[d.view]}</h2>}
        {d.view==="staff" && !d.manager && !canEnter(d) && <p className="px-1 text-[13px] text-ink-mute">
          {working(d) ? d.names[d.shift!.staff]+"님 근무 중" : "근무가 시작되면 처리할 수 있습니다."}
        </p>}
        {notice && <p role="status" className="rounded-lg bg-checkin-bg p-3 text-sm text-checkin-fg">{notice}</p>}
        {d.view==="staff" && d.canReview && ledger.err && <p role="alert" className="text-sm text-attention-fg">{ledger.err} <button className="underline" onClick={ledger.reload}>사건 다시 조회</button></p>}
        {d.view==="staff" && d.canReview && ledger.busy && !ledger.data && <p role="status" className="text-sm text-ink-mute">사건 확인 중…</p>}
        <DeskList key={params} d={d} open={open} search={search} incidents={ledger.cases} review={review} page={page} />
        {active && selected && d.canReview && <IncidentDialog current={selected} close={()=>review(undefined)}
          saved={()=>{review(undefined);setNotice("사건 처리 기록을 저장했습니다.");ledger.reload();}}/>}
        {(page>0 || d.total>size) && <div className="flex items-center justify-center gap-4 text-sm">
          <button className={style} disabled={busy||page===0} onClick={() => {setView(d.view);setPage(page-1);}}>이전</button>
          {page+1} / {Math.max(1,Math.ceil(d.total/size))}
          <button className={style} disabled={busy||(page+1)*size>=d.total} onClick={() => {setView(d.view);setPage(page+1);}}>다음</button>
        </div>}
      </>}
    </main>
    {edit && <Entry edit={edit} close={()=>setEdit(undefined)} saved={held => {
      setEdit(undefined); setNotice(held?"카톡을 확인할 후속업무를 등록했습니다.":labels[edit.action]+" 기록을 저장했습니다.");
    }} />}
  </div>;
}
