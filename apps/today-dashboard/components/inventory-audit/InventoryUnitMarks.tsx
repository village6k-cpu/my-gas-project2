"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { authFetch } from "@/lib/data/authFetch";
import { InventoryAuditReview } from "@/components/inventory-audit/InventoryAuditReview";
import { countAuditUnits, currentAuditCheck, isReturnZone, RETURN_ZONE, type AuditCondition } from "@/lib/inventory-audit/unitCounts";
import { compressInventoryAuditEvidence } from "@/lib/inventory-audit/compressEvidence";
import type { CurrentCheckoutRef, CurrentCheckouts } from "@/lib/inventory-audit/currentCheckouts";
import { reservationDay, timeLabel } from "@/lib/domain/status";

type CatalogItem = { equipment_id: string; name: string; aliases: string[]; category: string | null; stock_total: number | null };
type CatalogStatus = "loading" | "ready" | "unavailable";
type SerialReference = { serial: string; label: string; scope: "unit" | "component" | "review"; componentName: string; note: string };
type Details = { equipmentId: string | null; componentName: string; description: string; location: string; condition: AuditCondition; serial: string; previousMark: string; note: string };
type Unit = Details & { unitNo: number; code: string; fieldLabel?: string; markedAt: string | null; hasPhoto: boolean; voidReason: string; revision: number };
type Filter = "all" | "pending" | "review" | "reconcile";
type LegacySession = { id: string; started_at: string };
type AuditCheck = { equipment_id: string; result: CheckResult; note: string; unit_numbers: number[]; checked_at: string };
type CheckResult = "checked" | "rented" | "offsite" | "not_found" | "uncertain";

const CHECK_RESULTS: Record<CheckResult, string> = {
  checked: "현장 확인 완료", rented: "반납 확인 대기", offsite: "외부 수리·보관", not_found: "보관 위치 확인 · 실물 없음", uncertain: "위치·수량 확인 필요",
};
const NO_NUMBERS: number[] = [];

const CONDITIONS: Record<AuditCondition, string> = { unknown: "상태 미확인", normal: "정상 확인", damaged: "파손·격리", repair: "정비 중" };
const FILTERS: Record<Filter, string> = { reconcile: "장비마스터", all: "실사 기록", pending: "부착 대기", review: "확인 필요" };
const EMPTY: Details = { equipmentId: null, componentName: "", description: "", location: "", condition: "unknown", serial: "", previousMark: "", note: "" };
const INPUT = "mt-1 w-full rounded-lg bg-white px-3 py-2.5 text-sm text-ink ring-1 ring-line";
const BUTTON = "tap rounded-lg bg-white px-3 py-2.5 text-xs font-bold text-brand-700 ring-1 ring-brand-200 disabled:opacity-40";
const PRIMARY = "tap rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40";
const CHECKOUT_ISSUES = { name: "품목 연결 확인", quantity: "수량 확인", packing: "구성품 반출 확인" };

function serialKey(serial: string) {
  return serial.trim().toLowerCase();
}

function physicalLabel(unit: Pick<Unit, "code" | "fieldLabel">) {
  return unit.fieldLabel || unit.code;
}

function LocationInput({ label, value, onChange }: { label: string; value: string; onChange(value: string): void }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-48 flex-1 text-xs font-semibold">{label}
        <input className={INPUT} required maxLength={100} value={value} onChange={(e) => onChange(e.target.value)} placeholder="예: 2번 통로 왼쪽 / 3단" />
      </label>
      <button type="button" className={isReturnZone(value) ? PRIMARY + " text-xs" : BUTTON}
        aria-pressed={isReturnZone(value)} onClick={() => onChange(RETURN_ZONE)}>반납존</button>
    </div>
  );
}

function needsReview(unit: Unit) {
  return !unit.equipmentId || unit.condition !== "normal";
}

async function request(path = "", init: RequestInit = {}) {
  const response = await authFetch("/api/inventory-units" + path, { cache: "no-store", signal: AbortSignal.timeout(25_000), ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "실물 기록을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  return body;
}

function jsonRequest(method: string, data: object) {
  return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(data) };
}

function exportUnits(units: Unit[]) {
  const rows = [["빌리지 번호", "품목 ID", "실물 이름", "위치", "상태", "제조사 시리얼", "기존 번호", "부착 확인", "메모", "사진", "발급 취소 사유", "세트 구성품", "현장 라벨"]];
  for (const unit of units) {
    rows.push([unit.code, unit.equipmentId ?? "", unit.description, unit.location, CONDITIONS[unit.condition], unit.serial, unit.previousMark, unit.markedAt ?? "", unit.note, unit.hasPhoto ? "있음" : "", unit.voidReason, unit.componentName ?? "", physicalLabel(unit)]);
  }
  downloadCsv(rows, "빌리지-실사-실물별.csv");
}

function downloadCsv(rows: string[][], filename: string) {
  const text = rows.map((row) => row.map((value) => {
    const safe = /^\s*[=+\-@]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function CheckoutRecords({ title, rentals, checkedAt }: { title: string; rentals: CurrentCheckoutRef[]; checkedAt: string }) {
  return (
    <details className="px-1">
      <summary className="cursor-pointer py-1 font-semibold text-brand-700">{title}</summary>
      <ul className="mt-1 space-y-1.5 border-l border-line pl-2">
        {rentals.map((rental) => {
          const overdue = rental.returnAt && rental.returnAt < checkedAt;
          return (
            <li key={`${rental.tradeId}-${rental.returnAt}`} className="flex flex-wrap gap-x-2 py-0.5">
              <span>거래 {rental.tradeId}</span>
              {!!rental.quantity && <b>{rental.quantity}개</b>}
              {!!rental.lost && <b className="text-attention-fg">분실 기록 {rental.lost}개</b>}
              <span className={overdue ? "text-attention-fg" : "text-ink-mute"}>
                {rental.returnAt ? `${reservationDay(rental.returnAt)} ${timeLabel(rental.returnAt)}${overdue ? " · 예정 지남" : ""}` : "일정 미정"}
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export function InventoryUnitMarks({ catalog, catalogStatus, onReloadCatalog, onLegacyLockChange }: {
  catalog: CatalogItem[];
  catalogStatus: CatalogStatus;
  onReloadCatalog(): void;
  onLegacyLockChange(locked: boolean): void;
}) {
  const [history, setHistory] = useState<LegacySession[]>([]);
  const [priorId, setPriorId] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const data = await request("?view=legacy");
      onLegacyLockChange(data.locked);
      setHistory(data.history);
    } catch {
      // 원장 쓰기 권한은 기존 서버 정책에서도 확인한다.
    }
  }, [onLegacyLockChange]);

  useEffect(() => { void loadHistory(); }, [loadHistory]);

  const [units, setUnits] = useState<Unit[]>([]);
  const [checks, setChecks] = useState<Record<string, AuditCheck>>({});
  const [checkDraft, setCheckDraft] = useState<{ equipmentId: string; result: CheckResult; note: string } | null>(null);
  const [owner, setOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<Filter>("reconcile");
  const [search, setSearch] = useState("");
  const [returnZoneEquipment, setReturnZoneEquipment] = useState<string | null>(null);
  const [masterSearch, setMasterSearch] = useState("");
  const [masterCategory, setMasterCategory] = useState("카메라");
  const [outOnly, setOutOnly] = useState(false);
  const [checkoutState, setCheckoutState] = useState<CurrentCheckouts | "unavailable" | null>(null);
  const [loadingCheckouts, setLoadingCheckouts] = useState(false);
  const checkoutRequest = useRef(false);
  const workspace = useRef<HTMLElement>(null);
  const draftDialog = useRef<HTMLDialogElement>(null);
  const [visibleLimit, setVisibleLimit] = useState(50);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [verifiedCode, setVerifiedCode] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [photoUrl, setPhotoUrl] = useState("");
  const [draft, setDraft] = useState<Details | null>(null);
  const [editing, setEditing] = useState<Unit | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [requestId, setRequestId] = useState("");
  const [itemSearch, setItemSearch] = useState("");
  const [separateLocations, setSeparateLocations] = useState(false);
  const [perUnitLocations, setPerUnitLocations] = useState<Record<number, string>>({});
  const [locationDraft, setLocationDraft] = useState<{ unitNo: number; location: string } | null>(null);
  const [newLabels, setNewLabels] = useState<Pick<Unit, "code" | "fieldLabel" | "serial" | "location">[]>([]);
  const [extraSerials, setExtraSerials] = useState<Record<number, string>>({});
  const [serialReferences, setSerialReferences] = useState<{ id: string; rows: SerialReference[] | null } | null>(null);
  const [serialReferenceEquipmentIds, setSerialReferenceEquipmentIds] = useState<Set<string>>(new Set());
  const [comparingSerials, setComparingSerials] = useState(false);
  const [selectedReference, setSelectedReference] = useState<SerialReference | null>(null);

  const draftOpen = draft !== null;
  const referenceEquipment = draft?.equipmentId;
  useEffect(() => {
    if (!referenceEquipment) return;
    let current = true;
    void request("?view=serial-references&equipmentId=" + encodeURIComponent(referenceEquipment))
      .then((data: { references: SerialReference[] }) => {
        if (current) setSerialReferences({ id: referenceEquipment, rows: data.references });
      })
      .catch(() => {
        if (current) setSerialReferences({ id: referenceEquipment, rows: null });
      });
    return () => { current = false; };
  }, [referenceEquipment]);
  useEffect(() => {
    const dialog = draftDialog.current;
    if (!dialog) return;
    if (draftOpen && !dialog.open) dialog.showModal();
    if (!draftOpen && dialog.open) dialog.close();
  }, [draftOpen]);

  useEffect(() => {
    if (newLabels.length > 0) workspace.current?.scrollIntoView({ block: "start" });
  }, [newLabels]);

  function dismissDraft() {
    if (saving) return;
    setDraft(null);
    setError("");
  }

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    setError("");
    try {
      const rows: Unit[] = [];
      const [firstPage, checkWorkspace] = await Promise.all([request(), request("?view=checks")]);
      setOwner(firstPage.owner);
      rows.push(...firstPage.units);
      let before: number | null = firstPage.next;
      while (before) {
        const page = await request("?before=" + before);
        rows.push(...page.units);
        before = page.next;
      }
      setChecks(Object.fromEntries((checkWorkspace.checks as AuditCheck[]).map((check) => [check.equipment_id, check])));
      setSerialReferenceEquipmentIds(new Set(checkWorkspace.serialReferenceEquipmentIds ?? []));
      setUnits(rows);
    } catch (cause) {
      setLoadFailed(true);
      setError(cause instanceof Error ? cause.message : "목록을 불러오지 못했습니다.");
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const loadCheckouts = useCallback(async () => {
    if (checkoutRequest.current) return;
    checkoutRequest.current = true;
    setLoadingCheckouts(true);
    try {
      const data: CurrentCheckouts = await request("?view=checkouts");
      setCheckoutState(data);
    } catch {
      setCheckoutState("unavailable");
    } finally {
      checkoutRequest.current = false;
      setLoadingCheckouts(false);
    }
  }, []);
  useEffect(() => {
    if (filter !== "reconcile") return;
    const refreshVisible = () => { if (!document.hidden) void loadCheckouts(); };
    refreshVisible();
    const timer = window.setInterval(refreshVisible, 60_000);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [filter, loadCheckouts]);

  const checkouts = checkoutState === "unavailable" ? null : checkoutState;
  const { byEquipment: byItem, componentsByEquipment, found, marked, unassigned } = useMemo(() => countAuditUnits(units), [units]);
  const pending = found - marked;
  const review = units.filter((unit) => !unit.voidReason && needsReview(unit)).length;
  const needle = search.trim().toLowerCase();
  const displayed = units.filter((unit) => {
    if (returnZoneEquipment && (unit.equipmentId !== returnZoneEquipment || unit.voidReason || unit.componentName || !isReturnZone(unit.location))) return false;
    if (filter === "pending" && (unit.markedAt || unit.voidReason)) return false;
    if (filter === "review" && (!needsReview(unit) || unit.voidReason)) return false;
    return [unit.code, unit.fieldLabel, unit.description, unit.location, unit.equipmentId, unit.serial, unit.previousMark, unit.note]
      .some((value) => value?.toLowerCase().includes(needle));
  });
  const items = catalog.filter((item) => matchesItem(item, itemSearch)).slice(0, 8);
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of catalog) {
      const category = catalogCategory(item);
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
    return [...counts].sort(([a], [b]) => a.localeCompare(b, "ko"));
  }, [catalog]);
  const selectedCategory = categories.some(([category]) => category === masterCategory) ? masterCategory : "";
  const reconciliationItems = catalog.filter((item) =>
    (!selectedCategory || catalogCategory(item) === selectedCategory) && matchesItem(item, masterSearch) &&
    (!outOnly || !checkouts || (checkouts.items[item.equipment_id]?.quantity ?? 0) > 0));
  const linkedItem = draft?.equipmentId ? catalog.find((item) => item.equipment_id === draft.equipmentId) : undefined;
  const canBatch = draft && !editing && draft.equipmentId && !draft.componentName && !draft.previousMark.trim() && draft.condition !== "damaged";
  const requestedQuantity = Number(quantity);
  const batchSize = canBatch && Number.isInteger(requestedQuantity) && requestedQuantity >= 2 && requestedQuantity <= 25
    ? requestedQuantity : 1;
  const draftSerials = draft ? Array.from({ length: batchSize }, (_, index) => index === 0 ? draft.serial : extraSerials[index] ?? "") : [];
  const trackEachPosition = batchSize > 1 && separateLocations;
  const matchingReferences = serialReferences?.id === referenceEquipment ? serialReferences : null;
  const unitReferences = matchingReferences?.rows?.filter((row) => !row.scope || row.scope === "unit") ?? [];
  const componentReferences = matchingReferences?.rows?.filter((row) => row.scope === "component") ?? [];
  const reviewReferences = matchingReferences?.rows?.filter((row) => row.scope === "review") ?? [];
  const existingBySerial = useMemo(() => new Map(units.filter((unit) =>
    !unit.voidReason && unit.unitNo !== editing?.unitNo && unit.equipmentId === referenceEquipment && unit.serial.trim()).map((unit) => [serialKey(unit.serial), unit])), [units, editing?.unitNo, referenceEquipment]);
  const openSerialIndex = draftSerials.findIndex((serial) => !serial.trim());
  const hasDraftSerial = draftSerials.some((serial) => Boolean(serial.trim()));
  const unitsWithoutSerial = useMemo(() => {
    const byItem = new Map<string, Unit[]>();
    for (const unit of units) {
      if (!unit.equipmentId || unit.voidReason || unit.componentName || unit.serial.trim()) continue;
      const group = byItem.get(unit.equipmentId) ?? [];
      group.push(unit);
      byItem.set(unit.equipmentId, group);
    }
    return byItem;
  }, [units]);
  const linkTargets = referenceEquipment ? unitsWithoutSerial.get(referenceEquipment) ?? [] : [];

  function setSerialAt(index: number, serial: string) {
    if (index === 0) setDraft((previous) => previous && { ...previous, serial });
    else setExtraSerials((previous) => ({ ...previous, [index]: serial }));
  }

  function selectSerialReference(serial: string) {
    const selected = draftSerials.findIndex((value) => serialKey(value) === serialKey(serial));
    if (selected >= 0) {
      setSerialAt(selected, "");
      return;
    }
    if (editing) setSerialAt(0, serial);
    else if (openSerialIndex >= 0) setSerialAt(openSerialIndex, serial);
  }

  function selectComponentReference(reference: SerialReference) {
    if (!draft || !linkedItem) return;
    setQuantity("1");
    setExtraSerials({});
    setDraft({
      ...draft,
      componentName: reference.componentName,
      description: `${linkedItem.name} · ${reference.componentName}`,
      serial: reference.serial,
    });
  }

  function openDraft(unit?: Unit, item?: CatalogItem, compare = false) {
    setError("");
    setNotice("");
    setItemSearch("");
    setComparingSerials(compare);
    setSelectedReference(null);
    setEditing(unit ?? null);
    setQuantity("1");
    setExtraSerials({});
    setSeparateLocations(false);
    setPerUnitLocations({});
    setRequestId(crypto.randomUUID());
    setDraft(unit ?? { ...EMPTY, equipmentId: item?.equipment_id ?? null, description: item?.name ?? "" });
  }

  function showItemUnits(equipmentId: string, returnZoneOnly = false) {
    setSearch(equipmentId);
    setReturnZoneEquipment(returnZoneOnly ? equipmentId : null);
    setFilter("all");
    setVisibleLimit(50);
  }

  function showSerialRecord(unit: Unit) {
    if (saving || !unit.equipmentId) return;
    showItemUnits(unit.equipmentId);
    setSearch(unit.code);
    setExpanded(unit.unitNo);
    setLocationDraft(null);
    setVerifiedCode(false);
    setPhotoUrl("");
    dismissDraft();
  }

  function merge(changed: Unit[]) {
    const updated = new Map(changed.map((unit) => [unit.unitNo, unit]));
    setUnits((old) => [...changed, ...old.filter((unit) => !updated.has(unit.unitNo))].sort((a, b) => b.unitNo - a.unitNo));
  }

  async function perform(work: () => Promise<void>) {
    setSaving(true);
    setError("");
    setNotice("");
    try { await work(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "저장하지 못했습니다."); }
    finally { setSaving(false); }
  }

  async function linkSerial(unit: Unit, reference: SerialReference) {
    await perform(async () => {
      const result = await request("", jsonRequest("PATCH", {
        action: "link-serial", unitNo: unit.unitNo, revision: unit.revision,
        equipmentId: unit.equipmentId, serial: reference.serial,
      }));
      merge([result.unit]);
      setSelectedReference(null);
      setNotice(physicalLabel(unit) + "에 기존 시리얼을 연결했어요.");
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    await perform(async () => {
      if (editing) {
        const result = await request("", jsonRequest("PATCH", { ...draft, unitNo: editing.unitNo, revision: editing.revision, action: "edit" }));
        merge([result.unit]);
        setNotice(physicalLabel(result.unit) + " 기록을 저장했어요.");
      } else {
        const serials = batchSize > 1 ? draftSerials : undefined;
        const locations = trackEachPosition
          ? Array.from({ length: batchSize }, (_, index) => index === 0 ? draft.location : perUnitLocations[index] ?? "")
          : undefined;
        const result = await request("", jsonRequest("POST", {
          ...draft, requestId, quantity: batchSize, serial: serials ? "" : draft.serial,
          serials: serials?.some((serial) => serial.trim()) ? serials : undefined, locations,
        }));
        const issued = result.units as Unit[];
        merge(issued);
        setNewLabels(issued.map(({ code, fieldLabel, serial, location }) => ({ code, fieldLabel, serial, location })));
        setSearch("");
        setReturnZoneEquipment(null);
        setFilter("pending");
        setVisibleLimit(50);
        setExpanded(issued.length === 1 ? issued[0].unitNo : null);
        setVerifiedCode(false);
        setVoidReason("");
        setPhotoUrl("");
        setNotice("실사에 " + issued.length + "개를 기록했습니다. 실물에 발급한 번호를 붙이고 부착을 확인해 주세요.");
      }
      setDraft(null);
    });
  }

  async function saveUnitLocation(event: FormEvent, unit: Unit, location: string) {
    event.preventDefault();
    await perform(async () => {
      const { unit: moved } = await request("", jsonRequest("PATCH", { unitNo: unit.unitNo, revision: unit.revision, action: "move", location }));
      merge([moved]);
      setLocationDraft(null);
      setNotice(physicalLabel(moved) + " 위치를 저장했어요.");
    });
  }

  async function action(unit: Unit, name: "mark" | "relabel" | "void") {
    await perform(async () => {
      const result = await request("", jsonRequest("PATCH", {
        unitNo: unit.unitNo, revision: unit.revision, action: name, confirmed: verifiedCode, reason: voidReason,
      }));
      merge([result.unit]);
      setVerifiedCode(false);
      setVoidReason("");
      setNotice(physicalLabel(unit) + " · " + { mark: "부착 완료", relabel: "부착 대기로 이동", void: "발급 취소 완료" }[name]);
    });
  }

  async function saveCheck(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!checkDraft) return;
    const { equipmentId, result, note } = checkDraft;
    await perform(async () => {
      const saved = await request("", jsonRequest("PATCH", {
        equipmentId, result, note, action: "audit-check",
        unitNumbers: byItem.get(equipmentId)?.unitNumbers ?? NO_NUMBERS,
        previousCheckedAt: checks[equipmentId]?.checked_at ?? null,
      }));
      setChecks((previous) => ({ ...previous, [equipmentId]: saved.check }));
      setCheckDraft(null);
      setNotice("품목별 실사 결과를 저장했습니다.");
    });
  }

  function exportResults() {
    const rows = [["품목 ID", "품목명", "원장", "실사 수량", "부착 완료", "정상", "정비 중", "파손", "상태 미확인", "확인 결과", "확인 근거", "위치"]];
    for (const item of catalog) {
      const counts = byItem.get(item.equipment_id);
      const check = checks[item.equipment_id];
      const current = check && currentAuditCheck(check, counts?.unitNumbers ?? NO_NUMBERS);
      rows.push([
        item.equipment_id, item.name, String(item.stock_total ?? ""), String(counts?.found ?? (current && ["checked", "not_found"].includes(check.result) ? 0 : "")),
        String(counts?.marked ?? 0), String(counts?.conditions.normal ?? 0), String(counts?.conditions.repair ?? 0),
        String(counts?.conditions.damaged ?? 0), String(counts?.conditions.unknown ?? 0),
        current ? CHECK_RESULTS[check.result] : check ? "기록 변경 · 재대조" : counts ? "실물 기록 있음" : "미확인",
        check?.note ?? "", counts ? [...counts.locations].join(" / ") : "",
      ]);
    }
    downloadCsv(rows, "빌리지-실사-품목별.csv");
  }

  function toggle(unit: Unit) {
    setExpanded(expanded === unit.unitNo ? null : unit.unitNo);
    setVerifiedCode(false);
    setVoidReason("");
    setPhotoUrl("");
    setError("");
  }

  return (
    <section ref={workspace} aria-labelledby="audit-workspace-title" className="mx-auto max-w-3xl scroll-mt-24 space-y-3">
      <header className="flex flex-wrap items-start justify-between gap-2 rounded-xl bg-white p-3.5 ring-1 ring-line">
        <div>
          <h2 id="audit-workspace-title" className="text-base font-bold text-ink">재고 실사 · 번호 부착</h2>
          <p className="mt-1 text-xs text-ink-mute">실사 {found}개 · 부착 {marked}개 · 대기 {pending}개 · 확인 필요 {review}개</p>
        </div>
        {history.length > 0 && (
          <details className="p-1.5 text-xs text-ink-mute">
            <summary className="cursor-pointer font-semibold">이전 실사 기록</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {history.map((session) => (
                <button key={session.id} type="button" className={BUTTON} onClick={() => setPriorId(session.id)}>
                  {new Date(session.started_at).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })} 기록 보기
                </button>
              ))}
            </div>
          </details>
        )}
      </header>
      {filter === "reconcile" && <aside className="rounded-xl bg-brand-50 p-3 text-xs leading-relaxed text-brand-700">
        <p><b>실물이 손에 있으면</b> 모델명을 검색하고 <b>실물 등록·라벨 발급</b>을 눌러요.</p>
        <details className="mt-1">
          <summary className="cursor-pointer font-bold">재고 실사 3단계</summary>
          <ol className="mt-1 list-decimal space-y-1 pl-5">
            <li>실물 위치·수량을 적고, 카메라에 적힌 시리얼과 같은 번호를 골라요.</li>
            <li>저장 후 화면에 나온 라벨을 붙이고 부착을 확인해요.</li>
            <li>이미 발급한 장비는 기존 시리얼 대조·연결이나 실물 기록을 이용해요. 실물이 없는데 반출 내역으로 설명되지 않으면 수량 차이·예외를 기록해요.</li>
          </ol>
        </details>
      </aside>}
      {!draft && error && <p role="alert" className="rounded-lg bg-attention-bg p-3 text-sm font-semibold text-attention-fg">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-checkin-bg p-3 text-xs font-semibold text-checkin-fg">{notice}</p>}
      {loadFailed && <button className={BUTTON} disabled={saving || loading} onClick={() => void load()}>목록 다시 불러오기</button>}
      <dialog
        ref={draftDialog}
        aria-labelledby="audit-draft-title"
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-11/12 max-w-xl overflow-y-auto rounded-xl bg-white p-4 text-ink shadow-pop backdrop:bg-ink/40"
        onCancel={(event) => { event.preventDefault(); dismissDraft(); }}
      >
        {draft && comparingSerials ? <section className="space-y-3">
          <h3 id="audit-draft-title" className="text-sm font-bold">기존 시리얼 대조·연결</h3>
          <p className="text-sm font-semibold">{linkedItem?.name ?? draft.description}</p>
          <p className="text-xs leading-relaxed text-ink-soft">본체에 적힌 제조사 시리얼을 목록에서 골라요. 이어서 해당 실물의 기존 라벨을 확인해 연결해요.</p>
          {!matchingReferences && <p role="status" className="text-xs text-ink-soft">기존 시리얼을 불러오는 중…</p>}
          {matchingReferences?.rows === null && <p role="alert" className="text-xs text-attention-fg">기존 시리얼을 불러오지 못했어요. 목록으로 돌아갔다가 다시 열어 주세요.</p>}
          {matchingReferences?.rows && unitReferences.length === 0 && <p className="text-xs text-ink-soft">이 품목은 연결할 시트 시리얼이 없어요. 실물 기록을 열어 확인한 번호를 적을 수 있어요.</p>}
          <div className="flex flex-wrap gap-2">
            {unitReferences.map((reference) => {
              const registered = existingBySerial.get(serialKey(reference.serial));
              const selected = selectedReference?.serial === reference.serial;
              return <button key={reference.serial} type="button" className={selected ? PRIMARY : BUTTON} disabled={saving}
                aria-pressed={registered ? undefined : selected} onClick={() => {
                  if (registered) showSerialRecord(registered);
                  else setSelectedReference(reference);
                }}>
                {reference.label && `${reference.label} · `}{reference.serial}{registered && ` · ${physicalLabel(registered)} 보기`}
              </button>;
            })}
          </div>
          {selectedReference && <div className="space-y-2 rounded-lg bg-paper p-3 text-xs">
            <p className="font-bold">시리얼 {selectedReference.serial}을 연결할 기존 라벨</p>
            {!!linkTargets.length && <p className="text-ink-soft">실물의 라벨이나 기존 기록을 확인한 뒤 연결해요. 시트의 A·B 표시는 대조할 때 참고할 수 있어요.</p>}
            {[...linkTargets].sort((a, b) => physicalLabel(a).localeCompare(physicalLabel(b), "ko", { numeric: true })).map((unit) => (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2" key={unit.unitNo}>
                <span><b>{physicalLabel(unit)}</b><span className="ml-2 text-ink-soft">{unit.location}</span></span>
                <button className={BUTTON} type="button" disabled={saving} onClick={() => void linkSerial(unit, selectedReference)}>이 라벨에 연결</button>
              </div>
            ))}
            {linkTargets.length === 0 && <p className="text-ink-soft">시리얼이 비어 있는 기존 실물 기록은 모두 확인했어요.</p>}
          </div>}
          {error && <p role="alert" className="rounded-lg bg-attention-bg p-2 text-xs text-attention-fg">{error}</p>}
          {notice && <p role="status" className="text-xs font-semibold text-brand-700">{notice}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON} disabled={saving} onClick={() => {
              if (referenceEquipment) showItemUnits(referenceEquipment);
              dismissDraft();
            }}>실물 기록 보기</button>
            <button type="button" className={BUTTON} disabled={saving} onClick={dismissDraft}>목록으로</button>
          </div>
        </section> : draft && <form onSubmit={save} className="space-y-3">
          <h3 id="audit-draft-title" className="text-sm font-bold">{editing ? physicalLabel(editing) + " 실사 기록 수정" : "실물 등록·라벨 발급"}</h3>
          {!draft.equipmentId && <Field name="장비마스터 품목 찾기"><input className={INPUT} value={itemSearch} onChange={(e) => setItemSearch(e.target.value)} placeholder="예: FX6, HDMI, CAM-001" /></Field>}
          {draft.equipmentId && (
            <div className="flex items-start justify-between gap-2 rounded-lg bg-brand-50 px-3 py-2 text-brand-700">
              <div>
                <p className="text-xs">장비마스터 품목</p>
                <p className="font-bold">{linkedItem?.name ?? draft.description}</p>
                <p className="text-xs">{draft.equipmentId}{draft.componentName && ` · 구성품 ${draft.componentName}`}</p>
              </div>
              {!draft.componentName && <button type="button" className={BUTTON + " shrink-0"} onClick={() => {
                setDraft({ ...draft, equipmentId: null, description: draft.description === linkedItem?.name ? "" : draft.description });
                setQuantity("1");
                setExtraSerials({});
              }}>품목 바꾸기</button>}
              {draft.componentName && !editing && <button type="button" className={BUTTON + " shrink-0"} onClick={() => {
                setDraft({ ...draft, componentName: "", description: linkedItem?.name ?? draft.description, serial: "" });
              }}>세트 등록으로</button>}
            </div>
          )}
          {draft.componentName && <p className="text-xs font-semibold text-brand-700">이 구성품에 빌리지 번호 1개가 발급돼요. 세트 실사 수량은 따로 확인해요.</p>}
          {!draft.equipmentId && itemSearch.trim() && (
            <div className="space-y-1">
              {items.map((item) => (
                <button type="button" className={BUTTON + " block w-full text-left"} key={item.equipment_id} onClick={() => {
                  setDraft({ ...draft, equipmentId: item.equipment_id, description: draft.description || item.name });
                  setItemSearch("");
                }}>{item.name} · {item.equipment_id}</button>
              ))}
              {items.length === 0 && <p className="text-xs text-ink-mute">맞는 품목이 없으면 아래에 외형을 적고 저장한 뒤 사진을 추가하세요.</p>}
            </div>
          )}
          {(!draft.equipmentId || draft.description !== linkedItem?.name) && <Field name="실물 이름 또는 외형"><input className={INPUT} required maxLength={160} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="예: HDMI 양쪽 같은 모양 · 검정 · 2m" /></Field>}
          <div className="grid gap-3 sm:grid-cols-2">
            <LocationInput label={trackEachPosition ? "1번 실물 위치" : "현재 위치"} value={draft.location} onChange={(location) => setDraft((previous) => previous && { ...previous, location })} />
            <Field name="실물 상태"><select className={INPUT} value={draft.condition} onChange={(e) => {
              const condition = e.target.value as AuditCondition;
              if (condition === "damaged") setQuantity("1");
              setDraft({ ...draft, condition });
            }}>{Object.entries(CONDITIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
          </div>
          {canBatch && (
            <Field name="직접 확인한 실물 수량 (최대 25개)"><input className={INPUT} type="number" min={1} max={25} required value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
          )}
          {batchSize > 1 && <label className="flex items-center gap-2 text-xs font-semibold">
            <input type="checkbox" checked={separateLocations} onChange={(e) => setSeparateLocations(e.target.checked)} />
            실물마다 위치가 달라요
          </label>}
          {matchingReferences?.rows === null && <p className="text-xs text-attention-fg">기존 시리얼 목록을 불러오지 못했습니다. 등록창을 다시 열어 조회할 수 있어요.</p>}
          {!editing && !draft.componentName && linkTargets.length > 0 && <button className={BUTTON} type="button" onClick={() => setComparingSerials(true)}>이미 등록한 실물에 시리얼 연결</button>}
          {!draft.componentName && unitReferences.length > 0 && <section className="space-y-2 rounded-lg bg-paper p-3" aria-label="기존 제조사 시리얼">
            <h4 className="text-sm font-bold">기존 제조사 시리얼</h4>
            <p className="text-xs leading-relaxed text-ink-soft">{editing ? "지금 손에 든 실물에 적힌 시리얼과 일치하는 것만 골라요." : "오늘 직접 본 실물에 적힌 시리얼과 일치하는 것만 골라요. 앞의 문자는 이전 재고 시트에 있던 표시예요."}</p>
            <div className="flex flex-wrap gap-2">
              {unitReferences.map(({ serial, label }) => {
                const key = serialKey(serial);
                const registered = existingBySerial.get(key);
                const picked = draftSerials.some((value) => serialKey(value) === key);
                return registered ? (
                  <button key={key} type="button" className={BUTTON} disabled={saving} onClick={() => showSerialRecord(registered)}>
                    {serial} · {physicalLabel(registered)} 기록 보기
                  </button>
                ) : (
                  <button key={key} type="button" aria-pressed={picked} className={picked ? PRIMARY + " text-xs" : BUTTON}
                    disabled={saving || (!editing && !picked && openSerialIndex < 0)}
                    onClick={() => selectSerialReference(serial)}>{label && <span className="mr-1">{label}</span>}{serial}</button>
                );
              })}
            </div>
            {unitReferences.filter(({ note, serial }) => note && draftSerials.some((value) => serialKey(value) === serialKey(serial)))
              .map(({ serial, note }) => <p key={serial} className="text-xs text-ink-soft">{note}</p>)}
          </section>}
          {!editing && !draft.componentName && componentReferences.length > 0 && <details className="rounded-lg bg-paper p-3">
            <summary className="cursor-pointer text-sm font-bold">기존 구성품 시리얼 {componentReferences.length}개</summary>
            <p className="mt-2 text-xs leading-relaxed text-ink-soft">실물에 적힌 번호가 맞는 렌즈를 하나씩 골라 구성품 번호를 발급해요.</p>
            <ul className="mt-2 space-y-1">
              {componentReferences.map((reference) => {
                const registered = existingBySerial.get(serialKey(reference.serial));
                return <li key={reference.serial} className="flex flex-wrap items-center gap-x-2 text-xs">
                  <span className="font-semibold">{reference.componentName}</span><span>{reference.serial}</span>
                  {registered ? <button type="button" className={BUTTON} disabled={saving} onClick={() => showSerialRecord(registered)}>{physicalLabel(registered)} 기록 보기</button>
                    : <button type="button" className={BUTTON} disabled={saving || hasDraftSerial}
                        onClick={() => selectComponentReference(reference)} aria-label={`${reference.componentName} 구성품 등록`}>구성품 등록</button>}
                  {reference.note && <p className="w-full text-ink-soft">{reference.note}</p>}
                </li>;
              })}
            </ul>
          </details>}
          {!draft.componentName && reviewReferences.length > 0 && <details className="rounded-lg bg-attention-bg p-3 text-attention-fg">
            <summary className="cursor-pointer text-sm font-bold">이전 시리얼 확인 필요 {reviewReferences.length}개</summary>
            <ul className="mt-2 space-y-2 text-xs">
              {reviewReferences.map(({ serial, label, componentName, note }) => <li key={serial}>
                <b>{serial}</b>{(componentName || label) && ` · ${componentName || label}`}
                <p>{note}</p>
              </li>)}
            </ul>
          </details>}
          {batchSize === 1 ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field name={draft.componentName ? "구성품 제조사 시리얼" : "제조사 시리얼 · 있으면"}><input className={INPUT} maxLength={100} required={Boolean(draft.componentName)} autoCapitalize="characters" value={draft.serial} onChange={(e) => setSerialAt(0, e.target.value)} /></Field>
              <Field name="기존 빌리지 번호 · 있으면"><input className={INPUT} maxLength={80} autoCapitalize="characters" value={draft.previousMark} onChange={(e) => setDraft({ ...draft, previousMark: e.target.value })} /></Field>
            </div>
          ) : (
            <details className="rounded-lg bg-paper p-3" open={trackEachPosition || (linkedItem && catalogCategory(linkedItem) === "카메라") || draft.serial.trim() ? true : undefined}>
              <summary className="cursor-pointer text-sm font-bold">실물별 제조사 시리얼{trackEachPosition ? "·위치" : ""} {batchSize}개</summary>
              <p className="mt-2 text-xs leading-relaxed text-ink-soft">상태가 같은 실물을 순서대로 놓고 한 칸에 하나씩 적어요. 이미 발급한 라벨이 있으면 실물 기록에서 찾아요.</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {Array.from({ length: batchSize }, (_, index) => (
                  <div key={index} className="space-y-2">
                    <Field name={`제조사 시리얼 ${index + 1}번`}>
                      <input className={INPUT} maxLength={100} autoCapitalize="characters" spellCheck={false}
                        value={draftSerials[index]} onChange={(event) => setSerialAt(index, event.target.value)} />
                    </Field>
                    {trackEachPosition && index > 0 && <LocationInput label={`${index + 1}번 실물 위치`} value={perUnitLocations[index] ?? ""}
                      onChange={(location) => setPerUnitLocations((previous) => ({ ...previous, [index]: location }))} />}
                  </div>
                ))}
              </div>
            </details>
          )}
          <Field name="현장 메모"><textarea className={INPUT} maxLength={400} required={draft.condition === "damaged"} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="빠진 구성품, 헷갈리는 부분, 파손 위치" /></Field>
          {error && <p role="alert" className="rounded-lg bg-attention-bg p-3 text-sm font-semibold text-attention-fg">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className={PRIMARY}>{saving ? "저장 중…" : editing ? "수정 저장" : "실사 저장·라벨 발급"}</button>
            <button type="button" disabled={saving} className={BUTTON} onClick={dismissDraft}>목록으로</button>
          </div>
        </form>}
      </dialog>
      {newLabels.length > 0 && <div className="rounded-xl bg-brand-50 p-3 text-sm ring-1 ring-brand-200">
        <b>방금 발급한 번호</b>
        <ol className="mt-1 space-y-1 text-xs">
          {newLabels.map((label, index) => <li key={label.code} className="flex flex-wrap gap-x-2">
            <span>{index + 1}번 실물</span><b className="font-mono">{physicalLabel(label)}</b>{label.serial && <span className="break-all">시리얼 {label.serial}</span>}
            <span>{label.location}</span>
          </li>)}
        </ol>
        <button className={BUTTON + " mt-2"} disabled={saving} onClick={() => void perform(async () => { await navigator.clipboard.writeText(newLabels.map(physicalLabel).join("\n")); setNotice("현장 라벨을 줄마다 복사했어요."); })}>라벨 복사</button>
      </div>}
      <nav aria-label="재고 실사 메뉴" className="flex flex-wrap gap-2">{(Object.keys(FILTERS) as Filter[]).map((key) => (
        <button className={filter === key ? PRIMARY : BUTTON} aria-pressed={filter === key} key={key} onClick={() => {
          setFilter(key);
          if (returnZoneEquipment) setSearch("");
          setReturnZoneEquipment(null);
          setVisibleLimit(50);
        }}>{FILTERS[key]}</button>
      ))}</nav>
      {filter !== "reconcile" && <>
        <input aria-label="실물 검색" className={INPUT} value={search} placeholder="빌리지 번호, 모델명, 위치, 시리얼 검색" onChange={(e) => { setSearch(e.target.value); setVisibleLimit(50); }} />
        {returnZoneEquipment && <button type="button" className={BUTTON} onClick={() => setReturnZoneEquipment(null)}>이 품목의 모든 위치 보기</button>}
        <div className="flex flex-wrap gap-2">
          <button disabled={loading || saving} className={BUTTON} onClick={() => void load()}>새로고침</button>
          <button disabled={loading || loadFailed || units.length === 0} className={BUTTON} onClick={() => exportUnits(units)}>실물별 CSV</button>
        </div>
      </>}
      {loading && <p role="status" className="text-xs text-ink-mute">실사 기록을 불러오는 중…</p>}
      {filter === "reconcile" && <div className="space-y-3">
        <section className="space-y-3 rounded-xl bg-white p-4 ring-1 ring-line">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-bold">장비마스터</h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-soft">매장 예상은 원장 보유에서 현재 반출을 뺀 수량이에요. 반납존은 실물의 마지막 위치 기록을 기준으로 보여줘요.</p>
            </div>
            {catalogStatus === "ready" && <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700">전체 {catalog.length}종</span>}
          </div>
          {catalogStatus === "loading" && <p role="status" className="text-sm text-ink-mute">장비마스터를 불러오는 중…</p>}
          {catalogStatus === "unavailable" && <div className="space-y-2">
            <p role="alert" className="text-sm text-attention-fg">장비마스터를 불러오지 못했습니다.</p>
            <button type="button" className={BUTTON} onClick={onReloadCatalog}>장비마스터 다시 불러오기</button>
          </div>}
          {catalogStatus === "ready" && <>
            <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
              <Field name="장비 분류"><select className={INPUT} value={selectedCategory} onChange={(event) => { setMasterCategory(event.target.value); setVisibleLimit(50); }}>
                <option value="">전체 분류 ({catalog.length}종)</option>
                {categories.map(([category, count]) => <option key={category} value={category}>{category} ({count}종)</option>)}
              </select></Field>
              <Field name="장비마스터 검색"><input className={INPUT} value={masterSearch} placeholder="예: FX3, CAM-001" onChange={(e) => { setMasterSearch(e.target.value); setVisibleLimit(50); }} /></Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={BUTTON} disabled={loading || loadFailed || saving} onClick={() => openDraft()}>＋ 목록에 없거나 모델 모르는 실물</button>
              <button type="button" className={BUTTON} disabled={loading || loadFailed} onClick={exportResults}>품목별 실사 결과 CSV</button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-xs">
              <label className="flex min-h-11 items-center gap-2 font-semibold">
                <input type="checkbox" checked={outOnly && Boolean(checkouts)} disabled={!checkouts} onChange={(event) => { setOutOnly(event.target.checked); setVisibleLimit(50); }} />
                반출 중만 보기
              </label>
              <div className="flex items-center gap-2">
                <span className="text-ink-mute">
                  {checkouts ? `반출 조회 ${timeLabel(checkouts.checkedAt)}` : checkoutState === "unavailable" ? "반출 조회 실패" : "반출 불러오는 중…"}
                </span>
                <button type="button" className={BUTTON} disabled={loadingCheckouts || loading || saving} onClick={() => {
                  void loadCheckouts();
                  void load();
                }}>반출·위치 새로고침</button>
              </div>
            </div>
            {checkouts && ([
              ["반출 내역 확인 필요", checkouts.exceptions],
              ["이전 거래의 품목·수량 확인 필요", checkouts.olderExceptions ?? []],
            ] as const).map(([label, exceptions]) => exceptions.length > 0 && <details key={label} className="rounded-lg bg-attention-bg p-2.5 text-xs text-attention-fg">
                <summary className="cursor-pointer font-semibold">{label} {exceptions.length}건</summary>
                <ul className="mt-2 max-h-48 space-y-1.5 overflow-auto">
                  {exceptions.map((entry, index) => <li key={index}>{entry.name || "품목명 없음"} · {entry.tradeId} · {CHECKOUT_ISSUES[entry.reason]}</li>)}
                </ul>
              </details>)}
          </>}
        </section>
        {catalogStatus === "ready" && <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-ink-mute">
          <span>{selectedCategory || "전체 분류"} · {reconciliationItems.length}종</span>
          {unassigned > 0 && <span>품목 확인 중 {unassigned}개</span>}
        </div>}
        <div className="space-y-2">
          {catalogStatus === "ready" && reconciliationItems.length === 0 && <p className="rounded-lg bg-white p-4 text-sm text-ink-mute">조건에 맞는 품목이 없습니다.</p>}
          {catalogStatus === "ready" && reconciliationItems.slice(0, visibleLimit).map((item) => {
            const counts = loading || loadFailed ? undefined : byItem.get(item.equipment_id);
            const componentCount = loading || loadFailed ? 0 : componentsByEquipment.get(item.equipment_id) ?? 0;
            const canLinkSerial = serialReferenceEquipmentIds.has(item.equipment_id) && unitsWithoutSerial.has(item.equipment_id);
            const check = loading || loadFailed ? undefined : checks[item.equipment_id];
            const current = check && currentAuditCheck(check, counts?.unitNumbers ?? NO_NUMBERS);
            const shownCount = loading || loadFailed ? "–" : counts?.found ?? (current && ["checked", "not_found"].includes(check.result) ? 0 : "미확인");
            const result = current ? CHECK_RESULTS[check.result] : check ? "실물 기록 변경 · 재대조" : null;
            const remaining = !loading && !loadFailed && item.stock_total != null
              ? Math.max(0, item.stock_total - (counts?.found ?? 0)) : null;
            const checkout = checkouts?.items[item.equipment_id];
            const out = checkout?.quantity ?? 0;
            const needsReview = checkout?.needsReview || (checkout?.lost ?? 0) > 0 || (item.stock_total != null && out > item.stock_total);
            const expected = checkouts && !needsReview && item.stock_total != null ? item.stock_total - out : "–";
            return (
              <article key={item.equipment_id} className="space-y-2 rounded-lg bg-white p-3 text-xs ring-1 ring-line">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm font-bold">{item.name}<span className="ml-1 text-xs font-normal text-ink-mute">{item.equipment_id}</span></span>
                  <span className="text-ink-soft">보유 {item.stock_total ?? "미기록"} · 실사 {shownCount} · 부착 {loading || loadFailed ? "–" : counts?.marked ?? 0}</span>
                </div>
                {counts && remaining != null && remaining > 0 && <p className="font-semibold text-ink-soft">실사 등록 {counts.found}/{item.stock_total} · 미등록 {remaining}개</p>}
                {componentCount > 0 && <p className="text-ink-soft">구성품 실사 {componentCount}개</p>}
                <dl className="grid grid-cols-3 gap-2 rounded-lg bg-paper px-2.5 py-2 text-center">
                  <div><dt className="text-ink-soft">매장 예상</dt><dd className="mt-0.5 text-base font-bold tabular-nums">{expected}</dd></div>
                  <div><dt className="text-ink-soft">현재 반출</dt><dd className={`mt-0.5 text-base font-bold tabular-nums ${out ? "text-attention-fg" : ""}`}>{checkouts ? out : "–"}</dd></div>
                  <div>
                    <dt className="text-ink-soft">반납존 위치 기록</dt>
                    <dd className="mt-0.5 text-base font-bold tabular-nums">
                      {counts?.inReturnZone ? <button type="button" className="text-brand-700 underline" onClick={() => showItemUnits(item.equipment_id, true)}>{counts.inReturnZone}</button>
                        : loading || loadFailed ? "–" : counts ? "0" : "미확인"}
                    </dd>
                  </div>
                </dl>
                {needsReview && <p className="text-attention-fg">수량 확인 필요{!!checkout?.lost && ` · 분실 기록 ${checkout.lost}개`}</p>}
                {checkouts && !!checkout?.rentals.length && <CheckoutRecords
                  title={`반출 내역 ${checkout.rentals.length}건 · 반납 예정`} rentals={checkout.rentals} checkedAt={checkouts.checkedAt} />}
                {checkouts && !!checkout?.olderRentals?.length && <CheckoutRecords
                  title={`이전 반납 확인 필요 ${checkout.olderRentals.length}건`} rentals={checkout.olderRentals} checkedAt={checkouts.checkedAt} />}
                {counts && <p className="text-ink-mute">정상 {counts.conditions.normal} · 정비 {counts.conditions.repair} · 파손 {counts.conditions.damaged} · 상태 미확인 {counts.conditions.unknown}</p>}
                {result && check && <div><b>{result}</b>{check.note && <p className="mt-1 break-words text-ink-mute">{check.note}</p>}</div>}
                {checkDraft?.equipmentId === item.equipment_id ? (
                  <form className="space-y-2 rounded-lg bg-paper p-2" onSubmit={saveCheck}>
                    <Field name="확인 결과"><select className={INPUT} value={checkDraft.result} onChange={(e) => setCheckDraft({ ...checkDraft, result: e.target.value as CheckResult })}>
                      {Object.entries(CHECK_RESULTS).filter(([value]) => value !== "not_found" || !counts).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select></Field>
                    <Field name="확인 근거"><input className={INPUT} maxLength={400} required={checkDraft.result !== "checked" || !counts} placeholder="확인한 위치, 거래번호 또는 반납 예정일" value={checkDraft.note} onChange={(e) => setCheckDraft({ ...checkDraft, note: e.target.value })} /></Field>
                    <div className="flex gap-2">
                      <button type="submit" className={PRIMARY} disabled={saving}>결과 저장</button>
                      <button type="button" className={BUTTON} disabled={saving} onClick={() => setCheckDraft(null)}>닫기</button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {canLinkSerial && <button className={PRIMARY + " px-3 text-xs"} disabled={loading || loadFailed || saving} onClick={() => openDraft(undefined, item, true)}>기존 시리얼 대조·연결</button>}
                    <button className={canLinkSerial ? BUTTON : PRIMARY + " px-3 text-xs"} disabled={loading || loadFailed || saving} onClick={() => openDraft(undefined, item)}>실물 등록·라벨 발급</button>
                    {Boolean(counts || componentCount) && <button className={BUTTON} onClick={() => showItemUnits(item.equipment_id)}>실물 기록·위치 수정</button>}
                    <button className="tap px-2 py-2.5 font-semibold text-ink-soft underline disabled:opacity-40" disabled={loading || loadFailed || saving} onClick={() => setCheckDraft({ equipmentId: item.equipment_id, result: current ? check.result : "uncertain", note: check?.note ?? "" })}>수량 차이·예외 기록</button>
                  </div>
                )}
              </article>
            );
          })}
          {catalogStatus === "ready" && reconciliationItems.length > visibleLimit && <button className={BUTTON} onClick={() => setVisibleLimit(visibleLimit + 50)}>품목 더 보기</button>}
        </div>
      </div>}
      {!loading && filter !== "reconcile" && displayed.length === 0 && <p className="rounded-lg bg-white p-4 text-sm text-ink-mute">아직 표시할 실사 기록이 없습니다.</p>}
      {filter !== "reconcile" && displayed.slice(0, visibleLimit).map((unit) => (
        <article key={unit.unitNo} className="rounded-xl bg-white p-3 ring-1 ring-line">
          <button className="flex w-full items-start justify-between gap-2 text-left" aria-expanded={expanded === unit.unitNo} disabled={saving} onClick={() => toggle(unit)}>
            <span className="min-w-0 break-words"><b className="text-sm">{physicalLabel(unit)} · {unit.description}</b><span className="mt-0.5 block text-xs text-ink-mute">{unit.location} · {CONDITIONS[unit.condition]}{!unit.equipmentId && " · 품목 확인 필요"}</span></span>
            <span className="shrink-0 rounded-full bg-paper px-2 py-1 text-xs font-bold">{unit.voidReason ? "발급 취소" : unit.markedAt ? "부착 완료" : "부착 대기"}</span>
          </button>
          {expanded === unit.unitNo && <div className="mt-2 space-y-2 border-t border-line pt-2 text-xs">
            {unit.voidReason && <p>취소 사유 · {unit.voidReason}</p>}
            {unit.equipmentId && <p>연결 품목 · {unit.equipmentId}</p>}
            {unit.fieldLabel && <p>기록 번호 · {unit.code}</p>}
            {unit.serial && <p>제조사 시리얼 · {unit.serial}</p>}
            {unit.previousMark && <p>기존 번호 · {unit.previousMark}</p>}
            {unit.note && <p className="whitespace-pre-wrap break-words">{unit.note}</p>}
            {!unit.voidReason && <>
              {!unit.markedAt && <label className="flex items-center gap-2 rounded-lg bg-brand-50 p-2"><input type="checkbox" checked={verifiedCode} onChange={(e) => setVerifiedCode(e.target.checked)} />실물에 {physicalLabel(unit)}를 붙이고 화면의 라벨과 대조했어요.</label>}
              <div className="flex flex-wrap gap-2">
                {unit.markedAt
                  ? <button disabled={saving} className={BUTTON} onClick={() => void action(unit, "relabel")}>라벨 떨어짐 · 재부착</button>
                  : <button disabled={saving || !verifiedCode} className={PRIMARY} onClick={() => void action(unit, "mark")}>부착 확인</button>}
                <button disabled={saving} className={BUTTON} onClick={() => openDraft(unit)}>기록 수정</button>
                <button type="button" disabled={saving} className={BUTTON} onClick={() => setLocationDraft({ unitNo: unit.unitNo, location: unit.location })}>위치 바꾸기</button>
              </div>
              {locationDraft?.unitNo === unit.unitNo && <form className="space-y-2 rounded-lg bg-paper p-2" onSubmit={(event) => void saveUnitLocation(event, unit, locationDraft.location)}>
                <LocationInput label="옮긴 위치" value={locationDraft.location} onChange={(location) => setLocationDraft({ unitNo: unit.unitNo, location })} />
                <div className="flex gap-2">
                  <button type="submit" className={PRIMARY} disabled={saving}>위치 저장</button>
                  <button type="button" className={BUTTON} disabled={saving} onClick={() => setLocationDraft(null)}>닫기</button>
                </div>
              </form>}
              <Field name="현장 사진 · 장비와 모델명 또는 단자가 보이게">
                <input type="file" className="mt-2 block max-w-full" aria-label="현장 사진" accept="image/*" disabled={saving} onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  void perform(async () => {
                    const image = await compressInventoryAuditEvidence(file);
                    const saved = await request("?unitNo=" + unit.unitNo + "&revision=" + unit.revision, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: image });
                    merge([saved.unit]);
                    setPhotoUrl("");
                    setNotice(unit.code + " · 사진 저장 완료");
                  });
                }} />
              </Field>
            </>}
            {unit.hasPhoto && <button disabled={saving} className={BUTTON} onClick={() => void perform(async () => {
              const data = await request("?photo=" + unit.unitNo);
              setPhotoUrl(data.photoUrl);
            })}>저장 사진 보기</button>}
            {photoUrl && <a href={photoUrl} target="_blank" rel="noreferrer" className="ml-2 font-bold text-brand-700 underline">사진 열기</a>}
            {owner && !unit.voidReason && <details>
              <summary className="cursor-pointer text-ink-mute">잘못 발급한 번호 취소</summary>
              <Field name="취소 사유"><input className={INPUT} maxLength={400} value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="예: 같은 실물을 두 번 발급함" /></Field>
              <button className={BUTTON + " mt-2"} disabled={saving || !voidReason.trim()} onClick={() => void action(unit, "void")}>번호 발급 취소</button>
            </details>}
          </div>}
        </article>
      ))}
      {filter !== "reconcile" && displayed.length > visibleLimit && <button className={BUTTON} onClick={() => setVisibleLimit(visibleLimit + 50)}>실물 더 보기</button>}
      {priorId && <InventoryAuditReview sessionId={priorId} readOnly onClose={() => setPriorId(null)} onChanged={loadHistory} />}
    </section>
  );
}

function catalogCategory(item: CatalogItem) {
  return item.category?.trim() || "미분류";
}

function matchesItem(item: CatalogItem, search: string) {
  const key = search.trim().toLowerCase();
  return [item.name, item.equipment_id, item.category, ...item.aliases].some((value) => value?.toLowerCase().includes(key));
}

function Field({ name, children }: { name: string; children: ReactNode }) {
  return <label className="block text-xs font-semibold text-ink-soft">{name}{children}</label>;
}
