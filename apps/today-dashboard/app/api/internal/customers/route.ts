import { NextRequest, NextResponse } from "next/server";
import { paymentDb, validPaymentInternalKey } from "@/lib/server/paymentLedger";

const json = (value: unknown, status = 200) => NextResponse.json(value, {
  status, headers: { "Cache-Control": "private, no-store" },
});

export async function POST(req: NextRequest) {
  try {
    if (!validPaymentInternalKey(req.headers.get("x-payment-internal-key"))) return json({}, 403);
    const body = await req.json();
    if (typeof body?.previous !== "string" || body.previous.length > 160) return json({}, 400);
    const { data, error } = await paymentDb().rpc("customer_export", { p_previous: body.previous });
    if (error || !data?.version) return json({}, 503);
    return json(data);
  } catch { return json({}, 503); }
}
