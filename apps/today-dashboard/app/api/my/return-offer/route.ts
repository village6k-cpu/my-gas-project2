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
  // Old cached clients must never be able to join or steer the delivery queue.
  if (body.request !== undefined || body.mobile !== undefined) return json({}, 410);
  try {
    const result = await getMyPageResponse(body.token);
    const { success, trade } = result.body as { success?: boolean; trade?: { tradeId: string; status: string } };
    if (!success || !trade || !/^\d{6}-\d{3,5}$/.test(trade.tradeId) || !confirmed(trade.status)) return json({}, 403);
    const db = getInventoryAuditServiceClient();
    const { data, error } = await db.rpc("return_offer_for_booking", { p_trade: trade.tradeId });
    if (error) return json({}, 503);
    if (!data) return json({ offer: null });
    const { rate, cap, min, until, state } = data;
    return json({ offer: { rate, cap, min, until, state } });
  } catch { return json({}, 503); }
}
