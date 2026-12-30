import { NextRequest, NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/server/authCache";
import { getInventoryAuditServiceClient } from "@/lib/server/inventoryAuditDb";
import { serviceAccess } from "@/lib/server/serviceAccess";

type Db = ReturnType<typeof getInventoryAuditServiceClient>;
type Room = { room:string; name:string; source:"trade"|"history"|"chat"; at:string; day?:string };
const reply = (body: unknown, status=200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});
const validId = /^\d{6}-\d{3}$/;
const validRoom = /^chat:\d{5,26}$/;
const fields = "trade_id,customer_name,customer_phone,checkout_at,return_at,amount,deposit_status,issue_status";
const selectable = (db: Db) => db.from("trades").select(fields).not("contract_status","in",'("취소","계약누락","")');
const tail = (phone: string|null) => (phone||"").replace(/\D/g,"").slice(-4);
const rows = <T,>(result: {data:T[]|null;error:unknown}):T[] => {
  if (result.error || !result.data) throw new Error("lookup");
  return result.data;
};

// PostgREST의 or 식에는 허용한 문자와 검증한 정수만 끼워 넣는다.
function filters(query:string) {
  const name = query.replace(/[^가-힣ㄱ-ㅎㅏ-ㅣa-zA-Z0-9 ]/g,"").trim();
  const digits = query.replace(/[,₩원\s]/g,"");
  const parts: string[] = [];
  if(name.length>=2) parts.push("customer_name.ilike.*"+name+"*");
  if(/^\d{4}$/.test(digits)) parts.push("customer_phone.like.*"+digits);
  if(/^\d{2,10}$/.test(digits) && Number(digits)<=2147483647) parts.push("amount.eq."+Number(digits));
  if(validId.test(query)) parts.push("trade_id.eq."+query);
  return parts.join(",");
}

async function roomsFor(db: Db, trade:string, query:string) {
  const booking = rows(await selectable(db).eq("trade_id",trade))[0];
  if(!booking) return reply({error:"예약이 변경됐습니다. 다시 선택해 주세요."},409);
  const name = String(booking.customer_name || "");
  const matches = new Map<string, Room>();
  function add(row:Room) {
    if(validRoom.test(row.room) && !matches.has(row.room)) matches.set(row.room,row);
  }
  const exact = rows(await db.from("service_tasks").select("room,touched,kind,phase")
    .eq("trade_id",trade).order("touched",{ascending:false}).limit(100));
  const registered = exact.some(t => t.kind==="tax_invoice" && t.phase!=="closed");
  if(!query) for(const t of exact) add({room:t.room,at:t.touched,source:"trade",name});
  const term = query || name;
  if(term.length >= 2) {
    const history = selectable(db).neq("trade_id",trade).order("checkout_at",{ascending:false}).limit(24);
    const other = rows(await (query ? history.ilike("customer_name","%"+term+"%") : history.eq("customer_name",term)));
    const byId = new Map(other.map(t => [t.trade_id,t]));
    if(other.length) {
      const tasks = rows(await db.from("service_tasks").select("trade_id,room,touched")
        .in("trade_id",[...byId.keys()]).like("room","chat:%").order("touched",{ascending:false}).limit(100));
      for (const t of tasks) {
        const source=byId.get(t.trade_id);
        if(source) add({room:t.room,name:source.customer_name,at:t.touched,day:source.checkout_at,source:"history"});
      }
    }
    const chats = db.schema("public").from("ai_follow_up_items")
      .select("room_key,customer_name,updated_at").like("room_key","chat:%").order("updated_at",{ascending:false}).limit(60);
    for(const t of rows(await (query ? chats.ilike("customer_name","%"+term+"%") : chats.eq("customer_name",term)))) {
      add({room:t.room_key,name:t.customer_name,at:t.updated_at,source:"chat"});
    }
  }
  return reply({rooms:[...matches.values()].slice(0,12), registered, issued:booking.issue_status==="발행완료"});
}

export async function POST(req:NextRequest) {
  const user=await getAuthedUser(req);
  if(!user) return reply({error:"로그인이 필요합니다."},401);
  const access=await serviceAccess(user.id);
  if(!access?.manager && !access?.onDuty) return reply({error:"근무 중인 직원과 대표만 예약을 검색할 수 있습니다."},403);
  const b=await req.json().catch(()=>null);
  if(!b || !["rooms","bank","invoice","create"].includes(b.mode) || typeof b.q!=="string" || b.q.length>48)
    return reply({error:"검색어를 확인해 주세요."},400);
  const query=b.q.trim();
  if(query && (query.length<2 || !filters(query))) return reply({error:"이름 두 글자 이상 또는 금액을 입력하세요."},400);
  try {
    const db=getInventoryAuditServiceClient();
    if(b.mode==="rooms") {
      if(typeof b.trade!=="string" || !validId.test(b.trade) || /[%_*]/.test(query))
        return reply({error:"예약과 대화 이름을 확인하세요."},400);
      return await roomsFor(db,b.trade,query);
    }
    let list=selectable(db);
    if(b.mode==="bank") {
      // 은행 조회 RPC의 전환일과 기존 미정산 보호를 그대로 적용한다.
      const policy=rows(await db.from("service_policy").select("settlement_cutover").limit(1))[0];
      list=list.gt("return_at",policy.settlement_cutover);
    }
    if(query) list=list.or(filters(query));
    else list=list.lte("checkout_at",new Date(Date.now()+86400000).toISOString());
    const recent=rows(await list.order("checkout_at",{ascending:false,nullsFirst:false})
      .order("trade_id",{ascending:false}).limit(25));
    const excluded=new Set<string>();
    if(b.mode==="bank" && recent.length) {
      for(const row of rows(await db.from("service_legacy_settlements").select("trade_id")
        .in("trade_id",recent.map(t=>t.trade_id)))) excluded.add(row.trade_id);
    }
    return reply({bookings:recent.filter(t=>validId.test(t.trade_id) && !excluded.has(t.trade_id))
      .slice(0,16).map(t=>({id:t.trade_id,name:t.customer_name || "고객명 미등록",last4:tail(t.customer_phone),
        start:t.checkout_at,end:t.return_at,amount:t.amount,deposit:t.deposit_status,issued:t.issue_status==="발행완료"}))});
  } catch { return reply({error:"예약과 대화 연결 정보를 불러오지 못했습니다. 다시 조회해 주세요."},503); }
}
