import { NextRequest, NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/server/authCache";
import { getInventoryAuditServiceClient } from "@/lib/server/inventoryAuditDb";

const json = (data: unknown, status = 200) => NextResponse.json(data, {
  status, headers: { "Cache-Control": "private, no-store" },
});
const valid = (id: unknown) => typeof id === "string" && /^\d{6}-\d{3,5}$/.test(id);
const unavailable = () => json({ error: "본인 확인 기록을 불러오지 못했습니다. 다시 조회해 주세요." }, 503);

async function pickup(req: NextRequest, confirm: boolean) {
  try {
    const user = await getAuthedUser(req);
    if (!user) return json({ error: "근무자 로그인이 필요합니다." }, 401);
    const body = await req.json().catch(() => null);
    if (!confirm) {
      if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > 80 || !body.ids.every(valid)) {
        return json({ error: "거래번호를 확인해 주세요." }, 400);
      }
      const result = await getInventoryAuditServiceClient().rpc("pickup_identity_cards", { p_ids: body.ids });
      return result.error || !result.data ? unavailable() : json(result.data);
    }
    if (!valid(body?.tradeId) || typeof body.revision !== "string" || !/^[a-f0-9]{64}$/.test(body.revision)
      || body.idChecked !== true || !["card", "enrollment", "not_student"].includes(body.proof)) {
      return json({ error: "신분증과 학생 여부를 확인해 주세요." }, 400);
    }
    const { data, error } = await getInventoryAuditServiceClient().rpc("confirm_pickup_identity", {
      p_actor: user.id, p_trade: body.tradeId, p_revision: body.revision,
      p_id_checked: body.idChecked, p_proof: body.proof,
    });
    if (error?.code === "42501") return json({ error: "근무자 권한을 확인해 주세요." }, 403);
    if (error && ["P0001", "P0002", "23505"].includes(error.code)) {
      return json({ error: "예약이나 확인 조건이 바뀌었습니다. 다시 조회해 주세요." }, 409);
    }
    return error || data?.status !== "verified" ? unavailable() : json(data);
  } catch {
    return unavailable();
  }
}

export const POST = (req: NextRequest) => pickup(req, false);
export const PATCH = (req: NextRequest) => pickup(req, true);
