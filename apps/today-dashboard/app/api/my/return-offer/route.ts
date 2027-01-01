import { NextRequest, NextResponse } from "next/server";
import { clientIp, rateLimited } from "@/lib/server/gasPublic";
import { getMyPageResponse, isValidMyPageToken, MY_PAGE_NO_STORE_HEADERS } from "@/lib/server/myPageData";
import { confirmed } from "@/lib/server/referralLedger";
import { getInventoryAuditServiceClient } from "@/lib/server/inventoryAuditDb";

export const dynamic = "force-dynamic";
const json = (data: unknown, status = 200) => NextResponse.json(data, {
  status, headers: { ...MY_PAGE_NO_STORE_HEADERS, "Referrer-Policy": "no-referrer" },
});

// The caller cannot supply a customer, trade ID or price. Use the
// same GAS-verified booking context as the reservation page.
export async function POST(req: NextRequest) {
  if (rateLimited("return-offer:" + clientIp(req), 20)) return json({}, 429);
  const body = await req.json().catch(() => null);
  if (typeof body?.token !== "string" || !isValidMyPageToken(body.token)) return json({}, 400);
  try {
    const result = await getMyPageResponse(body.token);
    const { success, trade } = result.body as { success?: boolean; trade?: { tradeId: string; status: string } };
    if (!success || !trade || !/^\d{6}-\d{3,5}$/.test(trade.tradeId) || !confirmed(trade.status)) return json({}, 403);
    const db = getInventoryAuditServiceClient();
    if (body.request === true) {
      const mobile = typeof body.mobile === "string" ? body.mobile.replace(/[- ]/g, "") : "";
      if (!/^010\d{8}$/.test(mobile) || !/^\d{6}-\d{3}$/.test(trade.tradeId)) return json({}, 400);
      const { data, error } = await db.rpc("request_return_offer", { p_trade: trade.tradeId, p_mobile: mobile });
      if (error) return json({}, 503);
      return data === true ? json({ requested: true }) : json({}, 409);
    }
    const { data, error } = await db.rpc("return_offer_for_booking", { p_trade: trade.tradeId });
    if (error) return json({}, 503);
    if (!data) return json({ offer: null });
    const { rate, cap, min, until, state } = data;
    const notice = state === "available" && /^(optional|requested|sending|delivered)$/.test(data.notice) &&
      /^\d{6}-\d{3}$/.test(trade.tradeId)
      ? data.notice : undefined;
    return json({ offer: { rate, cap, min, until, state, notice } });
  } catch { return json({}, 503); }
}
