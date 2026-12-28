import { NextRequest, NextResponse } from "next/server";
import { clientIp, rateLimited } from "@/lib/server/gasPublic";
import { getMyPageResponse, isValidMyPageToken, MY_PAGE_NO_STORE_HEADERS } from "@/lib/server/myPageData";
import { personalBenefits } from "@/lib/server/referralSource";
import { confirmed, bookingId } from "@/lib/server/referralLedger";
import { repeatSelection, type PriorItem } from "@/lib/domain/rentalRepeat";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (body:unknown,status=200) => NextResponse.json(body,{status,headers:{...MY_PAGE_NO_STORE_HEADERS,"Referrer-Policy":"no-referrer"}});
async function selection(items:PriorItem[]) {
  const res = await fetch("https://www.village6k.co.kr/rental-catalog.json", {cache:"no-store",signal:AbortSignal.timeout(5000)});
  if (!res.ok) return null;
  return repeatSelection(items,await res.json());
}
export async function GET(req: NextRequest) {
  if (rateLimited("benefits:"+clientIp(req),15)) return json({success:false},429);
  const token = req.nextUrl.searchParams.get("t") || "";
  if (!isValidMyPageToken(token)) return json({success:false},400);
  try {
    const {body} = await getMyPageResponse(token);
    const data = body as {success?:boolean; trade?:{tradeId:string;status:string;items:PriorItem[]}};
    const trade = data.trade;
    if (!data.success || !trade || !bookingId(trade.tradeId) || !confirmed(trade.status)) return json({success:false},403);
    const [items,invite] = await Promise.all([
      selection(trade.items).catch(()=>null),personalBenefits(trade.tradeId).catch(()=>null),
    ]);
    return json({success:true,items,invite});
  } catch { return json({success:false},502); }
}
