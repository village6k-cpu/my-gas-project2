"use client";
import { useState } from "react";
import { authFetch } from "@/lib/data/authFetch";

type Preview = {customer:string;source:string;start:string;remaining:number;expires:number;check:string;previous:boolean};
const input = "mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-base";
export function ReferralPanel() {
  const [mode,setMode] = useState<"new"|"use">("new");
  const [id,setId] = useState("");
  const [code,setCode] = useState("");
  const [preview,setPreview] = useState<Preview|null>(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [checked,setChecked] = useState(false);
  function clear() {setMessage("");setPreview(null);setChecked(false);}
  async function submit() {
    if (busy || (preview && !checked)) return;
    setBusy(true);
    setMessage("");
    try {
      const res = await authFetch("/api/referrals",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({mode,id:id.trim(),code:mode==="new" ? code.trim().toLowerCase() : "",
          action:preview ? "apply":"preview",check:preview?.check,expires:preview?.expires,confirmed:checked})});
      const data = await res.json();
      if (!res.ok) {clear();setMessage(data.error || "거래 내역을 다시 확인해 주세요.");return;}
      if (!preview) {setPreview(data);return;}
      clear();
      setMessage(id+" · 소개 5% 원장 확인 완료. "+(data.queued?"계약서 재생성 대기 중입니다. 최종 금액을 확인하세요.":"기존 소개 내역과 연결했습니다."));
      setId("");setCode("");
    } catch {
      clear();
      setMessage(preview ? "처리 결과가 불확실합니다. 재시도 전 소개할인 원장과 해당 계약서를 확인하세요." : "조회에 실패했습니다.");
    } finally {setBusy(false);}
  }
  return <details className="rounded-xl bg-white p-4 text-[13px] leading-relaxed text-ink shadow-card ring-1 ring-line">
    <summary className="cursor-pointer font-bold">소개 할인 5% · 코드 확인과 사용</summary>
    <fieldset disabled={busy} className="mt-3 space-y-3">
      <select className={input} aria-label="소개 할인 구분" value={mode} onChange={e=>{
        setMode(e.target.value==="use"?"use":"new");setId("");setCode("");clear();
      }}>
        <option value="new">신규 고객 첫 대여 · 소개 코드 등록</option>
        <option value="use">소개한 고객 · 남은 할인 1회 사용</option>
      </select>
      <label className="block">{mode==="new"?"신규 고객의 첫 거래번호":"소개한 고객의 할인 적용 거래번호"}
        <input className={input} value={id} autoComplete="off" placeholder="YYMMDD-NNN" onChange={e=>{setId(e.target.value);clear();}} /></label>
      {mode==="new" && <label className="block">고객이 보낸 소개 코드
        <input className={input} value={code} autoComplete="off" placeholder="코드 20자리 또는 소개 링크" onChange={e=>{
          setCode(e.target.value.trim().replace(/^https:\/\/www\.village6k\.co\.kr\/invite#v1=/,""));clear();
        }}/></label>}
      <p className="text-ink-mute">예약 또는 반출 상태의 거래만 처리합니다. 첫 대여는 1회, 소개자는 신규 고객마다 1회씩 적립되며 한 거래에는 한 번만 사용합니다.</p>
      {preview && <>
        <p className="rounded bg-paper p-3 font-bold">{id} · {preview.customer} · {preview.start}<br/>
          {mode==="new" ? "소개자 "+preview.source+(preview.previous?" · 이름으로 접수한 기록에 연결":" · 신규 고객 5% 적용 및 소개자 1회 적립") :
            "남은 할인 "+preview.remaining+"회 중 1회 사용"}</p>
        <label className="block"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)} /> 상담 내용과 대상 거래, 할인 조건 및 금액 변경을 확인했습니다.</label>
      </>}
      <button type="button" disabled={!id.trim() || (mode==="new" && !code.trim()) || (!!preview && !checked)}
        className="tap w-full rounded-lg bg-ink p-3 font-bold text-white disabled:opacity-40" onClick={submit}>
        {busy?"처리 중…":preview?"확인한 거래에 소개 할인 적용":"적용 전 조회"}</button>
    </fieldset>
    {message && <p role="status" className="mt-2 font-semibold">{message}</p>}
  </details>;
}
