import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { FX3_EQUIPMENT_ID, FX3_LETTERS, UNIT_PHOTO_COLUMNS, UNIT_PHOTO_SLOTS, readUnitPhotoSlot } from "@/lib/inventory-audit/fieldEvidence";
import { isUuid } from "@/lib/inventory-audit/staff";
import { isInventoryOwner, requireInventoryUser } from "@/lib/server/inventoryAuditAuth";
import { getInventoryAuditServiceClient } from "@/lib/server/inventoryAuditDb";
import { loadCurrentCheckouts, loadGlobalInventoryAuditDraft } from "@/lib/server/inventoryAuditStaff";
import { inventoryJsonResponse as json, inventoryUnauthorizedResponse } from "@/lib/server/inventoryAuditHttp";

export const dynamic = "force-dynamic";

const TABLE = "inventory_units";
const CHECKS = "inventory_unit_audit_checks";
const CHECK_FIELDS = "equipment_id,result,note,unit_numbers,checked_at,counted_total";
const BUCKET = "inventory-audit-evidence";
const PAGE_SIZE = 300;
const FIELDS = "unit_no,equipment_id,field_label,component_name,description,location,condition,manufacturer_serial,previous_mark,note,marked_at,photo_path,location_photo_path,serial_photo_path,void_reason,revision";
const CONDITIONS = ["unknown", "normal", "damaged", "repair"];

type AuditCheckRow = { equipment_id: string; result: string; note: string; unit_numbers: number[]; checked_at: string; counted_total: number | null };

type UnitRow = {
  unit_no: number;
  equipment_id: string | null;
  field_label: string;
  component_name: string;
  description: string;
  location: string;
  condition: string;
  manufacturer_serial: string;
  previous_mark: string;
  note: string;
  marked_at: string | null;
  photo_path: string | null;
  location_photo_path: string | null;
  serial_photo_path: string | null;
  void_reason: string;
  revision: number;
};

function serialize(row: UnitRow) {
  const photoSlots = UNIT_PHOTO_SLOTS.filter((slot) => Boolean(row[UNIT_PHOTO_COLUMNS[slot]]));
  return {
    unitNo: row.unit_no,
    code: "VIL-" + String(row.unit_no).padStart(5, "0"),
    fieldLabel: row.field_label,
    equipmentId: row.equipment_id,
    componentName: row.component_name,
    description: row.description,
    location: row.location,
    condition: row.condition,
    serial: row.manufacturer_serial,
    previousMark: row.previous_mark,
    note: row.note,
    markedAt: row.marked_at,
    hasPhoto: photoSlots.length > 0,
    photoSlots,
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
  const message = (error as { message?: string } | null)?.message;
  if (message === "inventory ledger locked") return json({ error: "이전 전수실사가 열려 있어 대장을 수정할 수 없어요. 대장 반영 체크를 풀고 실사 수량을 저장해 주세요." }, 409);
  if (message === "inventory ledger changed") return json({ error: "대장 수량이 바뀌었어요. 장비 목록을 새로고침하고 확인해 주세요." }, 409);
  if (message === "inventory maintenance exceeds total") return json({ error: "정비 중 수량이 새 보유 수량보다 많아요. 정비 중 수량을 먼저 확인해 주세요." }, 400);
  if (code === "40001") return json({ error: "실사 기록이 변경되었습니다. 새로고침 후 다시 확인해 주세요." }, 409);
  if (code === "23505" && (error as { message?: string }).message?.includes("inventory_units_field_label_key")) {
    return json({ error: "이 라벨은 이미 등록됐어요. 목록에서 기존 실물 기록을 확인해 주세요." }, 409);
  }
  if (code === "23505") return json({ error: "이미 등록된 기존 번호 또는 같은 품목의 제조사 시리얼입니다. 실물 목록에서 번호를 검색해 주세요." }, 409);
  if (code === "22023" || code === "23503") return json({ error: "품목 또는 입력값을 다시 확인해 주세요." }, 400);
  if (code === "42501") return json({ error: "이 요청을 처리할 권한이 없습니다." }, 403);
  return json({ error: "재고 실사 기록을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 503);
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

function photoSlot(req: NextRequest) {
  const slot = readUnitPhotoSlot(req.nextUrl.searchParams.get("slot"));
  if (!slot) throw new UnitError("사진 종류를 다시 선택해 주세요.");
  return slot;
}

function readFx3Link(body: Record<string, unknown>) {
  const letter = field(body.letter, "FX3 라벨", 1, true);
  if (!FX3_LETTERS.includes(letter)) throw new UnitError("A부터 Z 사이의 라벨을 선택해 주세요.");
  return {
    field_label: FX3_EQUIPMENT_ID + " " + letter,
    location: field(body.location, "현재 위치", 100, true),
    manufacturer_serial: field(body.serial, "제조사 시리얼", 100, true),
  };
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
  if (/^(?:[A-Z]{2,5}-\d{3}|미분류)\s+(?:[A-Z]+|\d+)$/i.test(previousMark)) {
    throw new UnitError("이미 현장 라벨이 붙어 있습니다. 실물 목록에서 해당 번호를 검색해 주세요.");
  }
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
    const view = req.nextUrl.searchParams.get("view");
    if (view === "checkouts") return json(await loadCurrentCheckouts(db));
    if (view === "serial-references") {
      const equipmentId = field(req.nextUrl.searchParams.get("equipmentId"), "품목", 80, true);
      const { data, error } = await db.from("inventory_unit_serial_refs")
        .select("manufacturer_serial,legacy_label,serial_scope,component_name,reference_note")
        .eq("equipment_id", equipmentId).order("source_row").order("legacy_label");
      if (error) throw error;
      return json({ references: data.map((row) => ({
        serial: row.manufacturer_serial, label: row.legacy_label, scope: row.serial_scope,
        componentName: row.component_name, note: row.reference_note,
      })) });
    }
    if (view === "legacy") {
      const [draft, history] = await Promise.all([
        loadGlobalInventoryAuditDraft(db),
        isInventoryOwner(user)
          ? db.from("inventory_audit_sessions").select("id,started_at").eq("mode", "full_shop")
            .order("started_at", { ascending: false }).limit(20)
          : null,
      ]);
      if (history?.error) throw history.error;
      return json({ locked: Boolean(draft), history: history?.data ?? [] });
    }
    if (view === "checks") {
      const [checks, references] = await Promise.all([
        db.from(CHECKS).select(CHECK_FIELDS).order("equipment_id").limit(1000),
        db.from("inventory_unit_serial_refs").select("equipment_id").eq("serial_scope", "unit"),
      ]);
      if (checks.error) throw checks.error;
      return json({
        checks: checks.data,
        serialReferenceEquipmentIds: [...new Set(references.data?.map((row) => row.equipment_id))],
      });
    }
    const photo = req.nextUrl.searchParams.get("photo");
    if (photo !== null) {
      const column = UNIT_PHOTO_COLUMNS[photoSlot(req)];
      const { data, error } = await db.from(TABLE).select(column).eq("unit_no", unsigned(photo)).maybeSingle();
      if (error) throw error;
      const path = data && (data as Partial<UnitRow>)[column];
      if (!path) throw new UnitError("등록된 사진이 없습니다.", 404);
      const result = await db.storage.from(BUCKET).createSignedUrl(path, 120);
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
    if (body.action === "fx3-link") {
      const details = readFx3Link(body);
      const { data, error } = await getInventoryAuditServiceClient().rpc("allocate_fx3_inventory_unit", {
        p_actor: user.id, p_request_id: body.requestId, p_field_label: details.field_label,
        p_location: details.location, p_serial: details.manufacturer_serial,
      }).single().overrideTypes<UnitRow>();
      if (error) throw error;
      if (!data) throw new UnitError("FX3 실물 기록을 확인하지 못했습니다.", 503);
      return json({ unit: serialize(data) }, 201);
    }
    const quantity = unsigned(body.quantity);
    const details = readDetails(body);
    const componentName = field(body.componentName, "구성품", 120);
    if (componentName && (quantity !== 1 || !details.equipment_id || !details.manufacturer_serial)) {
      throw new UnitError("구성품의 시리얼을 확인하고 한 개씩 등록해 주세요.");
    }
    if (quantity > 25 || (quantity > 1 && (!details.equipment_id || details.manufacturer_serial || details.previous_mark || details.condition === "damaged"))) {
      throw new UnitError("같은 품목·위치·상태의 실물을 최대 25개까지 함께 등록할 수 있습니다. 기존 번호가 있거나 파손된 실물은 개별 등록해 주세요.");
    }
    const db = getInventoryAuditServiceClient();
    const common = {
      p_actor: user.id, p_request_id: body.requestId,
      p_equipment_id: details.equipment_id, p_description: details.description,
      p_location: details.location, p_condition: details.condition, p_note: details.note,
    };
    let serials: string[] | undefined;
    if (body.serials !== undefined) {
      if (quantity < 2 || !Array.isArray(body.serials) || body.serials.length !== quantity) {
        throw new UnitError("실물 수량과 제조사 시리얼 칸 수를 맞춰 주세요.");
      }
      serials = body.serials.map((serial, index) => field(serial, `제조사 시리얼 ${index + 1}번`, 100));
      const distinct = serials.filter(Boolean).map((serial) => serial.toLowerCase());
      if (new Set(distinct).size !== distinct.length) throw new UnitError("같은 제조사 시리얼이 두 칸 이상에 적혀 있습니다.");
    }
    let locations: string[] | undefined;
    if (body.locations !== undefined) {
      if (quantity < 2 || !Array.isArray(body.locations) || body.locations.length !== quantity) {
        throw new UnitError("실물 수량과 위치 칸 수를 맞춰 주세요.");
      }
      locations = body.locations.map((location, index) => field(location, `${index + 1}번 실물 위치`, 100, true));
    }
    const { data, error } = locations
      ? await db.rpc("allocate_inventory_units_at_locations", {
          p_actor: common.p_actor, p_request_id: common.p_request_id, p_equipment_id: common.p_equipment_id,
          p_description: common.p_description, p_locations: locations, p_condition: common.p_condition,
          p_serials: serials ?? Array.from({ length: quantity }, () => ""), p_note: common.p_note,
        })
      : serials
      ? await db.rpc("allocate_inventory_units_with_serials", { ...common, p_serials: serials })
      : await db.rpc("allocate_inventory_units", {
          ...common, p_quantity: quantity, p_serial: details.manufacturer_serial, p_previous_mark: details.previous_mark,
          p_component_name: componentName,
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
    if (body.action === "audit-check") {
      const equipmentId = field(body.equipmentId, "품목", 80, true);
      const result = field(body.result, "확인 결과", 20, true);
      const note = field(body.note, "확인 근거", 400);
      if (!Array.isArray(body.unitNumbers) || body.unitNumbers.length > 10000) throw new UnitError("품목별 실사 수량을 다시 불러와 주세요.");
      const unitNumbers = body.unitNumbers.map((number) => unsigned(number));
      if (result === "not_found" && unitNumbers.length) throw new UnitError("이미 기록한 실물이 있습니다. 수량 차이는 위치·수량 확인 필요로 남겨 주세요.");
      const countedTotal = body.countedTotal == null ? null : unsigned(body.countedTotal, 0);
      if (countedTotal !== null && (countedTotal > 9999 || result !== "checked")) throw new UnitError("확인한 총수량을 0부터 9999 사이로 입력해 주세요.");
      const applyToLedger = body.applyToLedger === true;
      const expectedLedgerTotal = applyToLedger && body.expectedLedgerTotal !== null
        ? unsigned(body.expectedLedgerTotal, 0) : null;
      if (applyToLedger && countedTotal === null) throw new UnitError("확인한 총수량을 입력해 주세요.");
      if ((result !== "checked" || (unitNumbers.length === 0 && countedTotal === null)) && !note) throw new UnitError("확인한 위치 또는 반납 예정 등 확인 근거를 적어 주세요.");
      if (body.previousCheckedAt !== null && (typeof body.previousCheckedAt !== "string" || !Number.isFinite(Date.parse(body.previousCheckedAt)))) throw new UnitError("품목별 결과를 다시 불러와 주세요.");
      const { data, error } = await getInventoryAuditServiceClient().rpc("record_inventory_unit_audit_quantity", {
        p_actor: user.id, p_equipment_id: equipmentId, p_result: result, p_note: note,
        p_unit_numbers: unitNumbers, p_previous_checked_at: body.previousCheckedAt,
        p_counted_total: countedTotal, p_apply_to_ledger: applyToLedger,
        p_expected_ledger_total: expectedLedgerTotal, p_actor_label: user.email ?? user.id,
      }).single().overrideTypes<AuditCheckRow>();
      if (error) throw error;
      if (!data) throw new UnitError("실사 결과 저장을 확인하지 못했습니다.", 503);
      const { equipment_id, result: savedResult, note: savedNote, unit_numbers, checked_at, counted_total } = data;
      return json({ check: { equipment_id, result: savedResult, note: savedNote, unit_numbers, checked_at, counted_total } });
    }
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
      case "move":
        changes = { location: field(body.location, "현재 위치", 100, true) };
        break;
      case "link-serial": {
        const equipmentId = field(body.equipmentId, "품목", 80, true);
        const serial = field(body.serial, "제조사 시리얼", 100, true);
        const { data: reference, error: referenceError } = await db.from("inventory_unit_serial_refs")
          .select("manufacturer_serial")
          .eq("equipment_id", equipmentId).eq("serial_key", serial.toLowerCase())
          .eq("serial_scope", "unit").maybeSingle();
        if (referenceError) throw referenceError;
        if (!reference) throw new UnitError("과거 재고 시트에서 시리얼을 다시 선택해 주세요.");
        const { data, error } = await db.from(TABLE).update({
          manufacturer_serial: reference.manufacturer_serial,
          updated_at: now, updated_by: user.id, revision: revision + 1,
        }).eq("unit_no", unitNo).eq("revision", revision).eq("equipment_id", equipmentId)
          .eq("manufacturer_serial", "").eq("component_name", "").eq("void_reason", "").select(FIELDS).maybeSingle();
        if (error) throw error;
        if (!data) throw new UnitError("기존 기록이 바뀌었어요. 목록을 새로고침하고 다시 확인해 주세요.", 409);
        return json({ unit: serialize(data) });
      }
      case "fx3-link": {
        const details = readFx3Link(body);
        const originalLabel = field(body.originalLabel, "기존 라벨", 80, true);
        if (details.field_label !== originalLabel && body.relabelConfirmed !== true) {
          throw new UnitError("기존 라벨을 바꾸는지 확인해 주세요.");
        }
        let query = db.from(TABLE).update({
          ...details, updated_at: now, updated_by: user.id, revision: revision + 1,
        }).eq("unit_no", unitNo).eq("revision", revision).eq("equipment_id", FX3_EQUIPMENT_ID)
          .eq("field_label", originalLabel).eq("component_name", "").eq("void_reason", "");
        if (details.field_label !== originalLabel) query = query.is("marked_at", null);
        const { data, error } = await query.select(FIELDS).maybeSingle();
        if (error) throw error;
        if (!data) throw new UnitError("실물 기록이 변경됐거나 기존 라벨이 부착 확인됐어요. 목록을 다시 확인해 주세요.", 409);
        return json({ unit: serialize(data) });
      }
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
    const slot = photoSlot(req);
    const column = UNIT_PHOTO_COLUMNS[slot];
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
    const path = "unit-marks/" + unitNo + "/" + (slot === "extra" ? "" : slot + "/") + digest + ".jpg";
    if (current?.[column] === path) return json({ unit: serialize(current) });
    if (!current || current.revision !== revision) throw new UnitError("이미 변경된 기록입니다. 목록을 새로고침해 주세요.", 409);
    const { error: uploadError } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: "image/jpeg", upsert: true });
    if (uploadError) throw uploadError;
    const { data, error } = await db.from(TABLE).update({
      [column]: path, updated_at: new Date().toISOString(), updated_by: user.id, revision: revision + 1,
    }).eq("unit_no", unitNo).eq("revision", revision).eq("void_reason", "").select(FIELDS).maybeSingle();
    if (error) throw error;
    if (!data) throw new UnitError("이미 변경된 기록입니다. 목록을 새로고침해 주세요.", 409);
    return json({ unit: serialize(data) });
  } catch (error) { return failure(error); }
}
