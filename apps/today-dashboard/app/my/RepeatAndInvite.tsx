"use client";
import { useEffect, useState } from "react";
import { priorLines, type PriorItem } from "@/lib/domain/rentalRepeat";

const home = "https://www.village6k.co.kr";
type Benefits = {
  items?:string | null;
  invite?: {code:string;earned:number;used:number;remaining:number;pending:number} | null;
};
const card = "mt-4 rounded-[10px] border border-line/80 bg-white/85 p-4 text-[13px] leading-relaxed text-ink-mute shadow-card";
const action = "tap mt-3 block w-full rounded-[8px] bg-paper px-3 py-3 text-center text-sm font-bold text-ink ring-1 ring-line";

function Copy({text, label}:{text:string;label:string}) {
  const [state,setState] = useState("");
  return <>
    <button type="button" className={action} onClick={async()=>{
      try { await navigator.clipboard.writeText(text); setState("copied"); }
      catch { setState("manual"); }
    }}>{label}</button>
    <div role="status">
      {state==="copied" && <p className="mt-1">복사했어요. 카톡에 붙여넣어 주세요.</p>}
      {state==="manual" && <><p className="mt-1">아래 내용을 길게 눌러 복사해 주세요.</p>
        <textarea readOnly aria-label={label} rows={5} className="mt-2 w-full rounded border p-2" onFocus={e=>e.target.select()} value={text}/></>}
    </div>
  </>;
}

export function RepeatAndInvite({items, token, kakaoUrl}:{items:PriorItem[];token:string;kakaoUrl?:string}) {
  const [data,setData] = useState<Benefits|null>(null);
  const [reload,setReload] = useState(0);
  const [start,setStart] = useState(""), [end,setEnd] = useState("");
  const ready = (!start && !end) || (start && end && end>start);
  useEffect(()=>{
    const controller = new AbortController();
    setData(null);
    fetch("/api/my/benefits?t="+encodeURIComponent(token),{cache:"no-store",signal:controller.signal,referrerPolicy:"no-referrer"})
      .then(r=>r.ok ? r.json() : {}).then(v=>{if(!controller.signal.aborted) setData(v);})
      .catch(()=>{if(!controller.signal.aborted) setData({});});
    return ()=>controller.abort();
  },[token,reload]);
  const {lines,orphan} = priorLines(items);
  const inquiry = ["[지난 구성 재대여 문의]",...lines.map(x=>"· "+x.name+" × "+x.qty),
    ...(orphan ? ["기존 세트 구성 확인 부탁드립니다."] : []),
    "새 반출 일시: "+start.replace("T"," "),"새 반납 일시: "+end.replace("T"," "),"예약자명 / 연락처: ","예약 가능 여부와 현재 대여료를 알려주세요."].join("\n");
  const invite = data?.invite;
  return <>
    {!!lines.length && <section className={card}>
      <h2 className="mb-1 text-[15px] font-black text-ink">지난 구성으로 다시 빌리기</h2>
      <p>세트 구성품은 중복으로 담지 않아요. 새 일정을 알려주시면 재고와 금액을 확인해 드립니다.</p>
      {data?.items ? <a className={action} target="_blank" rel="noopener noreferrer"
        href={home+"/rebook#v1="+data.items}>지난 구성으로 새 견적 보기 →</a> :
        data && <p className="mt-2">전체 품목을 자동으로 연결하지 못했어요. 목록을 복사해 문의해 주세요.</p>}
      <details className="mt-3" open={!!data && !data.items || undefined}>
        <summary className="cursor-pointer font-bold text-ink">같은 구성으로 일정만 바꿔 문의하기</summary>
        <ul className="my-2">{lines.map((x,i)=><li key={i}>{x.name} × {x.qty}</li>)}</ul>
        <label className="block">새 반출 일시 (한국 시간)
          <input type="datetime-local" value={start} onChange={e=>setStart(e.target.value)} className="my-1 block w-full min-w-0 rounded-lg border border-line p-2 text-base" /></label>
        <label className="mt-1 block">새 반납 일시 (한국 시간)
          <input type="datetime-local" value={end} onChange={e=>setEnd(e.target.value)} className="my-1 block w-full min-w-0 rounded-lg border border-line p-2 text-base" /></label>
        {ready ? <Copy key={inquiry} label={start ? "장비·수량과 새 일정 복사":"전체 장비와 수량 복사"} text={inquiry} /> :
          <p role="status">새 반출 일시와 그 이후의 반납 일시를 입력해 주세요.</p>}
      </details>
      {kakaoUrl && <a href={kakaoUrl} target="_blank" rel="noopener noreferrer" className="mt-3 block text-center font-bold text-ink underline underline-offset-4">카톡으로 재대여 문의</a>}
    </section>}
    <section className={card}>
      <h2 className="mb-1 text-[15px] font-black text-ink">내 소개 할인 5%</h2>
      <p>소개받은 신규 고객은 첫 대여 1회만 5% 할인받아요. 소개한 분은 신규 고객의 첫 대여가 확정될 때마다 5% 할인이 한 번씩 쌓여요. 대여 한 건당 한 번 사용할 수 있어요.</p>
      {!data ? <p role="status" className="mt-2">소개 내역 확인 중…</p> : invite ? <>
        <dl className="my-3 grid grid-cols-3 border-y border-line py-3 text-center">
          {[["적립",invite.earned],["사용",invite.used],["남은 할인",invite.remaining]].map(([label,n])=>
            <div key={label}><dt>{label}</dt><dd className="text-base font-bold text-ink">{n}회</dd></div>)}
        </dl>
        {invite.pending>0 && <p>확인 중인 {invite.pending}건은 집계에서 제외했습니다.</p>}
        <p>연락처가 확인된 소개만 표시돼요. 이름으로만 접수한 건이나 할인 사용은 카톡으로 문의해 주세요.</p>
        <Copy label="내 소개 링크 복사" text={home+"/invite#v1="+invite.code} />
        <p className="mt-2 text-center text-xs">친구에게는 위 버튼으로 복사한 소개 링크만 보내주세요.</p>
      </> : <p className="mt-2">소개 내역을 확인할 수 없습니다. <button className="underline" onClick={()=>setReload(n=>n+1)}>다시 조회</button></p>}
    </section>
  </>;
}
