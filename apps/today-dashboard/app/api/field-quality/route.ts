import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/server/authCache";
import { getInventoryAuditServiceClient } from "@/lib/server/inventoryAuditDb";
import { dedupeOnsiteItems, itemFromRow, tradeFromRow } from "@/lib/data/mappers";
import { PREP, SHOP, STAGES, RESOLVED, canPrint, fieldInventory, foldEvents, koreaDay,
  type FieldEvent, type QualityData } from "@/lib/domain/fieldQuality";

export const dynamic = "force-dynamic";
type Db = ReturnType<typeof getInventoryAuditServiceClient>;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const conflict = () => json({ error: "점검 기록이나 거래가 바뀌었습니다. 새로 읽고 다시 확인해 주세요." }, 409);
const fields = "revision,kind,topic,state,note,snapshot,staff_name,created_at,issue_id";

async function readEvents(db: Db, scope: string) {
  const rows: FieldEvent[] = [];
  for (let start = 0; ; start += 300) {
    const { data, error } = await db.from("field_quality_events").select(fields)
      .eq("scope_key", scope).order("revision").range(start, start + 299);
    if (error || !data) throw new Error("점검 기록");
    rows.push(...data as FieldEvent[]);
    if (data.length < 300) return rows;
  }
}

async function inspect(db: Db, tradeId: string, staff: string) {
  const day = koreaDay(new Date().toISOString());
  if (tradeId === "shop") {
    const rows = await readEvents(db, "shop:" + day);
    const data: QualityData = {
      tradeId, staff, day, snapshot: day, customer: "", checkout: "", items: [], required: [],
      returned: false, prepBlock: "", ...foldEvents(rows, day, day),
    };
    return { data, t: null };
  }
  const [tradeRow, lines, events, shop] = await Promise.all([
    db.from("trades").select("*").eq("trade_id", tradeId).maybeSingle(),
    db.from("schedule_items").select("*", { count: "exact" }).eq("trade_id", tradeId)
      .is("removed_at", null).order("sort").order("schedule_id"),
    readEvents(db, tradeId),
    readEvents(db, "shop:" + day),
  ]);
  if (tradeRow.error || lines.error || lines.count !== lines.data?.length) throw new Error("장비 조회");
  if (!tradeRow.data) return null;
  const t = tradeFromRow(tradeRow.data, dedupeOnsiteItems(lines.data.map(itemFromRow)));
  const inventory = fieldInventory(t);
  const snapshot = createHash("sha256").update(JSON.stringify([
    tradeId, t.customerName, t.customerPhone, t.checkoutAt, inventory.items, inventory.required,
    t.packing?.entries.map(e => [e.id, e.ownerId, e.name, e.qty]), t.noteCheckout, t.packing?.note,
  ])).digest("hex");
  const data: QualityData = {
    tradeId, staff, day, snapshot, customer: t.customerName, checkout: t.checkoutAt,
    ...inventory, ...foldEvents([...events, ...shop], snapshot, day),
  };
  if (t.contractStatus === "취소") data.prepBlock = "취소된 거래입니다.";
  if (t.setupDone && !data.returned && !data.prepBlock && t.packing?.phase !== "draft"
      && Number.isFinite(Date.parse(t.returnAt))) data.handoffAt = t.returnAt;
  return { data, t };
}

async function handle(req: NextRequest, write: boolean) {
  try {
    const user = await getAuthedUser(req);
    if (!user) return json({ error: "직원 로그인이 필요합니다." }, 401);
    const body = write ? await req.json().catch(() => null) : null;
    const tradeId = write ? body?.tradeId : req.nextUrl.searchParams.get("tradeId");
    if (typeof tradeId !== "string" || (tradeId !== "shop" && !/^\d{6}-\d{3}$/.test(tradeId))) return json({ error: "거래번호를 확인해 주세요." }, 400);
    const db = getInventoryAuditServiceClient();
    const roster = await db.from("return_staff").select("staff_key,display_name")
      .eq("auth_id", user.id).eq("active", true).maybeSingle();
    if (roster.error) throw new Error("직원 명부");
    if (!roster.data) return json({ error: "등록된 직원만 점검할 수 있습니다." }, 403);
    const { staff_key, display_name } = roster.data;
    const current = await inspect(db, tradeId, display_name);
    if (!current) return json({ error: "거래를 찾을 수 없습니다." }, 404);
    const { t, data } = current;
    if (!write) return json(data);
    const shop = body.action === "shop";
    if (!t && !shop) return json({ error: "매장 정리 항목만 기록할 수 있습니다." }, 400);
    const revision = shop ? data.shopRevision : data.revision;
    if (body.revision !== revision || (shop ? body.day !== data.day : body.snapshot !== data.snapshot)) return conflict();
    if (body.action === "draft") return json({ error: "이전 반납 안내문은 사용하지 않습니다. 새로고침해 주세요." }, 410);
    if (body.action === "handoff") {
      if (!data.handoffAt || body.handoffAt !== data.handoffAt)
        return json({ error: "반출 기록과 반납 시간을 다시 확인해 주세요." }, 409);
      return json(data);
    }
    if (body.action === "print") {
      if (!canPrint(data)) return json({ error: "점검이 모두 기록된 뒤 출력할 수 있습니다." }, 422);
      return json(data);
    }
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length > 400) return json({ error: "메모는 400자 이내로 작성해 주세요." }, 400);
    const event = {
      scope_key: shop ? "shop:" + data.day : tradeId, revision: revision + 1, staff_key, staff_name: display_name,
      kind: body.action, topic: body.topic, state: body.state, note, snapshot: shop ? data.day : data.snapshot, issue_id: null as string | null,
    };
    if (body.action === "issue") {
      const first = body.stage === STAGES[0];
      const history = data.issues.find(entries => entries[0].issue_id === body.issueId);
      if (!STAGES.includes(body.stage) || note.length < 2 || (first && (body.issueId || !t || t.contractStatus === "취소")) ||
          (!first && (!history || history.at(-1)?.state === RESOLVED)))
        return json({ error: "고장 건과 실제 조치 내용을 확인해 주세요." }, 422);
      if (body.stage === RESOLVED && history && (history.length < 2 || data.day < koreaDay(history[0].created_at, 1)))
        return json({ error: "우선 대응을 기록한 후 다음 날 고객과 확인한 결과를 남겨 주세요." }, 422);
      event.issue_id = first ? randomUUID() : body.issueId;
      event.topic = "failure";
      event.state = body.stage;
    } else if (shop || body.action === "prep") {
      const definition = (shop ? SHOP : PREP).find(d => d.key === body.topic);
      const existing = (shop ? data.shop : data.checks)[body.topic];
      if (!definition || !["확인", "해당 없음", "취소"].includes(body.state) ||
          (body.state === "해당 없음" && (!("optional" in definition && definition.optional) || data.required.includes(body.topic) || note.length < 2)) ||
          (!!existing !== (body.state === "취소"))) return json({ error: "항목과 확인 근거를 확인해 주세요." }, 422);
      if (!shop && (data.prepBlock || data.returned) && body.state !== "취소")
        return json({ error: data.prepBlock || "이미 반납한 장비의 출고 점검은 추가할 수 없습니다." }, 422);
    } else return json({ error: "작업을 확인해 주세요." }, 400);
    const saved = await db.from("field_quality_events").insert(event).select(fields).single();
    if (saved.error?.code === "23505") return conflict();
    if (saved.error || !saved.data) throw new Error("기록 저장");
    const fresh = await inspect(db, tradeId, display_name);
    if (!fresh || (shop ? fresh.data.shopRevision : fresh.data.revision) !== saved.data.revision ||
        (shop ? fresh.data.day !== data.day : fresh.data.snapshot !== data.snapshot)) return conflict();
    return json(fresh.data);
  } catch {
    return json({ error: "점검 기록을 확인하지 못했습니다. 새로 읽어 확인해 주세요." }, 503);
  }
}
export async function GET(req: NextRequest) { return handle(req, false); }
export async function POST(req: NextRequest) { return handle(req, true); }
