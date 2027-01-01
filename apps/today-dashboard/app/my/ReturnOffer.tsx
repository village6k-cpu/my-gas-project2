"use client";

import { useEffect, useState } from "react";

type Offer = { rate: number; cap: number; min: number; until: string | null; state: "preview" | "available" | "applied" | "applying" };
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
    </> : <p className="font-bold">재방문 할인 {offer.state === "applied" ? "사용 완료" : "적용 확인 중"}</p>}
  </section>;
}
