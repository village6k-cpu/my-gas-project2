"use client";
import {useRef,useState} from "react";
import {createPortal} from "react-dom";
import {authFetch} from "@/lib/data/authFetch";
import {BookingPicker, type Booking} from "./BookingPicker";
import {BankSms} from "./BankSms";

type Deposit={id:string;at:string;amount:number;sender:string;named:boolean};
type Result={trade:string;name:string;balance:number;revision:number;ready:boolean;paid:boolean;vat?:number;invoiceRequested?:boolean;rows:Deposit[]};
const won=(n:number)=>n.toLocaleString("ko-KR")+"원";
const input="w-full rounded-xl border border-line bg-white p-2 text-base font-normal text-ink";
const button="tap rounded-xl bg-ink px-3 py-2 text-sm font-bold text-white disabled:opacity-40";
export function BankCheck({tradeId="",onSaved,onsite=false,onClose}:{tradeId?:string;onSaved?:()=>void;onsite?:boolean;onClose?:()=>void}){
  const [visible,show]=useState(!!onClose),[booking,choose]=useState<Booking>(),[sender,setSender]=useState("");
  const trade=tradeId || booking?.id || "";
  const [result,setResult]=useState<Result>(),[pick,select]=useState<Deposit>(),[note,setNote]=useState("");
  const [info,setInfo]=useState(""),[busy,setBusy]=useState(false),lock=useRef(false);
  function reset(){setInfo("");setResult(undefined);select(undefined);setNote("");}
  async function check(row?:Deposit){
    if(lock.current||!/^\d{6}-\d{3}$/.test(trade.trim()))return;
    lock.current=true;setBusy(true);setInfo("");
    try{
      const res=await authFetch("/api/follow-ups/bank",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:row?"confirm":"lookup",trade:trade.trim(),sender:sender.trim(),
          receipt:row?.id,amount:row?.amount,revision:result?.revision,note:note.trim()})});
      const data=await res.json();
      reset();
      if(!res.ok){setInfo(data.error||"원장을 다시 확인하세요.");return;}
      if(!row){setResult(data);return;}
      setInfo(data.pending?"수납을 저장했습니다. 장부 반영이 끝날 때까지 다시 연결하거나 영수 발행하지 마세요.":
        result?.vat?(result.invoiceRequested?"부가세 연결 완료. 계산서 요청에서 발행·전달 상태를 확인하세요.":"부가세 연결 완료. 계산서는 요청이 있을 때만 처리하세요."):
        data.balance===0?"완납 확인. 계산서 요청과 고객 안내를 확인하세요.":"수납을 저장했습니다. 남은 금액 "+won(data.balance));
      onSaved?.();
    }catch{reset();setInfo("응답을 확인하지 못했습니다. 다시 연결하기 전에 원장을 조회하세요.");}
    finally{lock.current=false;setBusy(false);}
  }
  const valid=/^\d{6}-\d{3}$/.test(trade.trim());
  return <>
    {!onClose && <button type="button" className="tap shrink-0 rounded-lg bg-brand-50 px-2.5 py-2 text-sm font-bold text-brand-700" onClick={()=>{reset();choose(undefined);show(true);}}>입금 확인</button>}
    {visible&&createPortal(<div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-3" onClick={e=>e.stopPropagation()}>
      <section role="dialog" aria-modal="true" aria-label="거래별 입금 확인"
        className="max-h-[88dvh] w-full max-w-md space-y-3 overflow-auto rounded-2xl bg-white p-5 text-left text-sm font-normal text-ink shadow-xl">
        <div className="flex items-center justify-between"><h2 className="text-lg font-bold">입금 확인</h2>
          <button type="button" className="tap px-2" disabled={busy} onClick={()=>{show(false);reset();setSender("");onClose?.();}}>닫기</button></div>
        {!tradeId && <BookingPicker mode="bank" booking={booking} disabled={busy}
          choose={b=>{reset();setSender("");choose(b);}}/>}
        {valid && <>
        <p className="text-xs leading-5 text-ink-soft">{tradeId && tradeId+" · "}최근 30분 은행 입금 알림을 조회합니다. 고객에게 문자가 발송되지 않습니다.</p>
        <BankSms key={trade.trim()+":"+sender.trim()} trade={trade.trim()} sender={sender.trim()}/>
        <input className={input} aria-label="고객이 알려 준 입금자명" disabled={busy} value={sender} maxLength={64}
          placeholder="입금자명이 다르면 입력 (선택)" onChange={e=>{reset();setSender(e.target.value);}}/>
        {!onsite&&<button type="button" className={button} disabled={busy||!valid} onClick={()=>void check()}>은행 원장 조회</button>}
        </>}
        {result&&<><p className="font-bold">{result.name} · {result.trade} · {result.vat?"부가세 "+won(result.vat)+" 대조":result.paid?"정산 완료":"잔액 "+won(result.balance)}</p>
          {!result.paid&&(!result.ready?<p>장부 반영 대기 또는 금액 불일치입니다. 고객에게 결제를 요청하지 마세요.</p>:
           !result.rows.length&&result.vat?<p>부가세와 일치하는 입금이 아직 없습니다. 다른 이름이면 입금자명을 입력해 다시 조회하세요. 중복 입금을 요청하지 마세요.</p>:
           !result.rows.length?<p>연결할 입금이 아직 없습니다. 입금 시각과 이름을 확인하고 다시 조회하세요. 조회되지 않아도 미수로 단정하지 마세요.</p>:
            result.rows.map(r=><label key={r.id} className="flex items-center gap-2 rounded-xl bg-paper p-3">
             <input type="radio" checked={r.id===pick?.id} disabled={busy} onChange={()=>{select(r);setNote("");}}/>
             <span>{r.sender} · <b>{won(r.amount)}</b><br/>{new Date(r.at).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})}
             {!r.named&&" · 다른 입금자"}{result.vat?" · 부가세 일치":r.amount*11===result.balance*10?" · 공급가액 일치 · 증빙·후불·분할 확인":r.amount<result.balance&&" · 부분입금"}</span></label>))}
          {pick&&<><p>카톡 원문에서 거래번호, 입금자, 입금 시각과 금액을 모두 대조하세요. 합산·중복·불일치 건은 연결하지 마세요.</p>
          <textarea className={input} maxLength={300} disabled={busy} value={note} placeholder="확인한 근거를 8자 이상 적어 주세요"
            onChange={e=>setNote(e.target.value)}/>
          <button type="button" className={button} disabled={busy||note.trim().length<8}
            onClick={()=>void check(pick)}>{result.trade}에 {result.vat?"부가세 ":""}{won(pick.amount)} 연결</button></>}
        </>}
        {info&&<p role="status" className="rounded-xl bg-paper p-3">{info}</p>}
      </section>
    </div>,document.body)}
  </>;
}
