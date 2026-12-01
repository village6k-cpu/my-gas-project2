import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { isUuid } from "@/lib/inventory-audit/staff";
import { isInventoryOwner, requireInventoryUser } from "@/lib/server/inventoryAuditAuth";
import { getInventoryAuditServiceClient } from "@/lib/server/inventoryAuditDb";
import { inventoryJsonResponse as json, inventoryUnauthorizedResponse } from "@/lib/server/inventoryAuditHttp";

export const dynamic = "force-dynamic";

const TABLE = "inventory_units";
const BUCKET = "inventory-audit-evidence";
const PAGE_SIZE = 300;
const FIELDS = "unit_no,equipment_id,description,location,condition,manufacturer_serial,previous_mark,note,marked_at,photo_path,void_reason,revision";
const CONDITIONS = ["unknown", "normal", "damaged", "repair"];

type UnitRow = {
  unit_no: number;
  equipment_id: string | null;
  description: string;
  location: string;
  condition: string;
  manufacturer_serial: string;
  previous_mark: string;
  note: string;
  marked_at: string | null;
  photo_path: string | null;
  void_reason: string;
  revision: number;
};

function serialize(row: UnitRow) {
  return {
    unitNo: row.unit_no,
    code: "VIL-" + String(row.unit_no).padStart(5, "0"),
    equipmentId: row.equipment_id,
    description: row.description,
    location: row.location,
    condition: row.condition,
    serial: row.manufacturer_serial,
    previousMark: row.previous_mark,
    note: row.note,
    markedAt: row.marked_at,
    hasPhoto: Boolean(row.photo_path),
    voidReason: row.void_reason,
    revision: row.revision,
  };
}

class UnitError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function failure(error: unknown) {
  if (error instanceof UnitError) return json({ error: error.message }, error.status);
  const code = (error as { code?: string } | null)?.code;
  if (code === "23505") return json({ error: "이미 등록된 기존 번호 또는 같은 품목의 제조사 시리얼입니다. 실물 목록에서 번호를 검색해 주세요." }, 409);
  if (code === "22023" || code === "23503") return json({ error: "품목 또는 입력값을 다시 확인해 주세요." }, 400);
  if (code === "42501") return json({ error: "이 요청을 처리할 권한이 없습니다." }, 403);
  return json({ error: "실물 주기 기록을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 503);
}

function unsigned(value: unknown, minimum = 1) {
  const number = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < minimum) {
    throw new UnitError("번호 또는 수량을 다시 확인해 주세요.");
  }
  return number;
}

function field(value: unknown, label: string, max: number, required = false) {
  if (typeof value !== "string" && value != null) throw new UnitError(label + " 입력을 확인해 주세요.");
  const text = typeof value === "string" ? value.trim() : "";
  if ((required && !text) || text.length > max) throw new UnitError(label + " 입력을 확인해 주세요.");
  return text;
}

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new UnitError("입력값을 다시 확인해 주세요.");
  return body;
}

function readDetails(body: Record<string, unknown>) {
  const condition = body.condition;
  if (typeof condition !== "string" || !CONDITIONS.includes(condition)) throw new UnitError("실물 상태를 선택해 주세요.");
  const equipmentId = field(body.equipmentId, "품목", 80) || null;
  const note = field(body.note, "메모", 400);
  if (condition === "damaged" && !note) throw new UnitError("파손이 보이는 부분을 메모해 주세요.");
  const previousMark = field(body.previousMark, "기존 번호", 80);
  if (/^VIL-\d{5,}$/i.test(previousMark)) throw new UnitError("이미 빌리지 번호가 붙어 있습니다. 실물 목록에서 해당 번호를 검색해 주세요.");
  return {
    equipment_id: equipmentId,
    description: field(body.description, "실물 이름 또는 외형", 160, true),
    location: field(body.location, "현재 위치", 100, true),
    condition,
    manufacturer_serial: field(body.serial, "제조사 시리얼", 100),
    previous_mark: previousMark,
    note,
  };
}

export async function GET(req: NextRequest) {
  const user = await requireInventoryUser(req);
  if (!user) return inventoryUnauthorizedResponse();
  try {
    const db = getInventoryAuditServiceClient();
    const photo = req.nextUrl.searchParams.get("photo");
    if (photo !== null) {
      const { data, error } = await db.from(TABLE).select("photo_path").eq("unit_no", unsigned(photo)).maybeSingle();
      if (error) throw error;
      if (!data?.photo_path) throw new UnitError("등록된 사진이 없습니다.", 404);
      const result = await db.storage.from(BUCKET).createSignedUrl(data.photo_path, 120);
      if (result.error) throw result.error;
      return json({ photoUrl: result.data.signedUrl });
    }
    const before = req.nextUrl.searchParams.get("before");
    let query = db.from(TABLE).select(FIELDS).order("unit_no", { ascending: false }).limit(PAGE_SIZE + 1);
    if (before !== null) query = query.lt("unit_no", unsigned(before));
    const { data, error } = await query;
    if (error) throw error;
    const rows = data.slice(0, PAGE_SIZE);
    return json({
      units: rows.map(serialize),
      next: data.length > PAGE_SIZE ? rows.at(-1)?.unit_no : null,
      owner: isInventoryOwner(user),
    });
  } catch (error) { return failure(error); }
}

export async function POST(req: NextRequest) {
  const user = await requireInventoryUser(req);
  if (!user) return inventoryUnauthorizedResponse();
  try {
    const body = await readBody(req);
    if (!isUuid(body.requestId)) throw new UnitError("발급 요청을 다시 열어 주세요.");
    const quantity = unsigned(body.quantity);
    const details = readDetails(body);
    if (quantity > 25 || (quantity > 1 && (!details.equipment_id || details.manufacturer_serial || details.previous_mark || details.condition === "damaged"))) {
      throw new UnitError("품목과 상태가 같고 개별 번호가 없는 실물만 최대 25개까지 묶을 수 있습니다.");
    }
    const { data, error } = await getInventoryAuditServiceClient().rpc("allocate_inventory_units", {
      p_actor: user.id, p_request_id: body.requestId, p_quantity: quantity,
      p_equipment_id: details.equipment_id, p_description: details.description,
      p_location: details.location, p_condition: details.condition,
      p_serial: details.manufacturer_serial, p_previous_mark: details.previous_mark, p_note: details.note,
    });
    if (error) throw error;
    return json({ units: (data as UnitRow[]).map(serialize) }, 201);
  } catch (error) { return failure(error); }
}

export async function PATCH(req: NextRequest) {
  const user = await requireInventoryUser(req);
  if (!user) return inventoryUnauthorizedResponse();
  try {
    const body = await readBody(req);
    const unitNo = unsigned(body.unitNo);
    const revision = unsigned(body.revision);
    const db = getInventoryAuditServiceClient();
    const now = new Date().toISOString();
    let changes: Record<string, unknown>;
    switch (body.action) {
      case "edit": {
        const details = readDetails(body);
        if (details.equipment_id) {
          const { data, error } = await db.from("equipment_ledger").select("equipment_id")
            .eq("equipment_id", details.equipment_id).neq("state", "보관종료").neq("equipment_id", "SYS-000").maybeSingle();
          if (error) throw error;
          if (!data) throw new UnitError("현재 재고 목록에서 품목을 다시 선택해 주세요.");
        }
        changes = details;
        break;
      }
      case "mark":
        if (body.confirmed !== true) throw new UnitError("실물에 붙인 번호를 확인해 주세요.");
        changes = { marked_at: now, marked_by: user.id };
        break;
      case "relabel":
        changes = { marked_at: null, marked_by: null };
        break;
      case "void":
        if (!isInventoryOwner(user)) throw new UnitError("사장님 계정으로 발급을 취소할 수 있습니다.", 403);
        changes = { void_reason: field(body.reason, "취소 사유", 400, true) };
        break;
      default:
        throw new UnitError("처리 방법을 다시 선택해 주세요.");
    }
    const { data, error } = await db.from(TABLE).update({
      ...changes, updated_at: now, updated_by: user.id, revision: revision + 1,
    }).eq("unit_no", unitNo).eq("revision", revision).eq("void_reason", "").select(FIELDS).maybeSingle();
    if (error) throw error;
    if (!data) throw new UnitError("이미 변경된 기록입니다. 목록을 새로고침해 주세요.", 409);
    return json({ unit: serialize(data) });
  } catch (error) { return failure(error); }
}

export async function PUT(req: NextRequest) {
  const user = await requireInventoryUser(req);
  if (!user) return inventoryUnauthorizedResponse();
  try {
    const unitNo = unsigned(req.nextUrl.searchParams.get("unitNo"));
    const revision = unsigned(req.nextUrl.searchParams.get("revision"));
    const size = Number(req.headers.get("content-length"));
    if (req.headers.get("content-type") !== "image/jpeg" || size > 3_500_000) throw new UnitError("사진을 다시 선택해 주세요.");
    const bytes = Buffer.from(await req.arrayBuffer());
    if (bytes.length < 4 || bytes.length > 3_500_000 || bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) {
      throw new UnitError("JPEG 사진을 선택해 주세요.");
    }
    const db = getInventoryAuditServiceClient();
    const { data: current, error: readError } = await db.from(TABLE).select(FIELDS)
      .eq("unit_no", unitNo).eq("void_reason", "").maybeSingle();
    if (readError) throw readError;
    const digest = createHash("sha256").update(bytes).digest("hex");
    const path = "unit-marks/" + unitNo + "/" + digest + ".jpg";
    if (current?.photo_path === path) return json({ unit: serialize(current) });
    if (!current || current.revision !== revision) throw new UnitError("이미 변경된 기록입니다. 목록을 새로고침해 주세요.", 409);
    const { error: uploadError } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: "image/jpeg", upsert: true });
    if (uploadError) throw uploadError;
    const { data, error } = await db.from(TABLE).update({
      photo_path: path, updated_at: new Date().toISOString(), updated_by: user.id, revision: revision + 1,
    }).eq("unit_no", unitNo).eq("revision", revision).eq("void_reason", "").select(FIELDS).maybeSingle();
    if (error) throw error;
    if (!data) throw new UnitError("이미 변경된 기록입니다. 목록을 새로고침해 주세요.", 409);
    return json({ unit: serialize(data) });
  } catch (error) { return failure(error); }
}
