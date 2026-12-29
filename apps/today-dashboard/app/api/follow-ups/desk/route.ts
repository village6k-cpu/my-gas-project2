import { NextRequest, NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/server/authCache";
import { getInventoryAuditServiceClient } from "@/lib/server/inventoryAuditDb";

export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: {"Cache-Control":"private, no-store"} });
const bad = () => reply({error:"입력값과 기한을 다시 확인해 주세요."},400);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function reject(code: string, message: string) {
  if (code === "42501") return reply({error:"현재 담당 근무자 또는 대표만 처리할 수 있습니다."},403);
  if (code === "40001" || code === "40P01") return reply({error:"새 기록이 들어왔습니다. 최신 내용 확인 후 다시 처리해 주세요."},409);
  if (code === "P0001" && /^[가-힣]/.test(message) && message.length < 90) return reply({error:message},422);
  return reply({error:"처리 결과를 확인할 수 없습니다. 새로고침 후 기록을 확인해 주세요."},503);
}
export async function GET(req:NextRequest) {
  const user=await getAuthedUser(req);
  if(!user) return reply({error:"로그인이 필요합니다."},401);
  const q=req.nextUrl.searchParams;
  const view=q.get("view") || "home", search=(q.get("q")||"").trim(), page=Number(q.get("page")||0);
  if(!["brief","home","staff","decision","legacy","archive","waiting","closed"].includes(view)
     ||search.length>70||!Number.isInteger(page)||page<0||page>3000) return bad();
  try {
    const {data,error}=await getInventoryAuditServiceClient().rpc("service_inbox",{
      p_actor:user.id,p_view:view,p_page:page,p_search:search,
    });
    if(error) return reject(error.code,error.message);
    return data?.who ? reply(data) : reject("","");
  } catch {return reject("","");}
}
export async function POST(req:NextRequest) {
  const user=await getAuthedUser(req);
  if(!user) return reply({error:"로그인이 필요합니다."},401);
  const b=await req.json().catch(()=>null);
  if(!b || typeof b.note!=="string"||b.note.trim().length<3||b.note.length>600||typeof b.id!=="string"||!uuid.test(b.id)) return bad();
  const next=b.next && typeof b.next==="string"?Date.parse(b.next):NaN;
  const due=Number.isFinite(next)?new Date(next).toISOString():null;
  if(["create","wait","interim"].includes(b.action) && (!due||next<Date.now()+60000)) return bad();
  try {
    const db=getInventoryAuditServiceClient();
    if(b.action==="invoice"){
      if(!/^chat:\d{5,26}$/.test(b.room||"")||!/^\d{6}-\d{3}$/.test(b.trade||"")||b.note.trim().length<6||b.note.length>550) return bad();
      const {data,error}=await db.rpc("service_invoice_request",{p_actor:user.id,p_key:b.id,p_room:b.room,p_trade:b.trade,p_detail:b.note.trim()});
      return error?reject(error.code,error.message):data?reply({ok:true,id:data}):reject("","");
    }
    if(b.action==="create") {
      if(typeof b.title!=="string"||b.title.trim().length<2||b.title.length>150||
         (b.trade && !/^\d{6}-\d{3}$/.test(b.trade)) || (b.room && !/^chat:\d{5,26}$/.test(b.room))) return bad();
      const {data,error}=await db.rpc("service_intake",{p_who:user.id,p_key:b.id,p_room:b.room||"manual:"+b.id,
        p_trade:b.trade||null,p_title:b.title.trim(),p_detail:b.note.trim(),p_due:due,p_origin:"manual"});
      return error?reject(error.code,error.message):data?reply({ok:true,id:data}):reject("","");
    }
    if(!Number.isSafeInteger(b.v)||b.v<1||!["start","wait","handover","decision","resume","done","checked","interim"].includes(b.action)) return bad();
    const {data,error}=await db.rpc("service_act",{p_actor:user.id,p_id:b.id,p_version:b.v,
      p_action:b.action,p_note:b.note.trim(),p_next:["wait","interim"].includes(b.action)?due:null});
    return error?reject(error.code,error.message):Number(data)>b.v?reply({ok:true,v:data}):reject("","");
  } catch {return reject("","");}
}
