"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/data/authFetch";
import { ViewHeader } from "./ViewHeader";
import { FieldQuality } from "./FieldQuality";

type Brief = {
  now:string; display:string; who:string; manager:boolean; names:Record<string,string>;
  shift?:{staff:string; begins:string; ends:string}; issues:number; invoice:number;
  counts:Record<string,number>; week:Record<string,number>;
};
type Task = {
  id:string; v:number; title:string; detail:string; tip:string; actor:string; kind:string; phase:string;
  tid?:string; old:boolean; bank:boolean; priority:string; origin:string; due:string; at?:string;
  note:string; start:string; refs?:string[]; history?:{event:string;note:string;logged:string;actor:string}[];
};
type Inbox = Brief & {view:string; count:number; total:number; cards:{room:string;steps:Task[]}[];
  repairs:{trade_id:string;issue_id:string;due_date:string;stage:string;note:string}[]};
const style="tap inline-flex items-center justify-center rounded-xl bg-white px-3 py-2 text-[13px] font-bold text-ink ring-1 ring-line disabled:opacity-40";
const primary="tap rounded-xl bg-ink px-3 py-2 text-[13px] font-bold text-white disabled:opacity-40";
const input="min-w-0 rounded-xl border border-line bg-white px-3 py-2 text-base text-ink";
const path="/api/follow-ups/desk";
const invoices="/follow-ups?section=invoices";
const labels:Record<string,string>={invoice:"계산서 요청 등록",start:"처리 시작",wait:"재확인 예약",decision:"대표 판단 요청",bank:"입금 대조 요청",resume:"확인 후 직원에게 반환",handover:"다음 근무 인계",done:"처리 완료",checked:"기처리·오탐 대조",interim:"중간 안내 후 새 약속",create:"약속 등록",shift:"근무 인계",channel:"답변 확인 필요",promise:"후속 확인",manual:"직접 등록"};
const tabs:Record<string,string>={staff:"지금 할 일",waiting:"재확인 예정",decision:"대표 판단·입금 대조",legacy:"기존 미정산",archive:"과거 대조",closed:"완료 기록"};
function stamp(value?:string) {
  if(!value) return "미정";
  return new Date(value).toLocaleString("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
}
function working(d:Brief) {
  return d.shift && Date.parse(d.shift.begins)<=Date.parse(d.now)&&Date.parse(d.now)<Date.parse(d.shift.ends);
}
function useInbox<T extends Brief>(params:string,active:boolean) {
  const [data,setData]=useState<T>(),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const seq=useRef(0);
  const load=useCallback(async()=>{
    const n=++seq.current;
    setBusy(true);
    try {
      const r=await authFetch(path+"?"+params,{cache:"no-store"});
      const body=await r.json();
      if(!r.ok||!body?.who) throw Error(r.status===403?"근무 명부에 등록된 계정으로 로그인해 주세요.":body?.error||"목록 확인 실패");
      if(n===seq.current){setData(body);setError("");}
    } catch(e) {
      if(n===seq.current) setError(e instanceof Error?e.message:"다시 불러와 주세요.");
    } finally { if(n===seq.current)setBusy(false); }
  },[params]);
  useEffect(()=>{
    if(!active)return;
    const refresh=()=>{if(!document.hidden)void load();};
    refresh();
    const handle=setInterval(refresh,60000);
    document.addEventListener("visibilitychange",refresh);
    window.addEventListener("field-quality-changed",refresh);
    return ()=>{seq.current++;clearInterval(handle);document.removeEventListener("visibilitychange",refresh);window.removeEventListener("field-quality-changed",refresh);};
  },[load,active]);
  return {data,busy,error,load};
}
export function DeskBanner(){
  const {data:d,error}=useInbox<Brief>("view=brief",true);
  return <a href="/follow-ups" className="mx-4 mt-2 block rounded-xl bg-brand-50 px-3 py-2 text-[13px] font-bold text-brand-700 ring-1 ring-line">
    {error?"후속업무 조회 확인 필요":!d?"후속업무 열기":d.manager?"대표 판단·입금 대조 "+d.counts.decision+"건":
      "카톡·후속 "+d.counts.ready+"건 · 계산서 "+d.invoice+"건 · 고장 "+d.issues+"건"} →</a>;
}

type Editor={action:string;task?:Task;room?:string;key:string};
function Entry({edit,close,saved}:{edit:Editor;close:()=>void;saved:()=>void}){
  const {action:a,task:t}=edit;
  const [note,setNote]=useState(""),[time,setTime]=useState(""),[room,setRoom]=useState(edit.room||""),
    [title,setTitle]=useState(""),[tid,setTid]=useState(t?.tid||""),[all,setAll]=useState(false),
    [error,setError]=useState(""),[busy,setBusy]=useState(false);
  const lock=useRef(false);
  const timed=["create","interim","wait"].includes(a);
  const merged=["done","checked"].includes(a)&&(t?.refs?.length||0)>1;
  const next=time?new Date(time+":00+09:00"):null;
  const draft=next&&a==="interim"?"기다리시게 해서 죄송합니다. "+(note.trim()||"[현재 확인 상황]")+" "+stamp(next.toISOString())+"까지 진행 상황을 다시 알려드리겠습니다.":"";
  async function submit(){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError("");
    try{
      const body={action:a==="bank"?"decision":a,id:t?.id||edit.key,v:t?.v,next:next?.toISOString(),room:room.trim().replace(/^(?:.*\/chats\/)?(\d{5,26})$/,"chat:$1"),trade:tid.trim(),title,
        note:((merged&&all?"전체 대조 · ":"")+(a==="bank"?"입금 대조 요청 · ":"")+note.trim())};
      const r=await authFetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      const result=await r.json();
      if(!r.ok||!result?.ok)throw Error(result?.error||"최신 이력을 확인해 주세요.");
      saved();
    }catch(e){setError(e instanceof Error?e.message:"처리 이력을 확인해 주세요.");}
    finally {setBusy(false);lock.current=false;}
  }
  return <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 p-2 sm:items-center">
    <form role="dialog" aria-modal="true" aria-label={labels[a]} onSubmit={e=>{e.preventDefault();void submit();}}
      className="grid max-h-[90dvh] w-full max-w-lg gap-3 overflow-y-auto rounded-2xl bg-white p-5 text-sm shadow-xl">
      <h2 className="text-lg font-extrabold">{labels[a]}</h2>
      {t&&<p className="break-words font-bold">{t.title} · {t.tid} {stamp(t.due)}까지</p>}
      {(a==="create"||a==="invoice")&&<>
        {a==="create"?<input className={input} placeholder="무엇을 언제까지 해 주기로 했나요?" required maxLength={150} value={title} onChange={e=>setTitle(e.target.value)}/>:<p>작업대에 없는 요청만 등록하세요. 대화방·거래번호와 고객 요청을 확인하세요. 발행은 작업대에서 진행합니다.</p>}
        <input className={input} required={a==="invoice"} placeholder="카톡 대화방 번호 또는 주소" value={room} onChange={e=>setRoom(e.target.value)}/>
        <input className={input} required={a==="invoice"} placeholder={a==="invoice"?"거래번호 필수":"거래번호 260101-001 (있으면 입력)"} value={tid} onChange={e=>setTid(e.target.value)}/>
      </>}
      <p>{a==="bank"?"거래번호와 대조할 내용을 적어 주세요. 대표 확인 후 직원에게 돌아옵니다.":a==="decision"?"대표 판단이 필요한 사유와 제안을 함께 적어 주세요.":a==="checked"?"대화·원장을 확인한 근거와 기발행, 중복, 취소 등 사유를 10자 이상 적어 주세요.":a==="handover"?"진행한 조치와 남은 일, 약속한 시각을 적어 주세요. 기존 기한이 유지됩니다.":a==="interim"?"고객에게 직접 안내한 뒤 저장하세요. 자동 발송되지 않습니다.":"실제 조치와 확인 근거, 남은 일을 구체적으로 기록하세요."}</p>
      <textarea className={input} rows={3} required minLength={a==="checked"?10:a==="decision"||a==="interim"?8:a==="done"||a==="invoice"?6:3} maxLength={550}
        aria-label="조치 내용" value={note} onChange={e=>setNote(e.target.value)}/>
      {timed&&<label>다음 확인 시각 (한국)<input type="datetime-local" className={input+" mt-1 w-full"} required value={time} onChange={e=>setTime(e.target.value)}/></label>}
      {draft&&<p className="select-text rounded-xl bg-paper p-3">안내 초안 · {draft}</p>}
      {merged&&<label><input type="checkbox" required checked={all} onChange={e=>setAll(e.target.checked)}/> 묶인 원본 {t?.refs?.length}건을 전부 대조했습니다.</label>}
      {error&&<p role="alert" className="text-attention-fg">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" className={style} disabled={busy} onClick={close}>닫기</button>
        <button disabled={busy} className={primary}>{busy?"저장 중…":a==="interim"?"안내 후 저장":labels[a]}</button></div>
    </form>
  </div>;
}

function TaskRow({t,d,open}:{t:Task;d:Inbox;open:(a:string,t:Task)=>void}){
  const left=Math.ceil((Date.parse(t.due)-Date.parse(d.now))/60000);
  const closed=t.phase==="closed",decision=d.view==="decision",legacy=d.view==="legacy";
  const allowed=!closed && d.view!=="archive" && (d.manager || (working(d)&&d.who===t.actor));
  const actions=decision?[...(!t.bank?["resume"]:[]),...(t.kind==="tax_invoice"?[]:["done"]),"checked"]:
    [...(t.phase==="working"?[]:["start"]),...(t.kind==="tax_invoice"?[]:["done"]),"wait","interim",
     ...(!legacy?["handover"]:[]),...(!d.manager?["bank","decision"]:[]),"checked"];
  return <div className="space-y-2 border-t border-line/70 py-4 text-[13px] leading-relaxed">
    <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-ink-mute">
      <span>{d.names[t.actor]||"배정 전"} · {closed?"완료":t.phase==="working"?"처리 중":t.phase==="waiting"?"대기":"접수"}</span>
      {t.old&&<span className="rounded-md bg-warn-bg px-2 py-1 text-warn-fg">기존 건 · 내부 대조 먼저</span>}
      {!closed&&<span className={left<=10?"text-attention-fg":"text-brand-700"}>{stamp(t.due)}까지 {left<0?"· 기한 경과":left<=30?"· "+left+"분 남음":""}</span>}
      {!closed&&t.at&&<span>재확인 {stamp(t.at)}</span>}
      {t.tid&&<a href={"/?tid="+t.tid} className="underline">{t.tid}</a>}
    </div>
    <h3 className="break-words text-[15px] font-extrabold">{t.title}</h3>
    <p className="whitespace-pre-line break-words text-ink-soft">{t.detail}</p>
    {t.kind==="tax_invoice"&&!closed&&<p className="rounded-lg bg-warn-bg p-2 font-bold text-warn-fg">작업대에서 팝빌 증빙부터 확인하세요. 기발행·현금영수증·정정 건은 새로 발행하지 마세요. 발행 기록이 있으면 전달까지 대조하세요.</p>}
    {t.kind!=="tax_invoice"&&t.tip&&t.tip!==t.detail&&!closed&&<p className="break-words text-ink-soft">{t.tip}</p>}
    {t.note&&<p className="rounded-lg bg-brand-50 p-2 font-bold text-brand-700">최근 기록 · {t.note}</p>}
    <details className="text-ink-mute">
      <summary className="cursor-pointer font-semibold">{stamp(t.start)} 접수 · 원본 {t.refs?.length||1}건과 처리 이력</summary>
      <p>{t.refs?.map(stamp).join(" / ")}</p>
      {t.history?.map((e,n)=><p className="mt-1 break-words" key={n}>{stamp(e.logged)} · {d.names[e.actor]||"자동"} · {labels[e.event]||e.event} · {d.names[e.note]||e.note}</p>)}
    </details>
    {allowed&&<div className="flex flex-wrap gap-2 pt-1">
      {t.kind==="tax_invoice"&&!decision&&<a className={primary} href={invoices}>계산서 발행 작업대</a>}
      {(t.bank||t.note.startsWith("입금 대조"))&&d.manager&&<a className={primary} href="/payments">수납 원장 대조</a>}
      {actions.map(a=><button className={a==="done"||a==="resume"?primary:style} key={a} onClick={()=>open(a,t)}>{labels[a]}</button>)}
    </div>}
  </div>;
}

export function ServiceDesk({active}:{active:boolean}){
  const [view,setView]=useState("home"),[q,setQ]=useState(""),[search,setSearch]=useState(""),[page,setPage]=useState(0);
  const [edit,setEdit]=useState<Editor>(),[notice,setNotice]=useState("");
  const params=new URLSearchParams({view,q:search,page:String(page)}).toString();
  const {data:d,busy,error,load}=useInbox<Inbox>(params,active&&!edit);
  function open(action:string,task?:Task,room?:string){setNotice("");setEdit({action,task,room,key:crypto.randomUUID()});}
  const select=(v:string)=>{setPage(0);setQ("");setSearch("");setView(v);setNotice("");};
  return <div className="min-h-screen bg-paper pb-28 text-ink">
    <header className="safe-top border-b border-line bg-white">
      <ViewHeader title="후속업무"><button className={style} disabled={busy} onClick={()=>void load()}>새로고침</button>
      {d&&<button className={primary} onClick={()=>open("create")}>+ 약속 등록</button>}</ViewHeader>
    </header>
    <main className="mx-auto grid max-w-4xl gap-3 p-3 lg:p-5">
      {error&&<p role="alert" className="rounded-xl bg-warn-bg p-4 text-warn-fg">{error} · <a href={invoices} className="underline">계산서 작업대</a></p>}
      {!d&&!error&&<p>후속업무를 불러오고 있습니다…</p>}
      {d&&!error&&<>
        <section className="space-y-3 rounded-2xl bg-ink p-5 text-white">
          <p className="text-xs font-semibold opacity-80">{d.display} · {d.shift?(working(d)?"근무 중":"다음 근무")+" "+d.names[d.shift.staff]+" "+stamp(d.shift.begins)+" – "+stamp(d.shift.ends):"근무표 확인 필요"}</p>
          <h1 className="text-xl font-extrabold">{tabs[d.view]} <span className="opacity-80">{d.total}개 대화 · {d.count}건</span></h1>
          <p className="text-sm leading-relaxed">{d.manager?"입금 대조와 예외 판단이 끝나면 직원에게 반환해 주세요.":"카톡 원문부터 확인하세요. 계산서는 근무 중 발행과 전달을 확인하고, 입금 대조만 대표에게 요청하세요. 퇴근 전 미완료 건은 재확인 시각 또는 인계 기록을 남기세요."}</p>
          <div className="flex flex-wrap gap-2">
            <a className={style} href={invoices}>계산서 작업대 · 지금 {d.invoice}건</a>
            {(d.manager||working(d)&&d.shift?.staff===d.who)&&<button className={style} onClick={()=>open("invoice")}>+ 계산서 요청</button>}
            {d.manager&&<><a href="/payments" className={style}>입금 대조</a><a className={style} href="/follow-ups?section=original">원본·자동화 점검</a></>}
          </div>
        </section>
        <nav className="flex flex-wrap gap-2 py-1">{Object.entries(tabs).filter(([v])=>d.manager||["staff","waiting","closed"].includes(v)).map(([v,label])=>
          <button key={v} className={d.view===v?primary:style} onClick={()=>select(v)}>{label} {d.counts[v==="staff"?"ready":v]}</button>)}</nav>
        {d.view==="staff"&&<>
          {!working(d)&&<p className="text-sm font-bold text-ink-mute">근무 시간 전입니다. 다음 근무 시작 시 자동 배정됩니다.</p>}
          {d.repairs.map(i=><div key={i.issue_id} className="rounded-xl bg-warn-bg p-3 text-sm font-bold">
            고장 후속 · {i.trade_id} · {i.due_date} 재확인 · {i.note}
            <FieldQuality tradeId={i.trade_id} initialSection="issue"/></div>)}
        </>}
        <form onSubmit={e=>{e.preventDefault();setPage(0);setSearch(q.trim());}} className="flex gap-2">
          <input className={input+" flex-1"} placeholder="현재 목록에서 고객·거래·대화방 검색" maxLength={70} value={q} onChange={e=>setQ(e.target.value)}/>
          <button className={style}>검색</button>
        </form>
        {notice&&<p role="status" className="rounded-lg bg-checkin-bg p-3 text-checkin-fg">{notice}</p>}
        {!busy&&!d.cards.length&&<p className="rounded-2xl bg-white p-8 text-center text-sm font-bold">이 목록에 남은 업무가 없습니다.</p>}
        {d.cards.map(c=><article key={c.room} className="min-w-0 rounded-2xl bg-white px-4 shadow-sm ring-1 ring-line/70">
          <div className="flex flex-wrap items-center justify-between gap-2 py-3">
            <b className="text-sm">{c.steps.length}건 · {c.room.startsWith("manual:")?"직접 등록":c.room}</b>
            {/^chat:\d+$/.test(c.room)&&<div className="flex flex-wrap gap-2">
              {(d.manager||working(d)&&d.shift?.staff===d.who)&&!c.steps.some(t=>t.kind==="tax_invoice")&&d.view==="staff"&&<button className={style} onClick={()=>open("invoice",undefined,c.room)}>계산서 등록</button>}
              <button className={style} onClick={()=>open("create",undefined,c.room)}>약속 추가</button>
              <a className={primary} href={"https://business.kakao.com/space/353491/channel/_xhPMls/chats/"+c.room.slice(5)} target="_blank" rel="noopener noreferrer">카톡 열기 ↗</a>
            </div>}
          </div>
          {c.steps.map(t=><TaskRow key={t.id} t={t} d={d} open={open}/>)}
        </article>)}
        {(page>0||d.total>18)&&<div className="flex items-center justify-center gap-4 text-sm">
          <button className={style} disabled={busy||page===0} onClick={()=>setPage(page-1)}>이전</button>{page+1} / {Math.max(1,Math.ceil(d.total/18))}
          <button className={style} disabled={busy||(page+1)*18>=d.total} onClick={()=>setPage(page+1)}>다음</button></div>}
        <details className="rounded-xl bg-white p-3 text-sm text-ink-soft">
          <summary className="cursor-pointer font-bold">최근 7일 처리 기록</summary>
          <p className="mt-2">처리 완료 {d.week.done} · 기처리 대조 {d.week.checked} · 중간 안내 {d.week.interim} · 대표 요청 {d.week.escalated}</p>
          <p>현재 직원 업무 중 기한 경과 {d.counts.overdue}건 · 자동 종료와 원본 작업대 완료는 위 수치에서 제외</p>
        </details>
      </>}
    </main>
    {edit&&<Entry edit={edit} close={()=>setEdit(undefined)} saved={()=>{setEdit(undefined);setNotice(labels[edit.action]+" 기록을 저장했습니다.");}}/>}
  </div>;
}
