"use client";

import { useEffect, useState } from "react";

type Offer = { rate: number; cap: number; min: number; until: string | null; notice?: "optional" | "requested" | "sending" | "delivered"; state: "preview" | "available" | "applied" | "applying" };
const panel = "mb-4 rounded-xl border border-brand-100 bg-brand-50 p-4 text-sm leading-relaxed text-ink";

export function ReturnOffer({ token, kakaoUrl }: { token: string; kakaoUrl?: string }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setOffer(null);
    setFailed(false);
    fetch("/api/my/return-offer", {
      method: "POST", body: JSON.stringify({ token }), cache: "no-store", signal: controller.signal,
      headers: { "Content-Type": "application/json" }, referrerPolicy: "no-referrer",
    }).then(async response => {
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!controller.signal.aborted) setOffer(data.offer);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [token, retry]);
  if (failed) return <button type="button" className="tap mb-3 text-sm font-bold underline" onClick={() => refresh(n => n+1)}>
    재방문 혜택 다시 확인
  </button>;
  if (!offer) return null;
  const preview = offer.state === "preview";
  const cap = offer.cap.toLocaleString("ko-KR");
  return <section aria-label="내 재방문 혜택" className={panel}>
    {preview || offer.state === "available" ? <>
      <p className="text-xs font-semibold text-brand-700">{preview ? "첫 대여 혜택 미리보기" : "재방문 혜택 지급 완료"} · 1인 1회</p>
      <h2 className="my-1 text-lg font-black">다음 대여 {offer.rate}% 할인 · 최대 {cap}원</h2>
      {preview ? <p>첫 유료 대여에서 본인 확인과 반납·결제를 마치면 혜택이 자동으로 생겨요. 반납일로부터 30일간 사용할 수 있어요.</p>
        : <p className="font-bold">{offer.until?.replaceAll("-", ".")}까지 사용 가능</p>}
      <p className="mt-1 text-[13px]">다음 예약 때 결제 전에 말씀해 주세요. 다른 쿠폰과 함께 쓸 수 없어요.</p>
      {!preview && kakaoUrl && <a href={kakaoUrl} target="_blank" rel="noopener noreferrer"
        className="tap mt-3 block rounded-lg bg-[#FEE500] p-3 text-center font-bold text-[#191919]">카톡으로 재대여 문의하기</a>}
      {!preview && offer.notice === "optional" && <RequestNotice token={token} />}
      {!preview && offer.notice && offer.notice !== "optional" && <p className="mt-2 font-bold">
        {offer.notice === "delivered" ? "혜택 알림톡 발송 완료" : "혜택 알림톡 신청 완료"}
      </p>}
    </> : <p className="font-bold">재방문 할인 {offer.state === "applied" ? "사용 완료" : "적용 확인 중"}</p>}
  </section>;
}

function RequestNotice({ token }: { token: string }) {
  const [mobile, setMobile] = useState("");
  const [state,setState] = useState<"ready"|"sending"|"done"|"error">("ready");
  if (state === "done") return <p role="status" className="mt-2 font-bold">혜택 알림톡을 신청했어요.</p>;
  return <details className="mt-3">
    <summary className="tap cursor-pointer font-bold">사용 기한을 알림톡으로 받기 (선택)</summary>
    <p className="mt-2 text-xs">이미 받은 혜택의 사용 조건과 기한을 예약한 휴대폰으로 한 번 보내드려요. 알림을 받지 않아도 할인은 사용할 수 있어요.</p>
    <input type="tel" autoComplete="tel" aria-label="예약한 휴대폰 번호" placeholder="예약한 휴대폰 번호" maxLength={13}
      className="my-2 w-full rounded border p-2 text-base" value={mobile} onChange={e=>setMobile(e.target.value)}/>
    <button type="button" className="tap block w-full rounded-lg bg-[#FEE500] p-3 font-bold text-[#191919]"
      disabled={state==="sending" || !/^010\d{8}$/.test(mobile.replace(/[- ]/g,""))} onClick={async()=>{
        setState("sending");
        try {
          const res=await fetch("/api/my/return-offer",{method:"POST",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({token,request:true,mobile}),cache:"no-store",referrerPolicy:"no-referrer"});
          if(!res.ok || !(await res.json()).requested) throw new Error();
          setMobile(""); setState("done");
        } catch { setState("error"); }
      }}>{state==="sending" ? "신청 중…" : "예약한 휴대폰으로 알림톡 한 번 받기"}</button>
    {state==="error" && <p role="alert">신청 여부를 확인할 수 없어요. 예약한 번호와 내 예약 화면을 다시 확인해 주세요.</p>}
  </details>;
}
