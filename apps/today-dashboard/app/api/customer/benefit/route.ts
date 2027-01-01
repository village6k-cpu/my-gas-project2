import { NextRequest, NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/server/authCache";
import { getVillageGasInternalKey } from "@/lib/server/gasInternalKey.mjs";
import { paymentDb, refreshPaymentAccounts } from "@/lib/server/paymentLedger";

export const maxDuration = 90;
const ledger = "https://script.google.com/macros/s/AKfycbwX2V0SqRf23DCwaVojlc5YFXKTfMNLBt68edpGmCx8j0i9hkYdP_bXHKEGIcde2iS5EA/exec";
const json = (value: unknown, status = 200) => NextResponse.json(value, {
  status, headers: { "Cache-Control": "private, no-store" },
});
const uncertain = () => json({ error: "반영을 확인 중입니다. 결제하지 말고 90초 후 적용 결과를 다시 확인하세요." }, 503);

export async function POST(req: NextRequest) {
  const actor = await getAuthedUser(req);
  if (!actor) return json({ error: "로그인이 필요합니다." }, 401);
  const b = await req.json().catch(() => null);
  if (b?.confirmed !== true || typeof b.tradeId !== "string" || !/^\d{6}-\d{3,5}$/.test(b.tradeId) ||
      typeof b.customerName !== "string" || b.customerName.length > 80 || typeof b.phone !== "string" || b.phone.length > 32 ||
      !Number.isSafeInteger(b.amount) || b.amount < 50000 || !Number.isSafeInteger(b.n) || b.n < 1) {
    return json({ error: "적용할 예약과 혜택을 다시 선택하세요." }, 400);
  }
  try {
    const db = paymentDb();
    // The database locks the current customer, trade, benefit, amount and payment state.
    const { data: input, error } = await db.rpc("customer_claim", {
      p_actor: actor.id, p_trade: b.tradeId, p_name: b.customerName.trim(), p_phone: b.phone.trim(),
      p_n: b.n, p_expected: b.amount,
    });
    if (error || !input?.claim) return json({ error: "이미 처리 중이거나 예약·금액·수납 상태가 바뀌었습니다. 다시 조회하세요." }, 409);
    const response = await fetch(ledger, {
      method: "POST", cache: "no-store", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "customerBenefit", key: getVillageGasInternalKey(), input }),
      signal: AbortSignal.timeout(32000),
    });
    if (!response.ok) return uncertain();
    const result = await response.json();
    const finish = (amount: number | null) => db.rpc("customer_approve", {
      p_trade: b.tradeId, p_claim: input.claim, p_amount: amount,
    });
    if (result?.ok === false && result.unchanged === true) {
      const released = await finish(null);
      if (released.error) return uncertain();
      return json({ error: "미적용 · 기존 쿠폰, 계약서 금액과 수납 상태를 확인하세요." }, 409);
    }
    if (!result?.ok || result.trade !== b.tradeId || result.claim !== input.claim ||
        !Number.isSafeInteger(result.amount) || result.amount >= b.amount) return uncertain();
    await refreshPaymentAccounts([b.tradeId], undefined, db);
    const done = await finish(result.amount);
    return done.error || done.data !== true ? uncertain() : json({ applied: true, amount: result.amount });
  } catch { return uncertain(); }
}
