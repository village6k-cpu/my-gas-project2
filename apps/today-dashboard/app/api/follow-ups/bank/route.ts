import { NextRequest, NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/server/authCache";
import { serviceAccess } from "@/lib/server/serviceAccess";
import { paymentDb, paymentLedgerEnabled, projectPaymentBalances, refreshPaymentAccounts, paymentBalances } from "@/lib/server/paymentLedger";

export const dynamic = "force-dynamic";
export const maxDuration = 90;
const reply = (body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const bad = ()=>reply({error:"거래번호와 입금 확인 근거를 다시 확인해 주세요."},400);

export async function POST(req:NextRequest) {
  const user=await getAuthedUser(req);
  if(!user)return reply({error:"로그인이 필요합니다."},401);
  const access=await serviceAccess(user.id);
  if(!access?.manager&&!access?.onDuty)return reply({error:"근무 중인 직원과 대표만 확인할 수 있습니다."},403);
  if(!paymentLedgerEnabled())return reply({error:"현재 수납 원장을 조회할 수 없습니다."},503);
  const b=await req.json().catch(()=>null);
  if(!b||!["lookup","confirm","sms"].includes(b.action)||typeof b.trade!=="string"||!/^\d{6}-\d{3}$/.test(b.trade)||
    typeof b.sender!=="string"||b.sender.length>64)return bad();
  const confirm=b.action==="confirm";
  if(confirm&&(typeof b.receipt!=="string"||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(b.receipt)||
    !Number.isSafeInteger(b.revision)||b.revision<1||!Number.isSafeInteger(b.amount)||b.amount<1||
    typeof b.note!=="string"||b.note.trim().length<8||b.note.length>300))return bad();
  const db=paymentDb();
  // Polling must never touch GAS, run a sweep or accept a receipt mutation.
  if(b.action==="sms"){
    try{
      const {data,error}=await db.rpc("service_bank_sms",{p_actor:user.id,p_trade:b.trade,p_sender:b.sender.trim()});
      if(error?.code==="42501")return reply({error:"근무 중인 직원과 대표만 확인할 수 있습니다."},403);
      if(error)throw error;
      if(data?.trade!==b.trade)return reply({error:"이 거래는 현장 문자 조회 대상이 아닙니다."},404);
      return reply(data);
    }catch{return reply({error:"문자를 조회할 수 없습니다. 미입금으로 판단하지 마세요."},503);}
  }
  const params={p_actor:user.id,p_trade:b.trade,p_sender:b.sender.trim(),
    p_receipt:confirm?b.receipt:null,p_revision:confirm?b.revision:null,p_amount:confirm?b.amount:null,p_note:confirm?b.note.trim():null};
  let committed=false;
  try{
    // Establish trade scope before any refresh. Recheck the session and revision inside the mutation.
    const preview=await db.rpc("service_bank_staff",{...params,p_receipt:null,p_revision:null,p_amount:null,p_note:null});
    if(preview.error||!preview.data?.trade)return reply({error:"신규 대조 대상과 근무 권한을 확인하세요."},403);
    await refreshPaymentAccounts([b.trade],undefined,db);
    const {data,error}=await db.rpc("service_bank_staff",params);
    if(error||!data)return reply({error:"입금 또는 거래 상태가 변경됐습니다. 원장을 다시 조회하세요."},409);
    if(!confirm)return reply(data);
    if(data.ok!==true||data.trade!==b.trade)throw new Error("allocation");
    committed=true;
    const warnings=await projectPaymentBalances([b.trade],db);
    const current=(await paymentBalances([b.trade],db))[0];
    const pending=!!warnings.length||!current||current.needs_projection||current.review_required;
    if(!pending)await db.rpc("service_bank_sweep",{p_auto:false});
    return reply({ok:true,pending,balance:current?.balance});
  } catch {
    return committed?reply({ok:true,pending:true}):reply({error:"대조 결과를 확인할 수 없습니다. 재연결 전에 원장부터 확인하세요."},503);
  }
}
