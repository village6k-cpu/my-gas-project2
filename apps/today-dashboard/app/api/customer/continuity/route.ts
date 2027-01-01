import { NextRequest, NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/server/authCache";
import { getInventoryAuditServiceClient } from "@/lib/server/inventoryAuditDb";
import { pickupOptions, dropoffOptions } from "@/lib/domain/customerContinuity";

const json = (data: unknown, status = 200) => NextResponse.json(data, {
  status, headers: { "Cache-Control": "private, no-store" },
});
const unavailable = () => json({ error: "대여 기록을 확인하지 못했습니다. 다시 조회해 주세요." }, 503);
const denied = () => json({ error: "현재 근무 명부에 등록된 직원만 볼 수 있습니다." }, 403);

// POST keeps the full phone and name out of query strings. Only PATCH can change a note.
async function continuity(req: NextRequest, save: boolean) {
  try {
    const user = await getAuthedUser(req);
    if (!user) return json({ error: "로그인이 필요합니다." }, 401);
    const body = await req.json().catch(() => null);
    if (typeof body?.customerName !== "string" || body.customerName.length > 80 ||
        typeof body.phone !== "string" || body.phone.length > 32 ||
        ((save || body.tradeId !== undefined) &&
          (typeof body.tradeId !== "string" || !/^[0-9]{6}-[0-9]{3,5}$/.test(body.tradeId)))) {
      return json({ error: "예약자명과 연락처, 거래번호를 확인해 주세요." }, 400);
    }
    let change = null;
    if (save) {
      const c = body.change;
      if (c?.confirmed !== true || !Number.isSafeInteger(c.revision) || c.revision < 0 ||
          !pickupOptions.includes(c.pickup) || !dropoffOptions.includes(c.dropoff) ||
          typeof c.note !== "string" || c.note.length > 180 ||
          /@|[0-9](?:[\s.()-]*[0-9]){7}|https?:\/\//i.test(c.note)) {
        return json({ error: "고객이 요청한 대여 관련 내용만 남겨 주세요. 연락처·이메일·링크는 저장할 수 없습니다." }, 400);
      }
      change = { revision: c.revision, pickup: c.pickup, dropoff: c.dropoff, note: c.note.trim(), confirmed: true };
    }
    // The RPC checks both active return_staff and dashboard_members on every read and save.
    const db = getInventoryAuditServiceClient();
    const customer = { p_actor: user.id, p_trade: body.tradeId ?? null, p_name: body.customerName.trim(), p_phone: body.phone.trim() };
    const [{ data, error }, card] = await Promise.all([
      db.rpc("customer_continuity", { ...customer, p_change: change }),
      db.rpc("customer_card", customer),
    ]);
    if (error?.code === "42501") return denied();
    if (error?.code === "40001") return json({ error: "다른 직원이 요청을 수정했습니다. 다시 조회한 뒤 확인해 주세요." }, 409);
    if (error || !data?.status) return unavailable();
    if (change && (data.status !== "ok" || data.preferences?.revision !== change.revision + 1 ||
        data.preferences.pickup !== change.pickup || data.preferences.dropoff !== change.dropoff ||
        data.preferences.note !== change.note)) {
      return json({ error: "예약자 정보가 바뀌어 저장을 확인할 수 없습니다. 다시 조회해 주세요." }, 409);
    }
    const show = data.status === "ok" || data.status === "none";
    return json({ ...data, ...(show ? { membership: card.error ? { failed: true } : card.data } : {}) });
  } catch {
    return unavailable();
  }
}

export const POST = (req: NextRequest) => continuity(req, false);
export const PATCH = (req: NextRequest) => continuity(req, true);
