"use client";
import {useEffect, useState} from "react";
import {authFetch} from "@/lib/data/authFetch";
import {Check, ChevronRight, Search} from "./icons";

export type Booking = {id:string; name:string; last4:string; start:string; end:string; amount:number|null; deposit:string; issued:boolean};
export type ChatOption = {room:string; name:string; source:"trade"|"chat"|"history"|"current"; at?:string; day?:string};
type Mode = "bank"|"invoice"|"create";
type Matches = {bookings?:Booking[]; rooms?:ChatOption[]; registered?:boolean; issued?:boolean};
const row = "tap flex min-h-14 w-full items-center justify-between gap-2 px-3 py-3 text-left hover:bg-paper";
const panel = "overflow-hidden rounded-xl border border-line bg-white";
function displayDay(value?:string) {
  return value ? new Date(value).toLocaleDateString("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",year:"2-digit"}) : "날짜 미정";
}

function useLookup(mode:Mode|"rooms", q:string, trade?:string) {
  const [last,setLast]=useState<{key:string;data?:Matches;error?:string}>();
  const [attempt,retry]=useState(0);
  const key=JSON.stringify({mode,q:q.trim(),trade});
  const short=q.trim().length===1;
  useEffect(()=>{
    if(short) return;
    const abort=new AbortController();
    const timer=setTimeout(async()=>{
      try {
        const r=await authFetch("/api/follow-ups/reservations",{method:"POST",cache:"no-store",
          headers:{"content-type":"application/json"},body:key,signal:abort.signal});
        const data=await r.json();
        if(!r.ok || !Array.isArray(mode==="rooms"?data.rooms:data.bookings)) throw Error(data.error || "목록을 불러오지 못했습니다.");
        if(!abort.signal.aborted) setLast({key,data});
      } catch(e) {
        if(!abort.signal.aborted) setLast({key,error:e instanceof Error?e.message:"다시 검색해 주세요."});
      }
    },q.trim()?300:0);
    return ()=>{clearTimeout(timer);abort.abort();};
  },[key,attempt,short,mode,q]);
  const current=last?.key===key?last:undefined;
  const status=short?<p className="text-xs text-ink-mute">두 글자 이상 입력하세요.</p>:
    current?.error?<p role="alert" className="text-attention-fg">{current.error} <button type="button" className="font-bold underline"
      onClick={()=>{setLast(undefined);retry(n=>n+1);}}>다시 시도</button></p>:
    !current?<p role="status" className="text-sm text-ink-mute">찾는 중…</p>:null;
  return {data:current?.data,status};
}

function LookupInput({label,placeholder,q,set}:{label:string;placeholder:string;q:string;set:(s:string)=>void}){
  return <label className="flex min-w-0 items-center gap-2 rounded-xl border border-line bg-white px-3 focus-within:border-brand-600">
    <Search className="h-4 w-4 shrink-0 text-ink-mute"/>
    <input type="search" aria-label={label} placeholder={placeholder} className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none"
      maxLength={48} value={q} onKeyDown={e=>{if(e.key==="Enter") {e.preventDefault();if(!e.nativeEvent.isComposing)e.currentTarget.blur();}}}
      onChange={e=>set(e.target.value)}/>
  </label>;
}
function Summary({b}:{b:Booking}) {
  return <div className="min-w-0 flex-1">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2 font-bold">
      <span className="break-words text-[15px]">{b.name} {b.last4 && <small className="font-normal text-ink-mute">· {b.last4}</small>}</span>
      <span className="tabular-nums">{b.amount==null?"금액 미정":b.amount.toLocaleString("ko-KR")+"원"}</span>
    </div>
    <p className="mt-1 text-xs text-ink-soft">{displayDay(b.start)} 반출{b.end && displayDay(b.start)!==displayDay(b.end) && " – "+displayDay(b.end)+" 반납"}</p>
    <p className="mt-1 text-xs text-ink-mute">{b.id}{b.deposit && " · "+b.deposit}{b.issued && " · 발행완료"}</p>
  </div>;
}
export function BookingPicker({mode,booking,choose,disabled=false}:{mode:Mode;booking?:Booking;choose:(b?:Booking)=>void;disabled?:boolean}) {
  if(booking) return <div className="flex items-center gap-3 rounded-xl bg-paper px-3 py-3">
    <Summary b={booking}/><button type="button" className="tap shrink-0 p-1 text-sm font-bold text-brand-700" disabled={disabled} onClick={()=>choose()}>변경</button>
  </div>;
  return <BookingList mode={mode} choose={choose}/>;
}
function BookingList({mode,choose}:{mode:Mode;choose:(b:Booking)=>void}){
  const [q,set]=useState("");
  const {data,status}=useLookup(mode,q);
  return <div className="min-w-0 space-y-2">
    <p className="font-bold">예약 선택</p>
    <LookupInput label="예약 검색" placeholder="고객명 · 전화 끝 4자리 · 금액" q={q} set={set}/>
    {status}
    {data?.bookings && (data.bookings.length ? <>
      <p className="text-xs text-ink-mute">{q.trim()?"검색 결과":"최근 예약"} · 반출일순</p>
      <div className={panel+" max-h-[38dvh] divide-y divide-line/70 overflow-y-auto overscroll-contain"}>
        {data.bookings.map(b=><button key={b.id} type="button" className={row} onClick={()=>choose(b)}>
          <Summary b={b}/><ChevronRight className="h-4 w-4 shrink-0 text-ink-faint"/>
        </button>)}
      </div>
    </>:<p className="py-3 text-sm text-ink-soft">{mode==="bank"?"입금 확인 대상 예약이 없습니다. 이전 미정산 건은 별도로 관리합니다.":"예약을 찾지 못했습니다. 전화번호 끝 4자리로도 찾아보세요."}</p>)}
  </div>;
}

const sourceLabel={trade:"이 예약에 연결된 카톡",history:"다른 예약에서 사용",chat:"카톡 이름 일치",current:"지금 보고 있는 업무의 카톡"};
function ChatLink({room}:{room:string}) {
  return <a className="tap shrink-0 px-2 py-3 text-xs font-bold text-brand-700 underline" rel="noopener noreferrer" target="_blank"
    href={"https://business.kakao.com/space/353491/channel/_xhPMls/chats/"+room.slice(5)}>카톡 열기</a>;
}
export function ChatPicker({booking,current,selected,choose,hold,disabled}:{
  booking:Booking;current?:string;selected?:ChatOption;choose:(r?:ChatOption)=>void;hold:()=>void;disabled:boolean;
}){
  const [q,set]=useState("");
  const {data,status}=useLookup("rooms",q,booking.id);
  const options=[...(data?.rooms||[])];
  if(!q.trim() && current && !options.some(r=>r.room===current)) options.unshift({name:"현재 대화",room:current,source:"current"});
  if(booking.issued || data?.issued || data?.registered) return <p role="alert" className="rounded-xl bg-paper p-3 font-bold">
    {booking.issued || data?.issued?"이미 발행된 예약입니다.":"이미 등록된 요청입니다."} <a href="/follow-ups?section=invoices" className="text-brand-700 underline">계산서 목록 보기</a></p>;
  if(selected) return <div className="flex items-center gap-2 rounded-xl bg-brand-50 p-3">
    <Check className="h-4 w-4 shrink-0 text-brand-700"/><span className="flex-1 font-bold">{selected.name} · 카톡 선택됨</span>
    <ChatLink room={selected.room}/><button type="button" className="font-bold" disabled={disabled} onClick={()=>{choose();set("");}}>변경</button>
  </div>;
  return <div className="min-w-0 space-y-2">
    <p className="font-bold">요청을 받은 카톡 선택</p>
    <p className="text-xs leading-5 text-ink-soft">카톡을 열어 고객과 요청 내용을 확인한 뒤 해당 대화를 선택하세요.</p>
    <LookupInput label="카톡 대화 찾기" placeholder="카톡 이름으로 찾기" q={q} set={set}/>
    {status}
    {data && (options.length ? <div className={panel+" max-h-[30dvh] divide-y divide-line overflow-y-auto"}>
      {options.map(r=><div className="flex items-center pr-1" key={r.room}>
        <button type="button" className={row} onClick={()=>choose(r)}>
          <span><b>{r.name}</b><span className="mt-1 block text-xs text-ink-soft">{sourceLabel[r.source]}{r.day?" · "+displayDay(r.day)+" 반출":r.at?" · "+displayDay(r.at):""}</span></span>
          <span className="shrink-0 text-xs font-bold">선택</span>
        </button><ChatLink room={r.room}/>
      </div>)}
    </div>:<p className="text-ink-soft">연결된 카톡이 없습니다. 다른 대화 이름으로 검색해 보세요.</p>)}
    {data && <button type="button" onClick={hold} className="tap py-2 text-sm font-semibold text-ink-mute underline">맞는 카톡이 없어요</button>}
  </div>;
}
