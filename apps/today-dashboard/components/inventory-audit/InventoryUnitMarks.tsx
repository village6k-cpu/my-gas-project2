"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { authFetch } from "@/lib/data/authFetch";
import { InventoryAuditReview } from "@/components/inventory-audit/InventoryAuditReview";
import { InventorySerialTable } from "@/components/inventory-audit/InventorySerialTable";
import { countAuditUnits, currentAuditCheck, isReturnZone, RETURN_ZONE, type AuditCondition } from "@/lib/inventory-audit/unitCounts";
import { FX3_EQUIPMENT_ID, FX3_LETTERS, UNIT_PHOTO_SLOTS, type UnitPhotoSlot } from "@/lib/inventory-audit/fieldEvidence";
import { compressInventoryAuditEvidence } from "@/lib/inventory-audit/compressEvidence";
import type { CurrentCheckoutRef, CurrentCheckouts } from "@/lib/inventory-audit/currentCheckouts";
import { reservationDay, timeLabel } from "@/lib/domain/status";
import { readFieldWorkspace, serialKey, WORKSPACE_KEY, WORKSPACE_SCROLL_KEY, writeFieldWorkspace, type SerialReference } from "@/lib/inventory-audit/fieldWorkspace";

type CatalogItem = { equipment_id: string; name: string; aliases: string[]; category: string | null; stock_total: number | null; stock_maint?: number };
type CatalogStatus = "loading" | "ready" | "unavailable";
type Details = { equipmentId: string | null; componentName: string; description: string; location: string; condition: AuditCondition; serial: string; previousMark: string; note: string };
type Unit = Details & { unitNo: number; code: string; fieldLabel?: string; markedAt: string | null; hasPhoto: boolean; photoSlots: UnitPhotoSlot[]; voidReason: string; revision: number };
type Filter = "all" | "pending" | "review" | "reconcile";
type LegacySession = { id: string; started_at: string };
type AuditCheck = { equipment_id: string; result: CheckResult; note: string; unit_numbers: number[]; checked_at: string; counted_total: number | null };
type CheckDraft = { equipmentId: string; result: CheckResult; note: string; total: string; applyToLedger: boolean; mode: "quantity" | "exception" };
type CheckResult = "checked" | "rented" | "offsite" | "not_found" | "uncertain";
type NewLabel = Pick<Unit, "code" | "fieldLabel" | "serial" | "location">;
type WorkspaceResume = {
  checkDraft: CheckDraft | null;
  filter: Filter;
  search: string;
  returnZoneEquipment: string | null;
  masterSearch: string;
  masterCategory: string;
  selectedEquipmentId: string | null;
  outOnly: boolean;
  visibleLimit: number;
  expanded: number | null;
  draft: Details | null;
  editing: Unit | null;
  quantity: string;
  requestId: string;
  itemSearch: string;
  separateLocations: boolean;
  perUnitLocations: Record<number, string>;
  locationDraft: { unitNo: number; location: string } | null;
  newLabels: NewLabel[];
  newLabelsEquipmentId: string | null;
  extraSerials: Record<number, string>;
  comparingSerials: boolean;
  fx3Letter: string;
  selectedReference: SerialReference | null;
};

const CHECK_RESULTS: Record<CheckResult, string> = {
  checked: "현장 확인 완료", rented: "반납 확인 대기", offsite: "외부 수리·보관", not_found: "보관 위치 확인 · 실물 없음", uncertain: "위치·수량 확인 필요",
};
const NO_NUMBERS: number[] = [];
const PHOTO_LABELS: Record<UnitPhotoSlot, string> = {
  location: "재고 위치 사진", serial: "시리얼 번호 사진", extra: "추가 사진",
};
const COMPLETE_BADGE = "shrink-0 rounded-full bg-checkin-bg px-2.5 py-1 text-xs font-bold text-checkin-fg";

const CONDITIONS: Record<AuditCondition, string> = { unknown: "상태 미확인", normal: "정상 확인", damaged: "파손·격리", repair: "정비 중" };
const FILTERS: Record<Filter, string> = { reconcile: "장비마스터", all: "실사 기록", pending: "부착 대기", review: "확인 필요" };
const EMPTY: Details = { equipmentId: null, componentName: "", description: "", location: "", condition: "unknown", serial: "", previousMark: "", note: "" };
const INPUT = "mt-1 w-full rounded-lg bg-white px-3 py-2.5 text-sm text-ink ring-1 ring-line";
const BUTTON = "tap rounded-lg bg-white px-3 py-2.5 text-xs font-bold text-brand-700 ring-1 ring-brand-200 disabled:opacity-40";
const PRIMARY = "tap rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40";
const CHECKOUT_ISSUES = { name: "품목 연결 확인", quantity: "수량 확인", packing: "구성품 반출 확인" };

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

export function InventoryUnitMarks({ active = true, storageScope, catalog, catalogStatus, onReloadCatalog, onLegacyLockChange, onOpenLedger }: {
  active?: boolean;
  storageScope: string | null;
  catalog: CatalogItem[];
  catalogStatus: CatalogStatus;
  onReloadCatalog(): void;
  onLegacyLockChange(locked: boolean): void;
  onOpenLedger(): void;
}) {
  const workspaceKey = storageScope ? `${WORKSPACE_KEY}:${storageScope}` : null;
  const scrollKey = storageScope ? `${WORKSPACE_SCROLL_KEY}:${storageScope}` : null;
  const [resume] = useState(() => workspaceKey ? readFieldWorkspace<WorkspaceResume>(workspaceKey) : null);
  const [ledgerLocked, setLedgerLocked] = useState<boolean | null>(null);
  const [history, setHistory] = useState<LegacySession[]>([]);
  const [priorId, setPriorId] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const data = await request("?view=legacy");
      setLedgerLocked(data.locked);
      onLegacyLockChange(data.locked);
      setHistory(data.history);
    } catch {
      // 원장 쓰기 권한은 기존 서버 정책에서도 확인한다.
    }
  }, [onLegacyLockChange]);

  useEffect(() => { void loadHistory(); }, [loadHistory]);

  const [units, setUnits] = useState<Unit[]>([]);
  const [checks, setChecks] = useState<Record<string, AuditCheck>>({});
  const [checkDraft, setCheckDraft] = useState<CheckDraft | null>(resume?.checkDraft ?? null);
  const [owner, setOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<Filter>(resume?.filter ?? "reconcile");
  const [search, setSearch] = useState(resume?.search ?? "");
  const [returnZoneEquipment, setReturnZoneEquipment] = useState<string | null>(resume?.returnZoneEquipment ?? null);
  const [masterSearch, setMasterSearch] = useState(resume?.masterSearch ?? "");
  const [masterCategory, setMasterCategory] = useState(resume?.masterCategory ?? "카메라");
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<string | null>(resume?.selectedEquipmentId ?? null);
  const [outOnly, setOutOnly] = useState(resume?.outOnly ?? false);
  const [checkoutState, setCheckoutState] = useState<CurrentCheckouts | "unavailable" | null>(null);
  const [loadingCheckouts, setLoadingCheckouts] = useState(false);
  const checkoutRequest = useRef(false);
  const workspace = useRef<HTMLElement>(null);
  const selectedTitle = useRef<HTMLHeadingElement>(null);
  const focusSelected = useRef(false);
  const [initialScroll] = useState(() => scrollKey ? readFieldWorkspace<number>(scrollKey) ?? 0 : 0);
  const scrollPosition = useRef(initialScroll);
  const draftDialog = useRef<HTMLDialogElement>(null);
  const [visibleLimit, setVisibleLimit] = useState(resume?.visibleLimit ?? 50);
  const [expanded, setExpanded] = useState<number | null>(resume?.expanded ?? null);
  const [verifiedCode, setVerifiedCode] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [photoPreview, setPhotoPreview] = useState<{ unitNo: number; slot: UnitPhotoSlot; url: string } | null>(null);
  const [draft, setDraft] = useState<Details | null>(resume?.draft ?? null);
  const [editing, setEditing] = useState<Unit | null>(resume?.editing ?? null);
  const [quantity, setQuantity] = useState(resume?.quantity ?? "1");
  const [requestId, setRequestId] = useState(resume?.requestId ?? "");
  const [itemSearch, setItemSearch] = useState(resume?.itemSearch ?? "");
  const [separateLocations, setSeparateLocations] = useState(resume?.separateLocations ?? false);
  const [perUnitLocations, setPerUnitLocations] = useState<Record<number, string>>(resume?.perUnitLocations ?? {});
  const [locationDraft, setLocationDraft] = useState<WorkspaceResume["locationDraft"]>(resume?.locationDraft ?? null);
  const [newLabels, setNewLabels] = useState<NewLabel[]>(resume?.newLabels ?? []);
  const [newLabelsEquipmentId, setNewLabelsEquipmentId] = useState<string | null>(resume?.newLabelsEquipmentId ?? null);
  const [extraSerials, setExtraSerials] = useState<Record<number, string>>(resume?.extraSerials ?? {});
  const [serialReferences, setSerialReferences] = useState<Record<string, SerialReference[] | null>>({});
  const serialRequests = useRef(new Set<string>());
  const [serialReferenceEquipmentIds, setSerialReferenceEquipmentIds] = useState<Set<string>>(new Set());
  const [comparingSerials, setComparingSerials] = useState(resume?.comparingSerials ?? false);
  const [fx3Letter, setFx3Letter] = useState(resume?.fx3Letter ?? "");
  const [selectedReference, setSelectedReference] = useState<SerialReference | null>(resume?.selectedReference ?? null);

  useEffect(() => {
    if (!workspaceKey) return;
    writeFieldWorkspace(workspaceKey, {
      checkDraft, filter, search, returnZoneEquipment, masterSearch, masterCategory, selectedEquipmentId, outOnly,
      visibleLimit, expanded, draft, editing: draft ? editing : null, quantity, requestId, itemSearch, separateLocations,
      perUnitLocations, locationDraft, newLabels, newLabelsEquipmentId, extraSerials, comparingSerials, fx3Letter, selectedReference,
    } satisfies WorkspaceResume);
  }, [workspaceKey, checkDraft, filter, search, returnZoneEquipment, masterSearch, masterCategory, selectedEquipmentId, outOnly,
    visibleLimit, expanded, draft, editing, quantity, requestId, itemSearch, separateLocations, perUnitLocations,
    locationDraft, newLabels, newLabelsEquipmentId, extraSerials, comparingSerials, fx3Letter, selectedReference]);

  const draftOpen = active && draft !== null && !loading && !loadFailed;
  const referenceEquipment = draft?.equipmentId;
  const selectedReferences = selectedEquipmentId ? serialReferences[selectedEquipmentId] : undefined;
  const draftReferences = referenceEquipment ? serialReferences[referenceEquipment] : undefined;
  const loadSerialReferences = useCallback((equipmentId: string) => {
    if (serialRequests.current.has(equipmentId)) return;
    serialRequests.current.add(equipmentId);
    void request("?view=serial-references&equipmentId=" + encodeURIComponent(equipmentId))
      .then((data: { references: SerialReference[] }) => {
        setSerialReferences(previous => ({ ...previous, [equipmentId]: data.references }));
      })
      .catch(() => { setSerialReferences(previous => ({ ...previous, [equipmentId]: null })); })
      .finally(() => { serialRequests.current.delete(equipmentId); });
  }, []);
  useEffect(() => {
    if (!active) return;
    if (selectedEquipmentId && selectedReferences === undefined) loadSerialReferences(selectedEquipmentId);
    if (referenceEquipment && draftReferences === undefined) loadSerialReferences(referenceEquipment);
  }, [active, referenceEquipment, draftReferences, selectedEquipmentId, selectedReferences, loadSerialReferences]);
  useEffect(() => {
    const dialog = draftDialog.current;
    if (!dialog) return;
    if (draftOpen && !dialog.open) dialog.showModal();
    if (!draftOpen && dialog.open) dialog.close();
  }, [draftOpen]);

  const readyToRestoreScroll = !loading && catalogStatus !== "loading" &&
    (filter !== "reconcile" || !selectedEquipmentId || selectedReferences !== undefined || loadFailed);
  useEffect(() => {
    if (!active || !readyToRestoreScroll) return;
    const container = window.matchMedia("(min-width: 1024px)").matches
      ? workspace.current?.closest<HTMLElement>("[data-dashboard-scroll]") ?? window : window;
    container.scrollTo({ top: scrollPosition.current, behavior: "instant" });
    const remember = () => {
      scrollPosition.current = container instanceof HTMLElement ? container.scrollTop : window.scrollY;
      if (scrollKey) writeFieldWorkspace(scrollKey, scrollPosition.current);
    };
    container.addEventListener("scroll", remember, { passive: true });
    return () => container.removeEventListener("scroll", remember);
  }, [active, readyToRestoreScroll, scrollKey]);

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
    if (!active || filter !== "reconcile") return;
    const refreshVisible = () => { if (!document.hidden) void loadCheckouts(); };
    refreshVisible();
    const timer = window.setInterval(refreshVisible, 60_000);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [active, filter, loadCheckouts]);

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
  const selectedEquipment = catalog.find((item) => item.equipment_id === selectedEquipmentId);
  const selectedUnits = useMemo(() => units.filter(unit => unit.equipmentId === selectedEquipmentId), [units, selectedEquipmentId]);
  const isModelSearch = Boolean(masterSearch.trim());
  const reconciliationItems = catalog.filter((item) =>
    (isModelSearch || !selectedCategory || catalogCategory(item) === selectedCategory) && matchesItem(item, masterSearch) &&
    (isModelSearch || !outOnly || !checkouts || (checkouts.items[item.equipment_id]?.quantity ?? 0) > 0));
  useEffect(() => {
    if (active && focusSelected.current && selectedEquipment && filter === "reconcile") {
      focusSelected.current = false;
      workspace.current?.scrollIntoView({ block: "start" });
      selectedTitle.current?.focus({ preventScroll: true });
    }
  }, [active, selectedEquipment, filter]);
  const linkedItem = draft?.equipmentId ? catalog.find((item) => item.equipment_id === draft.equipmentId) : undefined;
  const canBatch = draft && !editing && draft.equipmentId && !draft.componentName && !draft.previousMark.trim() && draft.condition !== "damaged";
  const requestedQuantity = Number(quantity);
  const batchSize = canBatch && Number.isInteger(requestedQuantity) && requestedQuantity >= 2 && requestedQuantity <= 25
    ? requestedQuantity : 1;
  const draftSerials = draft ? Array.from({ length: batchSize }, (_, index) => index === 0 ? draft.serial : extraSerials[index] ?? "") : [];
  const trackEachPosition = batchSize > 1 && separateLocations;
  const matchingReferences = draftReferences === undefined ? null : { rows: draftReferences };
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
  const fx3Connecting = comparingSerials && referenceEquipment === FX3_EQUIPMENT_ID;
  const fx3UnitsByLabel = new Map(fx3Connecting ? units.filter((unit) =>
    unit.equipmentId === FX3_EQUIPMENT_ID && !unit.voidReason && !unit.componentName
  ).map((unit) => [unit.fieldLabel, unit]) : []);
  const fx3Target = fx3UnitsByLabel.get(`${FX3_EQUIPMENT_ID} ${fx3Letter}`);
  const fx3SerialRecord = fx3Connecting && draft ? existingBySerial.get(serialKey(draft.serial)) : undefined;
  const fx3Relabel = !fx3Target && fx3SerialRecord && !fx3SerialRecord.componentName && !fx3SerialRecord.markedAt;
  const fx3OtherRecord = fx3SerialRecord && fx3SerialRecord.unitNo !== fx3Target?.unitNo && !fx3Relabel;

  function selectFx3Letter(letter: string) {
    const unit = fx3UnitsByLabel.get(`${FX3_EQUIPMENT_ID} ${letter}`);
    setFx3Letter(letter);
    setRequestId(crypto.randomUUID());
    setDraft((previous) => previous && { ...previous, serial: unit?.serial ?? "", location: unit?.location ?? "" });
    setError("");
  }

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
    setFx3Letter("");
    setSelectedReference(null);
    setEditing(unit ?? null);
    setQuantity("1");
    setExtraSerials({});
    setSeparateLocations(false);
    setPerUnitLocations({});
    setRequestId(crypto.randomUUID());
    setDraft(unit ?? { ...EMPTY, equipmentId: item?.equipment_id ?? null, description: item?.name ?? "" });
  }

  function registerReference(item: CatalogItem, reference: SerialReference) {
    openDraft(undefined, item);
    const componentName = reference.scope === "component" ? reference.componentName : "";
    setDraft({
      ...EMPTY, equipmentId: item.equipment_id, serial: reference.serial, componentName,
      description: componentName ? `${item.name} · ${componentName}` : item.name,
    });
  }

  function checkReference(item: CatalogItem, reference: SerialReference) {
    if (item.equipment_id === FX3_EQUIPMENT_ID && reference.scope === "unit" && FX3_LETTERS.includes(reference.label)) {
      openDraft(undefined, item, true);
      setFx3Letter(reference.label);
      const target = selectedUnits.find(unit => !unit.voidReason && !unit.componentName &&
        unit.fieldLabel === `${FX3_EQUIPMENT_ID} ${reference.label}`);
      setDraft({ ...EMPTY, equipmentId: item.equipment_id, description: item.name,
        serial: target?.serial || reference.serial, location: target?.location || "" });
    } else if (reference.scope === "unit" && unitsWithoutSerial.has(item.equipment_id)) {
      openDraft(undefined, item, true);
      setSelectedReference(reference);
    } else {
      registerReference(item, reference);
    }
  }

  function showItemUnits(equipmentId: string, returnZoneOnly = false) {
    setSearch(equipmentId);
    setReturnZoneEquipment(returnZoneOnly ? equipmentId : null);
    setFilter("all");
    setVisibleLimit(50);
    workspace.current?.scrollIntoView({ block: "start" });
  }

  function showSerialRecord(unit: Unit) {
    if (saving || !unit.equipmentId) return;
    if (filter !== "reconcile" || selectedEquipmentId !== unit.equipmentId) {
      showItemUnits(unit.equipmentId);
      setSearch(unit.code);
    }
    setExpanded(unit.unitNo);
    setLocationDraft(null);
    setVerifiedCode(false);
    setPhotoPreview(null);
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

  async function saveFx3Link(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !fx3Letter || fx3OtherRecord) return;
    const existing = fx3Target ?? (fx3Relabel ? fx3SerialRecord : undefined);
    await perform(async () => {
      const { unit } = await request("", jsonRequest(existing ? "PATCH" : "POST", {
        action: "fx3-link", requestId, letter: fx3Letter, serial: draft.serial, location: draft.location,
        ...(existing && {
          unitNo: existing.unitNo, revision: existing.revision, originalLabel: existing.fieldLabel || existing.code,
          relabelConfirmed: Boolean(fx3Relabel),
        }),
      }));
      merge([unit]);
      showSerialRecord(unit);
      setNotice(physicalLabel(unit) + " · 시리얼을 연결했어요. 위치와 시리얼 사진을 추가할 수 있어요.");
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
        setNewLabelsEquipmentId(draft.equipmentId);
        if (filter !== "reconcile" || !selectedEquipmentId || selectedEquipmentId !== draft.equipmentId) {
          setSearch(draft.equipmentId ?? "");
          setReturnZoneEquipment(null);
          setFilter("pending");
          setVisibleLimit(50);
          setExpanded(issued.length === 1 ? issued[0].unitNo : null);
          setVerifiedCode(false);
          setVoidReason("");
          setPhotoPreview(null);
        }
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
    const { equipmentId, result, note, total, applyToLedger } = checkDraft;
    const countedTotal = result === "checked" && total.trim() ? Number(total) : null;
    const updateLedger = result === "checked" && applyToLedger;
    if (result === "checked" && countedTotal === null) return;
    await perform(async () => {
      const saved = await request("", jsonRequest("PATCH", {
        equipmentId, result, note, action: "audit-check",
        unitNumbers: byItem.get(equipmentId)?.unitNumbers ?? NO_NUMBERS,
        previousCheckedAt: checks[equipmentId]?.checked_at ?? null,
        countedTotal, applyToLedger: updateLedger,
        expectedLedgerTotal: catalog.find((item) => item.equipment_id === equipmentId)?.stock_total ?? null,
      }));
      setChecks((previous) => ({ ...previous, [equipmentId]: saved.check }));
      setCheckDraft(null);
      if (updateLedger) onReloadCatalog();
      setNotice(countedTotal === null ? "품목별 실사 결과를 저장했어요."
        : `실사 완료 · ${countedTotal}개 저장${updateLedger ? " · 대장에도 반영" : ""}`);
    });
  }

  function isComplete(equipmentId: string) {
    const check = checks[equipmentId];
    return !loading && !loadFailed && check?.result === "checked" &&
      currentAuditCheck(check, byItem.get(equipmentId)?.unitNumbers ?? NO_NUMBERS);
  }

  function exportResults() {
    const rows = [["품목 ID", "품목명", "원장", "실사 수량", "부착 완료", "정상", "정비 중", "파손", "상태 미확인", "확인 결과", "확인 근거", "위치"]];
    for (const item of catalog) {
      const counts = byItem.get(item.equipment_id);
      const check = checks[item.equipment_id];
      const current = check && currentAuditCheck(check, counts?.unitNumbers ?? NO_NUMBERS);
      const actual = current && check.result === "checked" ? check.counted_total : null;
      rows.push([
        item.equipment_id, item.name, String(item.stock_total ?? ""), String(actual ?? counts?.found ?? (current && ["checked", "not_found"].includes(check.result) ? 0 : "")),
        String(counts?.marked ?? 0), String(counts?.conditions.normal ?? 0), String(counts?.conditions.repair ?? 0),
        String(counts?.conditions.damaged ?? 0), String(counts?.conditions.unknown ?? 0),
        current ? CHECK_RESULTS[check.result] : check ? "기록 변경 · 재대조" : counts ? "실물 기록 있음" : "미확인",
        check?.note ?? "", counts ? [...counts.locations].join(" / ") : "",
      ]);
    }
    downloadCsv(rows, "빌리지-실사-품목별.csv");
  }

  function savePhoto(unit: Unit, slot: UnitPhotoSlot, file: File) {
    return perform(async () => {
      const image = await compressInventoryAuditEvidence(file);
      const saved = await request(`?unitNo=${unit.unitNo}&revision=${unit.revision}&slot=${slot}`,
        { method: "PUT", headers: { "content-type": "image/jpeg" }, body: image });
      merge([saved.unit]);
      setPhotoPreview(null);
      setNotice(physicalLabel(unit) + " · " + PHOTO_LABELS[slot] + " 저장 완료");
    });
  }

  function viewPhoto(unit: Unit, slot: UnitPhotoSlot) {
    return perform(async () => {
      const data = await request(`?photo=${unit.unitNo}&slot=${slot}`);
      setPhotoPreview({ unitNo: unit.unitNo, slot, url: data.photoUrl });
    });
  }

  function toggle(unit: Unit) {
    setExpanded(expanded === unit.unitNo ? null : unit.unitNo);
    setVerifiedCode(false);
    setVoidReason("");
    setPhotoPreview(null);
    setError("");
  }

  function renderUnitDetails(unit: Unit) {
    return (
      <div className="mt-2 space-y-2 border-t border-line pt-2 text-xs">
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
        </>}
        {(!unit.voidReason || unit.hasPhoto) && <fieldset className="space-y-2 rounded-lg border border-line p-2.5">
          <legend className="px-1 font-bold">실사 사진 · {unit.photoSlots.length}/3장</legend>
          <p className="text-ink-soft">보관 위치와 본체 S/N을 각각 찍어요.</p>
          {UNIT_PHOTO_SLOTS.map((slot) => {
            const attached = unit.photoSlots.includes(slot);
            if (unit.voidReason && !attached) return null;
            return <div key={slot} className="space-y-1 border-t border-line pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b>{PHOTO_LABELS[slot]}</b>
                <div className="flex items-center gap-2">
                  {attached && <button type="button" disabled={saving} className={BUTTON}
                    aria-label={PHOTO_LABELS[slot] + " 보기"} onClick={() => void viewPhoto(unit, slot)}>보기</button>}
                  {!unit.voidReason && <label className={BUTTON + " cursor-pointer focus-within:ring-2 " + (saving ? "opacity-40" : "")}>
                    {attached ? "바꾸기" : "첨부"}
                    <input type="file" className="sr-only" aria-label={PHOTO_LABELS[slot] + " " + (attached ? "바꾸기" : "첨부")}
                      accept="image/*" disabled={saving} onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void savePhoto(unit, slot, file);
                      }} />
                  </label>}
                </div>
              </div>
              {photoPreview?.unitNo === unit.unitNo && photoPreview.slot === slot &&
                <a href={photoPreview.url} target="_blank" rel="noreferrer" className="block py-1 font-bold text-brand-700 underline">
                  {PHOTO_LABELS[slot]} 열기
                </a>}
            </div>;
          })}
        </fieldset>}
        {owner && !unit.voidReason && <details>
          <summary className="cursor-pointer text-ink-mute">잘못 발급한 번호 취소</summary>
          <Field name="취소 사유"><input className={INPUT} maxLength={400} value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="예: 같은 실물을 두 번 발급함" /></Field>
          <button className={BUTTON + " mt-2"} disabled={saving || !voidReason.trim()} onClick={() => void action(unit, "void")}>번호 발급 취소</button>
        </details>}
      </div>
    );
  }

  return (
    <section ref={workspace} aria-labelledby="audit-workspace-title" className="mx-auto max-w-5xl scroll-mt-4 space-y-3">
      <header className="flex min-h-10 items-center justify-between gap-2">
        <h2 id="audit-workspace-title" className="text-lg font-bold text-ink">재고 실사</h2>
        {filter !== "reconcile" && <button type="button" className={BUTTON} onClick={() => {
          focusSelected.current = Boolean(selectedEquipment);
          setFilter("reconcile");
          setReturnZoneEquipment(null);
        }}>{selectedEquipment ? "이 장비로 돌아가기" : "장비 찾기로"}</button>}
      </header>
      {!draft && error && <p role="alert" className="rounded-lg bg-attention-bg p-3 text-sm font-semibold text-attention-fg">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-checkin-bg p-3 text-xs font-semibold text-checkin-fg">{notice}</p>}
      {loadFailed && <button className={BUTTON} disabled={saving || loading} onClick={() => void load()}>목록 다시 불러오기</button>}
      <dialog
        ref={draftDialog}
        aria-labelledby="audit-draft-title"
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-11/12 max-w-xl overflow-y-auto rounded-xl bg-white p-4 text-ink shadow-pop backdrop:bg-ink/40"
        onCancel={(event) => { event.preventDefault(); dismissDraft(); }}
      >
        {draft && fx3Connecting ? <form onSubmit={saveFx3Link} className="space-y-3">
          <h3 id="audit-draft-title" className="text-base font-bold">FX3 라벨·시리얼 연결</h3>
          <Field name="1. 실물에 붙일 라벨"><select className={INPUT} required value={fx3Letter}
            disabled={saving} onChange={(event) => selectFx3Letter(event.target.value)}>
            <option value="">A~Z 중 선택</option>
            {FX3_LETTERS.map((letter) => <option value={letter} key={letter}>{letter}</option>)}
          </select></Field>
          {fx3Letter && <>
            <section className="space-y-2 rounded-lg bg-paper p-3" aria-label="제조사 시리얼 선택">
              <h4 className="text-xs font-semibold">2. 본체에 적힌 제조사 시리얼</h4>
              <p className="text-xs text-ink-soft">본체의 S/N과 같은 번호를 눌러요. 목록에 없으면 직접 적어요.</p>
              {!matchingReferences && <p role="status" className="text-xs text-ink-soft">기존 시리얼을 불러오는 중…</p>}
              {matchingReferences?.rows === null && <p className="text-xs text-attention-fg">기존 시리얼 목록을 불러오지 못했어요.</p>}
              <div className="flex flex-wrap gap-2">
                {unitReferences.map(({ serial }) => {
                  const picked = serialKey(serial) === serialKey(draft.serial);
                  const recorded = existingBySerial.get(serialKey(serial));
                  return <button key={serial} type="button" className={picked ? PRIMARY + " text-xs" : BUTTON}
                    disabled={saving} aria-pressed={picked} onClick={() => setDraft({
                      ...draft, serial, location: draft.location || (!fx3Target ? recorded?.location ?? "" : ""),
                    })}>{serial}</button>;
                })}
              </div>
              <Field name="제조사 시리얼"><input className={INPUT} required maxLength={100} value={draft.serial}
                autoCapitalize="characters" autoComplete="off" disabled={saving}
                onChange={(event) => setDraft({ ...draft, serial: event.target.value })} /></Field>
              {fx3OtherRecord && <p className="text-xs text-attention-fg">
                이 시리얼은 {physicalLabel(fx3SerialRecord)}에 연결돼 있어요. <button type="button" className="underline"
                  onClick={() => showSerialRecord(fx3SerialRecord)}>기존 기록 보기</button>
              </p>}
              {fx3Relabel && <p className="text-xs font-semibold text-ink-soft">
                저장하면 {physicalLabel(fx3SerialRecord)}의 기존 기록과 사진을 {fx3Letter} 라벨로 옮겨요.
              </p>}
            </section>
            <LocationInput label="3. 지금 있는 위치" value={draft.location} onChange={(location) => setDraft({ ...draft, location })} />
          </>}
          {error && <p role="alert" className="rounded-lg bg-attention-bg p-2 text-xs text-attention-fg">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={PRIMARY}
              disabled={saving || !fx3Letter || !draft.serial.trim() || !draft.location.trim() || Boolean(fx3OtherRecord)}>
              {saving ? "저장 중…" : fx3Relabel ? `${fx3Letter} 라벨로 바꾸고 저장` : "연결 저장"}
            </button>
            <button type="button" className={BUTTON} disabled={saving} onClick={dismissDraft}>닫기</button>
          </div>
        </form> : draft && comparingSerials ? <section className="space-y-3">
          <h3 id="audit-draft-title" className="text-sm font-bold">기존 시리얼 대조·연결</h3>
          <p className="text-sm font-semibold">{linkedItem?.name ?? draft.description}</p>
          {!selectedReference && <p className="text-xs leading-relaxed text-ink-soft">본체에 적힌 제조사 시리얼과 같은 번호를 골라요.</p>}
          {!matchingReferences && <p role="status" className="text-xs text-ink-soft">기존 시리얼을 불러오는 중…</p>}
          {matchingReferences?.rows === null && <p role="alert" className="text-xs text-attention-fg">기존 시리얼을 불러오지 못했어요. 목록으로 돌아갔다가 다시 열어 주세요.</p>}
          {matchingReferences?.rows && unitReferences.length === 0 && <p className="text-xs text-ink-soft">이 품목은 연결할 시트 시리얼이 없어요. 실물 기록을 열어 확인한 번호를 적을 수 있어요.</p>}
          {!selectedReference && <div className="flex flex-wrap gap-2">
            {unitReferences.map((reference) => {
              const registered = existingBySerial.get(serialKey(reference.serial));
              return <button key={reference.serial} type="button" className={BUTTON} disabled={saving} onClick={() => {
                  if (registered) showSerialRecord(registered);
                  else setSelectedReference(reference);
                }}>
                {reference.label && `${reference.label} · `}{reference.serial}{registered && ` · ${physicalLabel(registered)} 보기`}
              </button>;
            })}
          </div>}
          {selectedReference && <div className="space-y-2 rounded-lg bg-paper p-3 text-xs">
            <p className="font-bold">시리얼 {selectedReference.serial}을 연결할 기존 라벨</p>
            <button type="button" className="tap min-h-9 font-semibold text-brand-700 underline" disabled={saving}
              onClick={() => setSelectedReference(null)}>다른 시리얼 선택</button>
            {!!linkTargets.length && <p className="text-ink-soft">실물의 라벨이나 기존 기록을 확인한 뒤 연결해요. 시트의 A·B 표시는 대조할 때 참고할 수 있어요.</p>}
            {[...linkTargets].sort((a, b) => physicalLabel(a).localeCompare(physicalLabel(b), "ko", { numeric: true })).map((unit) => (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2" key={unit.unitNo}>
                <span><b>{physicalLabel(unit)}</b><span className="ml-2 text-ink-soft">{unit.location}</span></span>
                <button className={BUTTON} type="button" disabled={saving} onClick={() => void linkSerial(unit, selectedReference)}>이 라벨에 연결</button>
              </div>
            ))}
            {linkTargets.length === 0 && <p className="text-ink-soft">시리얼이 비어 있는 기존 실물 기록은 모두 확인했어요.</p>}
            {linkedItem && <button type="button" className={BUTTON} disabled={saving}
              onClick={() => registerReference(linkedItem, selectedReference)}>기존 라벨이 없는 실물로 등록</button>}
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
          {!editing && <p className="text-xs text-ink-soft">지금 앞에 있는 실물의 위치와 개수를 적어요.</p>}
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
          <LocationInput label={trackEachPosition ? "1번 실물 위치" : "현재 위치"} value={draft.location} onChange={(location) => setDraft((previous) => previous && { ...previous, location })} />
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
            <p className="text-xs leading-relaxed text-ink-soft">{editing ? "지금 손에 든 실물에 적힌 시리얼과 일치하는 것만 골라요." : "오늘 직접 본 실물에 적힌 시리얼과 일치하는 것만 골라요."}</p>
            <div className="flex flex-wrap gap-2">
              {unitReferences.map(({ serial }) => {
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
                    onClick={() => selectSerialReference(serial)}>{serial}</button>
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
            <Field name={draft.componentName ? "구성품 제조사 시리얼" : "제조사 시리얼 · 있으면"}><input className={INPUT} maxLength={100} required={Boolean(draft.componentName)} autoCapitalize="characters" value={draft.serial} onChange={(e) => setSerialAt(0, e.target.value)} /></Field>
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
          <details className="rounded-lg bg-paper p-3" open={editing || draft.condition === "damaged" ? true : undefined}>
            <summary className="cursor-pointer text-xs font-semibold">상태·기존 번호·메모</summary>
            <div className="mt-2 space-y-2">
              <Field name="실물 상태"><select className={INPUT} value={draft.condition} onChange={(e) => {
                const condition = e.target.value as AuditCondition;
                if (condition === "damaged") setQuantity("1");
                setDraft({ ...draft, condition });
              }}>{Object.entries(CONDITIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
              {batchSize === 1 && <Field name="기존 빌리지 번호 · 있으면"><input className={INPUT} maxLength={80} autoCapitalize="characters" value={draft.previousMark} onChange={(e) => setDraft({ ...draft, previousMark: e.target.value })} /></Field>}
              <Field name="현장 메모"><textarea className={INPUT} maxLength={400} required={draft.condition === "damaged"} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="빠진 구성품, 헷갈리는 부분, 파손 위치" /></Field>
            </div>
          </details>
          {error && <p role="alert" className="rounded-lg bg-attention-bg p-3 text-sm font-semibold text-attention-fg">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className={PRIMARY}>{saving ? "저장 중…" : editing ? "수정 저장" : "실사 저장·라벨 발급"}</button>
            <button type="button" disabled={saving} className={BUTTON} onClick={dismissDraft}>목록으로</button>
          </div>
        </form>}
      </dialog>
      {(filter === "pending" || (filter === "reconcile" && selectedEquipment && newLabelsEquipmentId === selectedEquipmentId)) &&
        newLabels.length > 0 && <div className="rounded-xl bg-brand-50 p-3 text-sm ring-1 ring-brand-200">
        <b>방금 발급한 번호</b>
        <ol className="mt-1 space-y-1 text-xs">
          {newLabels.map((label, index) => <li key={label.code} className="flex flex-wrap gap-x-2">
            <span>{index + 1}번 실물</span><b className="font-mono">{physicalLabel(label)}</b>{label.serial && <span className="break-all">시리얼 {label.serial}</span>}
            <span>{label.location}</span>
          </li>)}
        </ol>
        <div className="mt-2 flex flex-wrap gap-2">
          <button className={BUTTON} disabled={saving} onClick={() => void perform(async () => { await navigator.clipboard.writeText(newLabels.map(physicalLabel).join("\n")); setNotice("현장 라벨을 줄마다 복사했어요."); })}>라벨 복사</button>
          {filter === "reconcile" && selectedEquipmentId && <button className={BUTTON} disabled={saving} onClick={() => {
            showItemUnits(selectedEquipmentId);
            setFilter("pending");
          }}>부착 대기 보기</button>}
          <button type="button" className={BUTTON} onClick={() => setNewLabels([])}>닫기</button>
        </div>
      </div>}
      {filter !== "reconcile" && <nav aria-label="실물 기록 메뉴" className="flex flex-wrap gap-2">{(["all", "pending", "review"] as const).map((key) => (
        <button className={filter === key ? PRIMARY : BUTTON} aria-pressed={filter === key} key={key} onClick={() => {
          setFilter(key);
          if (returnZoneEquipment) setSearch("");
          setReturnZoneEquipment(null);
          setVisibleLimit(50);
        }}>{FILTERS[key]}</button>
      ))}</nav>}
      {filter !== "reconcile" && <>
        <input aria-label="실물 검색" className={INPUT} value={search} placeholder="빌리지 번호, 모델명, 위치, 시리얼 검색" onChange={(e) => { setSearch(e.target.value); setVisibleLimit(50); }} />
        {returnZoneEquipment && <button type="button" className={BUTTON} onClick={() => setReturnZoneEquipment(null)}>이 품목의 모든 위치 보기</button>}
        <div className="flex flex-wrap gap-2">
          <button disabled={loading || saving} className={BUTTON} onClick={() => void load()}>새로고침</button>
          <button disabled={loading || loadFailed || units.length === 0} className={BUTTON} onClick={() => exportUnits(units)}>실물별 CSV</button>
        </div>
      </>}
      {loading && (filter !== "reconcile" || selectedEquipment) && <p role="status" className="text-xs text-ink-mute">실사 기록을 불러오는 중…</p>}
      {filter === "reconcile" && <div className="space-y-3">
        {!selectedEquipment && <>
          <section className="space-y-3 rounded-xl bg-white p-4 ring-1 ring-line">
            <label className="block text-base font-bold">
              손에 든 장비를 찾아요
              <input type="search" aria-label="장비마스터 검색" className={INPUT + " py-3"} value={masterSearch}
                placeholder="모델명 검색 · 예: FX3" onChange={(event) => { setMasterSearch(event.target.value); setVisibleLimit(50); }} />
            </label>
            {catalogStatus === "loading" && <p role="status" className="text-sm text-ink-mute">장비 목록을 불러오는 중…</p>}
            {catalogStatus === "unavailable" && <p role="alert" className="text-sm text-attention-fg">
              장비 목록을 읽지 못했어요. <button type="button" className="font-semibold underline" onClick={onReloadCatalog}>다시 불러오기</button>
            </p>}
            {catalogStatus === "ready" && <div className="flex flex-wrap items-center justify-between gap-2">
              {isModelSearch ? <p className="text-xs font-semibold text-ink-soft">검색 결과 {reconciliationItems.length}종</p> :
                <label className="text-xs font-semibold text-ink-soft">
                  <select aria-label="장비 분류" className="tap rounded-lg bg-paper px-2 py-2 text-sm text-ink ring-1 ring-line"
                    value={selectedCategory} onChange={(event) => { setMasterCategory(event.target.value); setVisibleLimit(50); }}>
                    <option value="">전체 장비</option>
                    {categories.map(([category]) => <option key={category} value={category}>{category}</option>)}
                  </select>
                </label>}
              <button type="button" className="tap min-h-9 text-xs font-bold text-brand-700 underline"
                disabled={loading || loadFailed || saving} onClick={() => openDraft()}>모델을 모르겠어요</button>
            </div>}
          </section>
          <details className="rounded-lg px-2 py-1 text-xs">
            <summary className="cursor-pointer font-bold text-ink-soft">기록·관리{outOnly && checkouts && " · 반출 중만 표시"}</summary>
            <div className="mt-3 space-y-3">
              <p className="text-ink-mute">실사 {found}개 · 부착 {marked}개 · 부착 대기 {pending}개 · 확인 필요 {review}개{unassigned > 0 && ` · 품목 미연결 ${unassigned}개`}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={BUTTON} onClick={() => { setSearch(""); setReturnZoneEquipment(null); setFilter("all"); setVisibleLimit(50); }}>실물 기록</button>
                <button type="button" className={BUTTON} onClick={onOpenLedger}>재고관리대장</button>
                <button type="button" className={BUTTON} disabled={loading || loadFailed} onClick={exportResults}>품목별 실사 결과 CSV</button>
              </div>
              <label className="flex min-h-9 items-center gap-2 font-semibold">
                <input type="checkbox" checked={outOnly && Boolean(checkouts)} disabled={!checkouts} onChange={(event) => { setOutOnly(event.target.checked); setVisibleLimit(50); }} />
                목록에 반출 중인 장비만 표시
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={BUTTON} disabled={loadingCheckouts || loading || saving} onClick={() => {
                  void loadCheckouts();
                  void load();
                }}>반출·위치 새로고침</button>
                <span className="text-ink-mute">{checkouts ? `반출 조회 ${timeLabel(checkouts.checkedAt)}` : checkoutState === "unavailable" ? "반출 조회 실패" : "반출 불러오는 중…"}</span>
              </div>
              {checkouts && ([
                ["반출 내역 확인 필요", checkouts.exceptions],
                ["이전 거래의 품목·수량 확인 필요", checkouts.olderExceptions ?? []],
              ] as const).map(([label, exceptions]) => exceptions.length > 0 && <details key={label} className="rounded-lg bg-attention-bg p-2.5 text-attention-fg">
                <summary className="cursor-pointer font-semibold">{label} {exceptions.length}건</summary>
                <ul className="mt-2 max-h-48 space-y-1.5 overflow-auto">
                  {exceptions.map((entry, index) => <li key={index}>{entry.name || "품목명 없음"} · {entry.tradeId} · {CHECKOUT_ISSUES[entry.reason]}</li>)}
                </ul>
              </details>)}
              {history.length > 0 && <details>
                <summary className="cursor-pointer font-semibold">이전 실사 기록</summary>
                <div className="mt-2 flex flex-wrap gap-2">
                  {history.map((session) => (
                    <button key={session.id} type="button" className={BUTTON} onClick={() => setPriorId(session.id)}>
                      {new Date(session.started_at).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })} 기록 보기
                    </button>
                  ))}
                </div>
              </details>}
            </div>
          </details>
          {catalogStatus === "ready" && (reconciliationItems.length ? (
            <ul className="divide-y divide-line overflow-hidden rounded-xl bg-white ring-1 ring-line">
              {reconciliationItems.slice(0, visibleLimit).map((item) => {
                const completed = isComplete(item.equipment_id);
                const actual = completed ? checks[item.equipment_id].counted_total : null;
                const recorded = byItem.get(item.equipment_id)?.found ?? 0;
                return (
                  <li key={item.equipment_id}>
                    <button type="button" className="tap flex min-h-16 w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-paper"
                      onClick={() => {
                        focusSelected.current = true;
                        scrollPosition.current = 0;
                        if (scrollKey) writeFieldWorkspace(scrollKey, 0);
                        setSelectedEquipmentId(item.equipment_id);
                        setCheckDraft(null);
                      }}>
                      <span className="min-w-0">
                        <b className="block text-sm text-ink">{item.name}</b>
                        <span className="text-xs tabular-nums text-ink-mute">
                          {item.equipment_id} · {item.stock_total == null ? "대장 미기록" : `대장 ${item.stock_total}개`}
                          {actual !== null ? ` · 확정 ${actual}개` : recorded > 0 ? ` · 현장 기록 ${recorded}개` : ""}
                        </span>
                      </span>
                      {completed
                        ? <span className={COMPLETE_BADGE}>✓ 실사 완료</span>
                        : <span className="shrink-0 text-sm font-bold text-brand-700">{recorded > 0 ? "이어서" : "실사 시작"} ›</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : <p className="rounded-lg bg-white p-4 text-sm text-ink-mute">일치하는 장비가 없어요. 본체 표기와 맞는 모델명을 적어 주세요.</p>)}
          {catalogStatus === "ready" && reconciliationItems.length > visibleLimit &&
            <button className={BUTTON} onClick={() => setVisibleLimit(visibleLimit + 50)}>장비 더 보기</button>}
        </>}
        {selectedEquipment && <>
          <button type="button" className="tap min-h-10 px-1 text-sm font-bold text-brand-700"
            onClick={() => { setSelectedEquipmentId(null); setCheckDraft(null); }}>‹ 다른 장비 찾기</button>
          {(() => {
            const item = selectedEquipment;
            const counts = loading || loadFailed ? undefined : byItem.get(item.equipment_id);
            const componentCount = loading || loadFailed ? 0 : componentsByEquipment.get(item.equipment_id) ?? 0;
            const isFx3 = item.equipment_id === FX3_EQUIPMENT_ID;
            const completed = isComplete(item.equipment_id);
            const canLinkSerial = serialReferenceEquipmentIds.has(item.equipment_id) && unitsWithoutSerial.has(item.equipment_id);
            const check = loading || loadFailed ? undefined : checks[item.equipment_id];
            const actual = completed ? check?.counted_total : null;
            const basis = actual ?? item.stock_total;
            const current = check && currentAuditCheck(check, counts?.unitNumbers ?? NO_NUMBERS);
            const result = current ? CHECK_RESULTS[check.result] : check ? "실물 기록 변경 · 재대조" : null;
            const checkout = checkouts?.items[item.equipment_id];
            const out = checkout?.quantity ?? 0;
            const needsReview = checkout?.needsReview || (checkout?.lost ?? 0) > 0 || (basis != null && out > basis);
            const expected = checkouts && !needsReview && basis != null ? basis - out : "–";
            const quantitySuffix = catalogCategory(item) === "카메라" ? "대" : "개";
            return (
              <article key={item.equipment_id} className="space-y-4 rounded-xl bg-white p-3 text-xs ring-1 ring-line sm:p-4">
                <div className="sticky top-0 z-10 -mx-3 -mt-3 rounded-t-xl border-b border-line/60 bg-white px-3 py-2.5 sm:-mx-4 sm:-mt-4 sm:px-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 ref={selectedTitle} tabIndex={-1} className="text-lg font-bold outline-none">{item.name}</h3>
                    {completed ? <span className={COMPLETE_BADGE}>✓ 실사 완료</span>
                      : <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700">
                        {result || (counts?.found ? "실사 진행 중" : "실사 미확정")}
                      </span>}
                  </div>
                  <p className="mt-1 font-medium text-ink-mute">{item.equipment_id} · {catalogCategory(item)}</p>
                </div>
                <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-line bg-line/70 text-center xl:grid-cols-6">
                  {[
                    { title: "대장 보유", value: item.stock_total ?? "미기록" },
                    { title: "현장 기록", value: loading || loadFailed ? "–" : counts?.found ?? 0 },
                    { title: "확정 총수량", value: actual ?? "미확정", highlight: true },
                    { title: "매장 예상", value: expected },
                    { title: "현재 반출", value: checkouts ? out : "–" },
                    { title: "반납존 기록", value: counts?.inReturnZone ? <button type="button" className="text-brand-700 underline" onClick={() => showItemUnits(item.equipment_id, true)}>{counts.inReturnZone}</button>
                      : loading || loadFailed ? "–" : counts?.inReturnZone ?? 0 },
                  ].map(({ title, value, highlight }) => <div className={`px-1 py-2.5 ${highlight ? "bg-brand-50 text-brand-700" : "bg-paper text-ink"}`} key={title}>
                    <dt className="font-semibold">{title}</dt><dd className="mt-0.5 text-lg font-extrabold tabular-nums">{value}</dd>
                  </div>)}
                </dl>
                {(needsReview || checkoutState === "unavailable") && <p className="text-attention-fg">{checkoutState === "unavailable" ? "반출 수량을 불러오지 못했어요." : "반출 수량 확인 필요"}{!!checkout?.lost && ` · 분실 기록 ${checkout.lost}개`}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={BUTTON} disabled={loading || loadFailed || saving}
                    onClick={() => openDraft(undefined, item, isFx3)}>
                    {isFx3 ? "라벨·시리얼 연결" : "새 실물 등록"}
                  </button>
                  <button type="button" className={BUTTON} disabled={loading || loadFailed || saving} onClick={() => {
                    setError("");
                    setCheckDraft({ equipmentId: item.equipment_id, result: current && check.result !== "checked" ? check.result : "uncertain",
                      note: check?.note ?? "", total: String(actual ?? counts?.found ?? ""), applyToLedger: false, mode: "exception" });
                  }}>수량 차이·예외 기록</button>
                  {canLinkSerial && !isFx3 && <button type="button" className={BUTTON} disabled={loading || loadFailed || saving}
                    onClick={() => openDraft(undefined, item, true)}>기존 라벨에 시리얼 연결</button>}
                </div>
                {checkDraft?.equipmentId === item.equipment_id ? (
                  <form className="space-y-2 rounded-lg bg-paper p-3" onSubmit={saveCheck}>
                    {checkDraft.mode === "exception" && <Field name="확인 결과"><select className={INPUT} value={checkDraft.result}
                      onChange={(e) => setCheckDraft({ ...checkDraft, result: e.target.value as CheckResult, applyToLedger: false })}>
                      {Object.entries(CHECK_RESULTS).filter(([value]) => value !== "not_found" || !counts)
                        .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select></Field>}
                    {checkDraft.result === "checked" && <>
                      <Field name={`확인한 총 보유 수량 (${quantitySuffix})`}>
                        <input className={INPUT} type="number" inputMode="numeric" min={0} max={9999} step={1} required
                          value={checkDraft.total} onChange={(e) => setCheckDraft({ ...checkDraft, total: e.target.value })} />
                      </Field>
                      <p className="text-ink-soft">매장과 반납존, 반출 중인 장비까지 포함해 확인한 총수량을 적어요. 없으면 0을 적어요.</p>
                      {ledgerLocked === false && <label className="flex items-center gap-2 font-semibold">
                        <input type="checkbox" checked={checkDraft.applyToLedger}
                          onChange={(e) => setCheckDraft({ ...checkDraft, applyToLedger: e.target.checked })} />
                        대장 보유 수량에도 반영
                      </label>}
                      {ledgerLocked === true && item.stock_total !== Number(checkDraft.total) &&
                        <p className="text-ink-soft">이전 전수실사로 대장이 잠겨 있어요. 실사 수량은 지금 저장할 수 있어요.</p>}
                    </>}
                    <Field name={checkDraft.result === "checked" ? "메모 · 선택" : "확인 근거"}>
                      <input className={INPUT} maxLength={400} required={checkDraft.result !== "checked"} value={checkDraft.note}
                        onChange={(e) => setCheckDraft({ ...checkDraft, note: e.target.value })} />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                      <button type="submit" className={PRIMARY} disabled={saving}>
                        {checkDraft.result === "checked" ? "수량 저장·실사 완료" : "결과 저장"}
                      </button>
                      <button type="button" className={BUTTON} disabled={saving} onClick={() => setCheckDraft(null)}>닫기</button>
                    </div>
                  </form>
                ) : <button type="button" className={PRIMARY + " min-h-11"} disabled={loading || loadFailed || saving} onClick={() => {
                  setError("");
                  setCheckDraft({ equipmentId: item.equipment_id, result: "checked", note: check?.result === "checked" ? check.note : "",
                    total: String(actual ?? counts?.found ?? ""), applyToLedger: false, mode: "quantity" });
                }}>{completed ? "실사 수량 수정" : "실사 수량 입력"}</button>}
                <InventorySerialTable
                  references={selectedReferences} units={selectedUnits} unavailable={loadFailed} loading={loading}
                  disabled={loading || loadFailed || saving} onReload={() => loadSerialReferences(item.equipment_id)}
                  expandedUnitNo={expanded} renderUnitDetails={renderUnitDetails}
                  onOpenUnit={toggle} onCheckReference={reference => checkReference(item, reference)}
                />
                <details className="border-t border-line pt-2">
                  <summary className="cursor-pointer py-2 text-sm font-semibold text-ink-soft">반출 일정·상태 상세</summary>
                  <div className="mt-2 space-y-2">
                    <p className="text-ink-mute">부착 {loading || loadFailed ? "–" : counts?.marked ?? 0}{componentCount > 0 && ` · 구성품 실사 ${componentCount}개`}{item.stock_maint ? ` · 대장 정비 중 ${item.stock_maint}개` : ""}</p>
                    <p className="text-ink-mute">매장 예상에는 반납존이 포함돼요. 반납존 수량은 마지막 저장 위치 기준이에요.</p>
                    {checkouts && !!checkout?.rentals.length && <CheckoutRecords
                      title={`반출 내역 ${checkout.rentals.length}건 · 반납 예정`} rentals={checkout.rentals} checkedAt={checkouts.checkedAt} />}
                    {checkouts && !!checkout?.olderRentals?.length && <CheckoutRecords
                      title={`이전 반납 확인 필요 ${checkout.olderRentals.length}건`} rentals={checkout.olderRentals} checkedAt={checkouts.checkedAt} />}
                    {counts && <p className="text-ink-mute">정상 {counts.conditions.normal} · 정비 {counts.conditions.repair} · 파손 {counts.conditions.damaged} · 상태 미확인 {counts.conditions.unknown}</p>}
                    {result && check && <div><b>{result}</b>{check.note && <p className="mt-1 break-words text-ink-mute">{check.note}</p>}</div>}
                  </div>
                </details>
              </article>
            );
          })()}
        </>}
      </div>}
      {!loading && filter !== "reconcile" && displayed.length === 0 && <p className="rounded-lg bg-white p-4 text-sm text-ink-mute">아직 표시할 실사 기록이 없습니다.</p>}
      {filter !== "reconcile" && displayed.slice(0, visibleLimit).map((unit) => (
        <article key={unit.unitNo} className="rounded-xl bg-white p-3 ring-1 ring-line">
          <button className="flex w-full items-start justify-between gap-2 text-left" aria-expanded={expanded === unit.unitNo} disabled={saving} onClick={() => toggle(unit)}>
            <span className="min-w-0 break-words"><b className="text-sm">{physicalLabel(unit)} · {unit.description}</b><span className="mt-0.5 block text-xs text-ink-mute">{unit.location} · {CONDITIONS[unit.condition]}{!unit.equipmentId && " · 품목 확인 필요"}</span></span>
            <span className="shrink-0 rounded-full bg-paper px-2 py-1 text-xs font-bold">{unit.voidReason ? "발급 취소" : unit.markedAt ? "부착 완료" : "부착 대기"}</span>
          </button>
          {expanded === unit.unitNo && renderUnitDetails(unit)}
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
  const normalize = (value: string) => value.trim().toLowerCase().replace(/\s*[-–—~]\s*/g, "-");
  const key = normalize(search);
  return [item.name, item.equipment_id, item.category, ...item.aliases].some((value) => value && normalize(value).includes(key));
}

function Field({ name, children }: { name: string; children: ReactNode }) {
  return <label className="block text-xs font-semibold text-ink-soft">{name}{children}</label>;
}
