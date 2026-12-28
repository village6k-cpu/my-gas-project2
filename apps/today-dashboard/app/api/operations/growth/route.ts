import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { getAuthedUser } from "@/lib/server/authCache";
import { rateLimited } from "@/lib/server/gasPublic";
import { GROWTH_TAG, growthReport } from "@/lib/server/growthData";
import { koreaDay } from "@/lib/domain/growth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function GET(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user || user.is_anonymous || !user.email_confirmed_at)
    return json({ error: "직원 로그인이 필요합니다." }, 401);
  try {
    if (req.nextUrl.searchParams.get("refresh") === "1" && !rateLimited("growth:" + user.id, 2))
      revalidateTag(GROWTH_TAG);
    return json(await growthReport(koreaDay()));
  } catch {
    return json({ error: "계약 내역을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요." }, 502);
  }
}
