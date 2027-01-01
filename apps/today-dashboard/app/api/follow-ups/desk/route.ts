import { NextRequest, NextResponse } from "next/server";
import { isInventoryOwner } from "@/lib/server/inventoryAuditAuth";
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
    const db = getInventoryAuditServiceClient();
    // 알림에는 식별자 하나만 전달한다. 열 때마다 현재 소속과 권한으로 다시 조회한다.
    const targets = [...q.getAll("task"), ...q.getAll("repair")];
    if (targets.length) {
      if (targets.length !== 1 || !uuid.test(targets[0])) return bad();
      const id = targets[0].toLowerCase();
      const inbox = (v:string, room="") => db.rpc("service_inbox", {
        p_actor:user.id, p_view:v, p_page:0, p_search:room,
      });
      const {data:brief,error} = await inbox("brief");
      if (error) return reject(error.code,error.message);
      if (!brief?.who) return reject("","");
      const empty={...brief,view:"staff",count:0,total:0,cards:[],repairs:[]};
      const unavailable=()=>reply({...empty,linkedState:"unavailable"});
      if (q.has("repair")) {
        const result=await inbox("staff");
        if (result.error) return reject(result.error.code,result.error.message);
        const repair=result.data?.repairs?.find((r:{issue_id:string})=>r.issue_id===id);
        return repair ? reply({...empty,repairs:[repair]}) : unavailable();
      }
      const item=await db.from("service_tasks").select("room,lane,phase,next_at").eq("id",id).maybeSingle();
      if (item.error) return reject(item.error.code,item.error.message);
      const t=item.data;
      if (!t || !(t.lane==="staff" || (t.lane==="decision" && brief.manager))) return unavailable();
      if (t.phase==="closed") return reply({...empty,linkedState:"closed"});
      if (t.next_at && Date.parse(t.next_at)>Date.parse(brief.now))
        return reply({...empty,linkedState:"waiting",nextAt:t.next_at});
      // The room lookup is a substring search. Never return a sibling step or a similar room.
      const term=t.room.slice(0,70);
      for (let i=0; i<=3000; i++) {
        const part=await db.rpc("service_inbox",{p_actor:user.id,p_view:t.lane,p_search:term,p_page:i});
        if (part.error) return reject(part.error.code,part.error.message);
        const data=part.data;
        if (data?.who!==brief.who || data.view!==t.lane) return unavailable();
        const card=data.cards.find((c:{room:string})=>c.room===t.room);
        const task=card?.steps.find((s:{id:string})=>s.id===id);
        if (task) return reply({...empty,view:t.lane,count:1,total:1,cards:[{room:t.room,steps:[task]}]});
        if (card || !data.cards.length || (i+1)*18>=data.total) break;
      }
      return unavailable();
    }
    const read = (index: number) => db.rpc("service_inbox", {
      p_actor: user.id, p_view: view, p_page: index, p_search: search,
    });
    // 직원 화면은 여러 페이지에 흩어진 고객 요청을 먼저 모은다. 과거 기록은 기존 단위로 조회한다.
    const groupSize = q.get("group") === "shift" ? 8 : 1;
    const batch = view === "staff" ? groupSize : 1;
    const start = page * batch;
    if (start > 3000) return bad();
    const { data, error } = await read(start);
    if (error) return reject(error.code,error.message);
    if (!data?.who) return reject("","");
    // brief에는 total과 cards가 없다. 목록 합치기를 실행하면 요약까지 503이 된다.
    if (view === "brief") return reply({ ...data, canReview: isInventoryOwner(user) });
    const size = 18;
    const pages = view === "home" && page === 0 && data.view === "staff" ? groupSize : batch;
    const end = Math.min(start + pages, Math.ceil(data.total / size));
    if (end <= start + 1) return reply({ ...data, canReview: isInventoryOwner(user), pageSize: size * pages });
    const rest = await Promise.all(Array.from({ length: end - start - 1 }, (_, i) => read(start + i + 1)));
    for (const part of rest) {
      if (part.error) return reject(part.error.code, part.error.message);
      if (part.data?.who !== data.who || part.data?.view !== data.view || part.data?.total !== data.total)
        return reject("40001", "");
      data.cards.push(...part.data.cards);
    }
    const rooms = new Set(data.cards.map((card: { room: string }) => card.room));
    if (rooms.size !== Math.min(size * pages, data.total - start * size)) return reject("40001", "");
    return reply({ ...data, canReview: isInventoryOwner(user), pageSize: size * pages });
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
