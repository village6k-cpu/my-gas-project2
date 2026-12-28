import { createHmac } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/server/authCache";
import { gasPost, rateLimited } from "@/lib/server/gasPublic";
import { getVillageGasInternalKey } from "@/lib/server/gasInternalKey.mjs";
import { bookingId, prepare, ReferralIssue } from "@/lib/server/referralLedger";
import { contracts, readLedger } from "@/lib/server/referralSource";

export const maxDuration = 60;
const reply = (body:unknown,status=200) => NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
const masked = (name:string) => (name.slice(0,1) || "고객")+"*"+(name.length>2?name.slice(-1):"");

export async function POST(req:NextRequest) {
  const user = await getAuthedUser(req);
  if (!user || user.is_anonymous || !user.email_confirmed_at) return reply({error:"직원 로그인이 필요합니다."},401);
  if (rateLimited("referrals:"+user.id,30)) return reply({error:"잠시 후 다시 확인하세요."},429);
  const input = await req.json().catch(()=>null);
  if (!input || !["new","use"].includes(input.mode) || typeof input.id!=="string" || !bookingId(input.id) ||
      typeof input.code!=="string" || input.code.length>20 || !["preview","apply"].includes(input.action)) {
    return reply({error:"거래번호와 소개 코드를 확인하세요."},400);
  }
  const {mode,id,code} = input;
  let applying = false;
  try {
    const [list,ledger] = await Promise.all([contracts(),readLedger()]);
    const secret = getVillageGasInternalKey();
    const plan = prepare(mode,id,code,list,ledger,secret);
    const {entry,target} = plan;
    const sign = (expires:number) => createHmac("sha256",secret)
      .update("staff-referral-v1:"+JSON.stringify([user.id,mode,id,code,plan,expires])).digest("hex");
    if (input.action==="preview") {
      const expires = Date.now()+300000;
      return reply({expires,check:sign(expires), customer:masked(target.name),source:masked(plan.sourceName),
        start:target.start,remaining:plan.remaining,previous:!!entry.approvedName && mode==="new"});
    }
    if (input.confirmed!==true || !Number.isSafeInteger(input.expires) || input.expires<Date.now() ||
        input.check!==sign(input.expires)) return reply({error:"거래나 소개 이력이 변경됐습니다. 다시 조회해 주세요."},409);
    applying = true;
    // 기존 GAS가 잠금 안에서 첫 대여, 본인 소개, 중복과 고정 견적을 다시 검증한다.
    const result = await gasPost({action:"applyVerifiedReferralDiscount",verified:true,referredPhone:entry.to,
      referrerPhone:entry.from,firstBookingId:entry.first,referrerBookingId:entry.usedOn,referrerName:entry.approvedName
    }) as {success?:boolean;rate?:number;contractRegenPending?:string[]};
    const saved = (await readLedger()).filter(c=>c.to===entry.to);
    if (!result.success || result.rate!==5 || saved.length!==1 || saved[0].from!==entry.from ||
        saved[0].first!==entry.first || saved[0].usedOn!==entry.usedOn) throw new Error("원장 확인 필요");
    return reply({success:true,queued:!!result.contractRegenPending?.length});
  } catch (e) {
    if (e instanceof ReferralIssue) return reply({error:e.message},409);
    return reply({error:applying ? "적용 결과를 확인할 수 없습니다. 재시도 전에 소개할인 원장과 계약서를 확인하세요." :
      "원장을 조회할 수 없습니다. 잠시 후 다시 확인하세요."},502);
  }
}
