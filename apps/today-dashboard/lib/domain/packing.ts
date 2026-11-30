import type { EquipmentItem, ReturnCount, Trade } from "./types";

import { PACKING_PARTS, PACKING_BUNDLE_COVERAGE, ACCESSORY, CHOICE, MONITOR_MODELS, canonicalPart, registeredPart, partKey, templateFor } from "./packingCatalog";
export { PACKING_PARTS, MONITOR_MODELS } from "./packingCatalog";

export interface PackingEntry {
  id: string;
  device: string;
  name: string;
  partId: string; // 확인된 공용 규격 ID 또는 해당 줄만의 private ID
  qty: number;
  checked: boolean;
  sourceId?: string;
  ownerId?: string;
  unresolved?: boolean;
  modelDefault?: boolean;
  retired?: true; // 본체 교체로 종료된 이전 자동 구성품. 현재 장비에서 복원하지 않는다.
  custom?: boolean; // 이 예약의 해당 행에서만 집계하는 직접 입력 품목
}
export interface PackingManifest {
  version: number;
  schemaVersion?: 2;
  deviceModels?: Record<string, string>;
  phase: "draft" | "sealed";
  sources: { id: string; name: string; qty: number; device?: boolean }[];
  entries: PackingEntry[];
  counts: Record<string, ReturnCount>;
  note: string;
  sealedAt?: string;
}
export type PackingCommand =
  | { action: "start" }
  | { action: "save"; entries: PackingEntry[]; note: string }
  | { action: "seal" }
  | { action: "revise" }
  | { action: "refresh" }
  | { action: "reconcile"; ownerId: string; name: string; confirmed?: boolean }
  | { action: "model"; ownerId: string; model: string }
  | { action: "receive"; partId: string; count: ReturnCount };

/** 제외(0개)는 이미 의사결정이 끝난 품목이므로 준비 체크를 요구하지 않는다. */
export function packingEntryNeedsPreparation(e: PackingEntry): boolean {
  return e.qty > 0 && (!e.checked || !!e.unresolved || CHOICE.test(e.name));
}

/** 준비 목록의 예약 스냅샷과 현재 유효 장비를 비교한다. 확정된 반출 기록은 재작성하지 않는다. */
export function packingReservationChanges(t: Trade): string[] {
  const p=t.packing;
  if (!p || p.phase !== "draft") return [];
  const current=[...packingCandidates(t), ...packingDevices(t)];
  const changes: string[]=[];
  for (const source of p.sources) {
    const row=current.find(e=>e.scheduleId===source.id);
    if (!row) changes.push(`${source.name} 제외됨`);
    else if (row.name!==source.name || row.qty!==source.qty) changes.push(`${source.name} 변경됨`);
  }
  for (const row of current) if (!p.sources.some(s=>s.id===row.scheduleId)) changes.push(`${row.name} 추가됨`);
  return changes;
}

/** 예약 준비의 동기화 단계는 직원 버튼 없이 처리한다. 반출된 기준은 자동 변경하지 않는다. */
export function packingPreparationCommand(t: Trade): PackingCommand | undefined {
  if (!t.packing || packingStarted(t)) return;
  const replacement = packingDeviceReplacements(t)[0];
  if (replacement) return { action: "reconcile", ownerId: replacement.scheduleId, name: replacement.name };
  const staleModel = Object.keys(t.packing.deviceModels ?? {}).some(id => !packingDevices(t).some(e => e.scheduleId === id && needsDeviceModel(e)));
  const owners = new Set(packingDevices(t).map(e => e.scheduleId));
  const orphanedEntry = t.packing.entries.some(e => e.qty > 0 && e.ownerId && !owners.has(e.ownerId));
  if (packingNeedsUpgrade(t.packing) || packingReservationChanges(t).length || (t.packing.phase === "draft" && (staleModel || orphanedEntry || packingDuplicateDefaults(t).length))) return { action: "refresh" };
}

/** 체크만 바꾼 요청은 화면에 먼저 반영한다. 구성 변경·확정은 서버 응답을 기다린다. */
export function optimisticPackingCheck(t: Trade, version: number, command: PackingCommand): PackingManifest | undefined {
  const p=t.packing;
  if (!p || p.version!==version || p.phase!=="draft" || command.action!=="save" || command.note!==p.note || command.entries.length!==p.entries.length) return;
  const withoutCheck=(e: PackingEntry)=>JSON.stringify({...e,checked:false});
  if (!command.entries.every((e,i)=>typeof e.checked==="boolean" && withoutCheck(e)===withoutCheck(p.entries[i]))) return;
  return transitionPacking(t,command,new Date().toISOString());
}

function componentTokens(name: string) {
  // 괄호 안 쉼표는 구성품 설명이다. 괄호 밖 구분자만 분리한다.
  const text = name.replace(/SDI\s*\/\s*HDMI/gi, "SDI or HDMI");
  const tokens: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    if ("(（[".includes(text[i])) depth++;
    else if (")）]".includes(text[i])) depth = Math.max(0, depth - 1);
    else if (!depth && (text[i] === "," || (text[i] === "/" && /\s/.test(text[i-1] ?? "") && /\s/.test(text[i+1] ?? "")))) {
      tokens.push(text.slice(start, i).trim()); start = i + 1;
    }
  }
  tokens.push(text.slice(start).trim());
  // 과거 예약의 "58 업링 (3) 77 업링 (1)"도 명시된 수량만 해석한다.
  return tokens.flatMap(token => {
    const rings = [...token.matchAll(/(\d+\s*(?:mm\s*)?업링)\s*\((\d+)\)/gi)];
    return rings.length && !token.replace(/\d+\s*(?:mm\s*)?업링\s*\(\d+\)/gi, "").trim()
      ? rings.map(m => `${m[1]}*${m[2]}`) : [token];
  }).filter(Boolean);
}
function componentMatches(setName: string, label: string) {
  const template = templateFor(setName);
  const choices = /^(SDI|HDMI)$/i.test(label) ? template.map(r => ({...r, name: r.name.replace(/SDI\s*(?:or|\/)\s*HDMI/i, label.toUpperCase())})) : template;
  const key = (s: string) => partKey(s).replace(/(\d+)mm(?=업링)/g, "$1");
  return choices.filter(r => key(r.name) === key(label) || key(r.name).endsWith("용" + key(label)));
}
export function packingCandidates(t: Trade): EquipmentItem[] {
  return t.equipments.filter(e => e.isComponent && !e.isSetHeader && e.checkoutState !== "excluded" && !e.synthetic &&
    (ACCESSORY.test(e.name) || e.name.includes("용 ") || componentTokens(e.name).some(token =>
      componentMatches(e.setName ?? "", token.replace(/\s*[*×]\s*\d+\s*$/, "").trim()).some(r => !!registeredPart(r.name)))));
}
export function packingDevices(t: Trade) {
  const managed = new Set(packingCandidates(t).map(e => e.scheduleId));
  return t.equipments.filter(e => !managed.has(e.scheduleId) && e.checkoutState !== "excluded" && !e.synthetic)
    .map(e => ({...e, name: String(e.actualName || e.name).trim()}));
}
export function needsDeviceModel(e: EquipmentItem) { return e.name === "7인치 모니터"; }
/** 모델 선택값은 종류 미지정 모니터에만 적용한다. 명시적인 교체 장비명을 덮지 않는다. */
export function packingDeviceName(t: Trade, e: EquipmentItem): string {
  const name = String(e.actualName || e.name).trim();
  return name === "7인치 모니터" ? t.packing?.deviceModels?.[e.scheduleId] || name : name;
}
export function packingAvailable(t: Trade) { return packingCandidates(t).length > 0 || packingDevices(t).some(e => needsDeviceModel(e) || templateFor(e.name).some(r => ACCESSORY.test(r.name))); }
function takenScheduleIds(t: Trade) {
  return new Set(t.equipments.filter(e => (e.takenQty ?? 0) > 0 || (e.actualTakenQty ?? 0) > 0).map(e => e.scheduleId));
}
function entryIsTaken(e: PackingEntry, ids: Set<string>) {
  return ids.has(e.id) || !!e.sourceId && ids.has(e.sourceId) || !!e.ownerId && ids.has(e.ownerId);
}
export function packingStarted(t: Trade): boolean {
  if (t.packingDispatchedAt || t.setupDone || t.returnDone || t.contractStatus !== "예약") return true;
  const ids = takenScheduleIds(t);
  if (!ids.size) return false;
  if (t.packing) return t.packing.phase !== "draft" || t.packing.schemaVersion !== 2;
  return initialManifest(t, 0).entries.some(entry => entryIsTaken(entry, ids));
}

// PostgreSQL jsonb does not retain object key order. Compare persisted row values
// by key so a draft save that reconstructs an unchanged row remains valid.
function samePackingRows(before: object[], after: object[]) {
  const stable = (rows: object[]) => JSON.stringify(rows.map(row => Object.entries(row)
    .filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b))));
  return stable(before) === stable(after);
}
/** 본체의 이름/수량 변경은 확정된 준비 목록에서도 놓치지 않는다. */
export function packingDeviceReplacements(t: Trade) {
  if (!t.packing || t.packing.schemaVersion !== 2 || t.returnDone || ["반납완료", "취소"].includes(t.contractStatus)) return [];
  return packingDevices(t).filter(owner => t.packing!.sources.some(s => s.device && s.id === owner.scheduleId && (s.name !== owner.name || s.qty !== owner.qty)));
}
/** 새 장비의 표준 구성과 직접 추가품을 미리 보여준다. 이전 장비 전용품은 0개로 기록을 남긴다. */
export function packingReplacementEntries(t: Trade, ownerId: string): PackingEntry[] {
  const owner = packingDeviceReplacements(t).find(e => e.scheduleId === ownerId);
  if (!owner || !t.packing) return [];
  const old = t.packing.entries.filter(e => e.ownerId === ownerId);
  const device = packingDeviceName(t, owner);
  const rows = templateFor(device).filter(r => ACCESSORY.test(r.name) || r.name.includes("용 "));
  const desired = rows.map(row => {
    const part = registeredPart(row.name);
    const existing = old.find(e => e.partId === part?.id && !e.custom);
    return { id: existing?.id ?? `replacement:${ownerId}:${canonicalPart(row.name).id}`, ownerId, device,
      name: part?.name ?? row.name, partId: part?.id ?? `unresolved:${ownerId}:${partKey(row.name)}`,
      ...(existing?.sourceId ? { sourceId: existing.sourceId } : {}), qty: bundledDefaultQty(t, owner, row.name, row.qty * owner.qty),
      checked: false, unresolved: !part || CHOICE.test(row.name), modelDefault: true };
  });
  return [...old.filter(e => !desired.some(d => d.id === e.id)).map(e => ({ ...e, device,
    qty: !e.modelDefault && !e.sourceId ? e.qty : 0, checked: false,
    ...(e.modelDefault || e.sourceId ? { retired: true as const } : {}) })), ...desired];
}
export function packingSourceIds(p?: PackingManifest | null): Set<string> {
  return new Set(p?.sources.filter(s=>!s.device).map(s => s.id) ?? []);
}
export function packingGroups(p?: PackingManifest | null) {
  const groups = new Map<string, { id: string; name: string; expected: number; entries: PackingEntry[]; count: ReturnCount }>();
  for (const e of p?.entries ?? []) {
    if (!e.qty || e.unresolved) continue;
    let group = groups.get(e.partId);
    if (!group) {
      group = { id: e.partId, name: e.name, expected: 0, entries: [], count: p?.counts[e.partId] ?? { good: 0, damaged: 0, lost: 0 } };
      groups.set(e.partId, group);
    }
    group.expected += e.qty;
    group.entries.push(e);
  }
  return [...groups.values()];
}
export function packingBlockers(p?: PackingManifest | null) {
  return packingGroups(p).flatMap(g => {
    const accounted = g.count.good + g.count.damaged + g.count.lost;
    return accounted === g.expected ? [] : [{ scheduleId: `packing:${g.id}`, name: g.name, expected: g.expected, accounted, missing: Math.max(0, g.expected - accounted), over: Math.max(0, accounted - g.expected) }];
  });
}
/** 명시된 부모-하위 장비 관계만 연결한다. 이름이 비슷한 다른 세트는 건드리지 않는다. */
function bundledSource(t: Trade, owner: EquipmentItem, defaultName: string): EquipmentItem | undefined {
  const rule = PACKING_BUNDLE_COVERAGE.find(r => partKey(r.setName) === partKey(owner.setName ?? "") &&
    partKey(r.device) === partKey(owner.name) && r.defaults.some(name => partKey(name) === partKey(defaultName)));
  if (!rule || owner.onsite) return;
  const owners = packingDevices(t).filter(e => e.setName === owner.setName && partKey(e.name) === partKey(rule.device));
  const headers = t.equipments.filter(e => e.isSetHeader && e.setName === owner.setName && partKey(e.name) === partKey(rule.setName));
  const sources = t.equipments.filter(e => !e.onsite && e.isComponent && e.setName === owner.setName && partKey(e.name) === partKey(rule.source));
  if (owners.length === 1 && headers.length === 1 && sources.length === 1) return sources[0];
}
function bundledDefaultQty(t: Trade, owner: EquipmentItem, name: string, expected: number): number {
  const source = bundledSource(t, owner, name);
  if (!source) return expected;
  // 명시적으로 제외한 부모 구성품을 자식 기본품으로 되살리지 않는다.
  if (source.checkoutState === "excluded" || source.qty === 0) return 0;
  return Math.max(0, expected - source.qty);
}
/** 자동 생성됐고 수량·종류가 원래 기본값인 중복만 제안한다. 직원 수정과 반납 기록은 보존한다. */
export function packingDuplicateDefaults(t: Trade): { entryId: string; qty: number }[] {
  if (!t.packing) return [];
  return t.packing.entries.flatMap(e => {
    if (!e.modelDefault || e.sourceId || e.custom || e.qty === 0) return [];
    const owner = packingDevices(t).find(d => d.scheduleId === e.ownerId);
    if (!owner || !bundledSource(t, owner, e.name)) return [];
    const row = templateFor(owner.name).find(r => r.name === e.name ||
      (r.name === "마스 M1용 SDI or HDMI" && e.name === "마스 M1용 HDMI"));
    if (!row || e.qty !== row.qty * owner.qty) return [];
    const count = t.packing!.counts[e.partId];
    if (count && (count.good || count.damaged || count.lost || count.memo)) return [];
    const qty = bundledDefaultQty(t, owner, e.name, e.qty);
    return qty < e.qty ? [{ entryId: e.id, qty }] : [];
  });
}

function defaultOwner(t: Trade, source: EquipmentItem, name: string): EquipmentItem | undefined {
  const devices = packingDevices(t).filter(e => e.setName === source.setName);
  const inherited = devices.filter(owner => PACKING_BUNDLE_COVERAGE.some(rule =>
    rule.defaults.some(defaultName => bundledSource(t, owner, defaultName)?.scheduleId === source.scheduleId)));
  if (inherited.length === 1) return inherited[0];
  const monitors = devices.filter(e => needsDeviceModel(e) || /스몰HD|포트키|(?:티비로직|TVLogic).*?(?:F-?7|074|7인치)/i.test(e.name));
  if ((name === "노가암" || /스몰HD용/.test(name)) && monitors.length === 1) return monitors[0];
  // 운영자 확인: 카메라 풀세트는 일반 SDI→7인치, 롱라인→LVM의 공통 구성.
  if (/(풀세트|베이직세트)/.test(source.setName ?? "")) {
    if (/용 SDI 라인$/.test(name) && monitors.length === 1) return monitors[0];
    const lvms=devices.filter(e=>/LVM-|(?:TVLogic|티비로직)\s*17인치/i.test(e.name));
    if (/용 SDI 롱라인$/.test(name) && lvms.length === 1) return lvms[0];
  }
  const target = name.includes("용 ") ? name.split("용 ")[0] : "";
  const matched = target ? devices.filter(e => partKey(e.name).includes(partKey(target))) : [];
  if (matched.length === 1) return matched[0];
  return devices.find(e => e.isSetHeader) ?? devices[0];
}
function initialEntries(t: Trade, e: EquipmentItem): PackingEntry[] {
  // 이전 예약 묶음의 수량은 명시값 또는 확인된 마스터 대응 행으로만 분리한다.
  const tokens = componentTokens(e.name);
  const bundled = tokens.length > 1;
  // 과거 FX9/PYXIS 묶음의 '4'는 세트 개수가 아니다. 확인된 기본 묶음만 세트 수로 환산한다.
  const cameraBundle = /풀세트/.test(e.setName ?? "") && tokens.length === 3 &&
    tokens.every((v,i)=>v === ["SDI 롱라인","SDI 라인","노가암"][i]);
  const headers = cameraBundle ? t.equipments.filter(h=>h.isSetHeader && h.name===e.setName && h.checkoutState!=="excluded") : [];
  const multiplier = cameraBundle ? (headers.length===1 ? headers[0].qty : null) : e.qty;
  return tokens.map((token,index) => {
    const match = token.match(/^(.*?)\s*[*×]\s*(\d+)\s*$/);
    const label = (match?.[1] ?? token).trim();
    const matches = componentMatches(e.setName ?? "", label);
    const master = matches.length === 1 ? matches[0] : undefined;
    const name = master?.name ?? label;
    const quantity = match ? Number(match[2]) : bundled ? master?.qty : 1;
    const part = registeredPart(name);
    const owner = defaultOwner(t,e,name);
    const unresolved = !part || quantity == null || multiplier == null || CHOICE.test(name);
    return { id: bundled ? `${e.scheduleId}:${index}` : e.scheduleId, sourceId: e.scheduleId,
      ownerId: owner?.scheduleId, device: owner?.name ?? e.setName ?? "공용 구성품",
      name: part?.name ?? name, partId: part?.id ?? `unresolved:${e.scheduleId}:${index}`,
      qty: (quantity ?? 1) * (multiplier ?? 1), checked: false, unresolved };
  });
}
export function unassignedVideo(t: Trade, p: PackingManifest, ownerId: string): PackingEntry[] {
  const owner=packingDevices(t).find(e=>e.scheduleId===ownerId);
  if (!owner) return [];
  return p.entries.filter(e=>e.qty>0 && /SDI|HDMI/i.test(e.name) && e.sourceId &&
    t.equipments.find(s=>s.scheduleId===e.sourceId)?.setName===owner.setName &&
    (!e.ownerId || packingDevices(t).some(d=>d.scheduleId===e.ownerId && /세트|셋트|패키지/.test(d.name))));
}
function addDeviceDefaults(t: Trade, p: PackingManifest, owner: EquipmentItem, model: string) {
  const rows = templateFor(model).filter(r => ACCESSORY.test(r.name) || r.name.includes("용 "));
  rows.forEach((row,index) => {
    if (p.entries.some(e=>e.id===`default:${owner.scheduleId}:${index}`)) return;
    const qty = bundledDefaultQty(t, owner, row.name, row.qty * owner.qty);
    if (qty === 0) return;
    const part = registeredPart(row.name);
    if (t.equipments.some(e=>e.setName===owner.setName && e.checkoutState==="excluded" && (partKey(e.name)===partKey(row.name) || (part && registeredPart(e.name)?.id===part.id)))) return;
    // 기존에 이미 배분된 선·암을 다시 만들지 않는다. 미결 SDI/HDMI도 기존 영상선이 있으면 대체한다.
    const existing = p.entries.filter(e => e.ownerId === owner.scheduleId && e.qty > 0);
    const hasVideo = !bundledSource(t, owner, row.name) && /SDI|HDMI/i.test(row.name) && (existing.some(e => /SDI|HDMI/i.test(e.name)) || unassignedVideo(t,p,owner.scheduleId).length>0);
    if (hasVideo || existing.some(e => e.partId === part?.id || e.name === row.name)) return;
    p.entries.push({ id: `default:${owner.scheduleId}:${index}`, ownerId: owner.scheduleId, device: model,
      name: part?.name ?? row.name, partId: part?.id ?? `unresolved:${owner.scheduleId}:${index}`,
      qty, checked: false, unresolved: !part || CHOICE.test(row.name), modelDefault: true });
  });
}
function initialManifest(t: Trade, version: number, note = ""): PackingManifest {
  const candidates = packingCandidates(t);
  const p: PackingManifest = { schemaVersion: 2, deviceModels: {}, version, phase: "draft",
    sources: [...candidates.map(e => ({ id:e.scheduleId,name:e.name,qty:e.qty })), ...packingDevices(t).map(e=>({id:e.scheduleId,name:e.name,qty:e.qty,device:true}))], entries:candidates.flatMap(e => initialEntries(t,e)), counts:{}, note };
  for (const owner of packingDevices(t)) if (!needsDeviceModel(owner) && !/세트|셋트|패키지/.test(owner.name)) addDeviceDefaults(t,p,owner,owner.name);
  return p;
}
/** 첫 수정 전에도 저장 후와 동일한 목록을 표시한다. 조회만으로 DB에 쓰지 않는다. */
export function packingPreparationTrade(t: Trade, phase: "checkout" | "checkin" = "checkout"): Trade {
  if (t.packing || phase !== "checkout" || packingStarted(t) || !packingAvailable(t)) return t;
  return {...t, packing: initialManifest(t, 0)};
}

function candidatesForRepair(t: Trade, previous: PackingManifest, fresh: PackingManifest): string[] {
  return packingCandidates(t).filter(source => {
    const old = previous.entries.filter(e=>e.sourceId===source.scheduleId);
    const current = fresh.entries.filter(e=>e.sourceId===source.scheduleId);
    return old.length > 0 && old.length !== current.length;
  }).map(e=>e.scheduleId);
}

export function packingNeedsUpgrade(p?: PackingManifest) { return !!p && p.phase === "draft" && p.schemaVersion !== 2; }
function validText(value: unknown, label: string, max = 160): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`${label}을 확인해주세요`);
  return value.trim();
}
export function transitionPacking(t: Trade, command: PackingCommand, now: string): PackingManifest {
  const next = buildPackingTransition(t, command, now);
  const prev = t.packing;
  if (!prev || prev.phase !== "draft" || command.action === "receive") return next;
  const ids = takenScheduleIds(t);
  const frozen = (entry: PackingEntry) => entryIsTaken(entry, ids) || Object.hasOwn(prev.counts, entry.partId);
  const beforeEntries = prev.entries.filter(frozen).map(entry => {
    // Staff may confirm preparation of an already picked line. Its physical
    // identity and quantity, and a check already recorded, remain immutable.
    const newCheck = next.entries.find(row => row.id === entry.id)?.checked;
    return !Object.hasOwn(prev.counts, entry.partId) && newCheck ? { ...entry, checked: true } : entry;
  });
  if (!samePackingRows(beforeEntries, next.entries.filter(frozen)) ||
      !samePackingRows(prev.sources.filter(s => ids.has(s.id)), next.sources.filter(s => ids.has(s.id))) ||
      [...ids].some(id => prev.deviceModels?.[id] !== next.deviceModels?.[id])) {
    throw new Error("이미 반출하거나 반납 검수한 구성품의 기록은 변경할 수 없습니다");
  }
  return next;
}

function buildPackingTransition(t: Trade, command: PackingCommand, now: string): PackingManifest {
  const prev = t.packing;
  if (t.returnDone || t.contractStatus === "반납완료" || t.contractStatus === "취소") throw new Error("마감·취소 거래의 구성품은 수정할 수 없습니다");
  if (command.action === "start") {
    if (prev || packingStarted(t)) throw new Error("이미 반출을 시작한 거래는 기존 검수 내역을 사용해주세요");
    if (!packingAvailable(t)) throw new Error("준비할 세트 구성품이 없습니다");
    return initialManifest(t, 1);
  }
  if (!prev) {
    const prepared = packingPreparationTrade(t);
    if (!prepared.packing) throw new Error("준비할 구성품이 없습니다");
    return transitionPacking(prepared, command, now);
  }
  const next = structuredClone(prev);
  next.version += 1;
  if (command.action === "reconcile") {
    const owner = packingDeviceReplacements(t).find(e => e.scheduleId === command.ownerId && e.name === command.name);
    if (!owner) throw new Error("장비 변경 내용을 다시 확인해주세요");
    const old = prev.entries.filter(e => e.ownerId === owner.scheduleId);
    if (old.some(e => { const c = prev.counts[e.partId]; return c && c.good + c.damaged + c.lost > 0; })) throw new Error("교체 전 구성품의 반납 기록을 먼저 확인해주세요");
    const entries = packingReplacementEntries(t, owner.scheduleId);
    if (packingStarted(t) || takenScheduleIds(t).has(owner.scheduleId)) {
      if (!command.confirmed) throw new Error("교체 구성품의 실제 반출 여부를 확인해주세요");
      if (prev.phase !== "sealed" || entries.some(e => e.qty > 0 && e.unresolved)) throw new Error("반출한 구성품의 실제 종류를 먼저 확인해주세요");
      entries.forEach(e => { e.checked = e.qty > 0; });
    } else {
      next.phase = "draft";
      delete next.sealedAt;
    }
    // Generic-model choices expire when the row becomes a concrete replacement.
    if (!needsDeviceModel(owner) && next.deviceModels) delete next.deviceModels[owner.scheduleId];
    next.entries = [...prev.entries.filter(e => e.ownerId !== owner.scheduleId), ...entries];
    next.sources = prev.sources.map(s => s.device && s.id === owner.scheduleId ? { ...s, name: owner.name, qty: owner.qty } : s);
    return next;
  }
  if (command.action === "receive") {
    if (prev.phase !== "sealed") throw new Error("반출 구성품을 먼저 확정해주세요");
    const group = packingGroups(prev).find(g => g.id === command.partId);
    if (!group) throw new Error("반출 내역에 없는 품목입니다");
    const c = command.count;
    if (!c || ![c.good, c.damaged, c.lost].every(n => Number.isSafeInteger(n) && n >= 0) || c.good + c.damaged + c.lost > group.expected) throw new Error("반납 수량은 반출 수량을 초과할 수 없습니다");
    const memo = String(c.memo ?? "").trim();
    if (memo.length > 1000 || ((c.damaged > 0 || c.lost > 0) && !memo)) throw new Error("파손·분실 사유를 메모해주세요");
    next.counts[command.partId] = { good: c.good, damaged: c.damaged, lost: c.lost, memo };
    return next;
  }
  if (packingStarted(t)) throw new Error("반출을 시작한 구성품은 변경할 수 없습니다. 추가 반출은 현장 항목 추가로 기록해주세요");
  if (command.action === "revise") {
    if (Object.keys(prev.counts).length) throw new Error("반납 기록이 있어 준비 상태로 되돌릴 수 없습니다");
    next.phase = "draft";
    next.entries.forEach(e => { e.checked = false; });
    delete next.sealedAt;
    return next;
  }
  if (prev.phase !== "draft") throw new Error("구성 다시 준비를 누른 뒤 변경해주세요");
  if (command.action === "refresh") {
    const fresh = initialManifest(t,next.version,prev.note);
    fresh.counts = next.counts;
    const currentOwners = new Set(packingDevices(t).map(e => e.scheduleId));
    // 첫 버전의 묶음/자유입력을 표준 목록으로 바꿀 때 변경분은 무단 폐기하지 않는다.
    if (prev.schemaVersion !== 2) {
      const changed = prev.entries.filter(e => !e.sourceId || !prev.sources.some(s => s.id === e.sourceId && s.name === e.name && s.qty === e.qty));
      if (changed.length) throw new Error("기존 직접 변경 내역이 있습니다. 구성품 정리 전 담당자 확인이 필요합니다");
      return fresh;
    }
    fresh.deviceModels = Object.fromEntries(Object.entries(prev.deviceModels ?? {}).filter(([id]) => packingDevices(t).some(e => e.scheduleId === id && needsDeviceModel(e))));
    const absorbedDefaults = new Set<string>();
    const reparsedSources = new Set(candidatesForRepair(t, prev, fresh));
    const reusedEntries = new Set<string>();
    fresh.entries = fresh.entries.map(e => {
      const reparsed = !!e.sourceId && reparsedSources.has(e.sourceId);
      // reconcile uses a physical-part ID, while initial defaults use an index.
      // Reuse the reconciled row (including a selected SDI/HDMI and quantity)
      // instead of recreating a second default during an unrelated refresh.
      const reconciled = e.modelDefault ? prev.entries.find(x => x.ownerId === e.ownerId && x.modelDefault &&
        x.id === `replacement:${e.ownerId}:${canonicalPart(e.name).id}` && !absorbedDefaults.has(x.id)) : undefined;
      const old = reparsed
        ? prev.entries.find(x=>x.sourceId===e.sourceId && x.partId===e.partId && x.ownerId===e.ownerId && !reusedEntries.has(x.id))
        : reconciled ?? prev.entries.find(x=>x.id===e.id);
      if (old && reparsed) {
        reusedEntries.add(old.id);
        return old.ownerId && !currentOwners.has(old.ownerId)
          ? {...old,id:e.id,ownerId:e.ownerId,device:e.device,checked:false} : {...old,id:e.id};
      }
      const before=prev.sources.find(x=>x.id===e.sourceId), after=fresh.sources.find(x=>x.id===e.sourceId);
      // 원본 구성품은 남아도 본체가 삭제/제외될 수 있다. 과거 owner를 되살리지 않는다.
      if (old?.ownerId && !currentOwners.has(old.ownerId) && before && after && before.name===after.name && before.qty===after.qty) {
        return {...old,ownerId:e.ownerId,device:e.device,checked:false};
      }
      // 명시적으로 제외한 동봉품은 예약 본체 수량이 바뀌어도 다시 추가하지 않는다.
      if (old?.modelDefault && old.ownerId===e.ownerId) {
        const priorOwner=prev.sources.find(s=>s.device && s.id===old.ownerId);
        const nextOwner=fresh.sources.find(s=>s.device && s.id===e.ownerId);
        if (priorOwner && nextOwner && priorOwner.name===nextOwner.name && (priorOwner.qty===nextOwner.qty || old.qty===0)) {
          if (reconciled) absorbedDefaults.add(old.id);
          return old;
        }
      }
      // 기존 묶음을 새로 인식하면 자동 생성했던 동일 구성품을 원본 행에 연결한다.
      // 직원의 확인/교체/수량 변경은 옮겨 담고, 자동 행을 다시 더하지 않는다.
      if (!old && (before?.device || reparsed) && before && after && before.name===after.name && before.qty===after.qty) {
        const owner=packingDevices(t).find(d=>d.scheduleId===e.ownerId);
        const defaults=templateFor(prev.deviceModels?.[e.ownerId ?? ""] ?? owner?.name ?? "").filter(r=>ACCESSORY.test(r.name)||r.name.includes("용 "));
        const matching=defaults.flatMap((r,i)=>canonicalPart(r.name).id===e.partId ? [i] : []);
        const prior=matching.length===1 ? prev.entries.find(x=>x.modelDefault && !x.sourceId && x.id===`default:${e.ownerId}:${matching[0]}` && x.ownerId===e.ownerId && !absorbedDefaults.has(x.id)) : undefined;
        if (prior) {
          absorbedDefaults.add(prior.id);
          return {...prior,id:e.id,sourceId:e.sourceId,modelDefault:undefined};
        }
      }
      const legacyOvercount = old && before && !old.checked && before.name === "SDI 롱라인, SDI 라인, 노가암" &&
        old.partId === e.partId && old.qty === before.qty && old.qty !== e.qty;
      return old && before && after && before.name===after.name &&
        !legacyOvercount && (before.qty===after.qty || (old.partId===e.partId && old.qty===e.qty && old.ownerId===e.ownerId)) ? old : e;
    });
    const duplicateDefaults = new Map(packingDuplicateDefaults(t).map(e => [e.entryId, e.qty]));
    for (const e of prev.entries) {
      if (duplicateDefaults.has(e.id)) { fresh.entries = fresh.entries.filter(row => row.id !== e.id); fresh.entries.push({...e, qty: duplicateDefaults.get(e.id)!, checked: false}); continue; }
      if (absorbedDefaults.has(e.id) || reusedEntries.has(e.id)) continue;
      if (e.sourceId && reparsedSources.has(e.sourceId)) {
        // 잘못 분리된 미확인 설명 조각만 제거한다. 선택·체크한 실물은 보존한다.
        if (e.unresolved && !e.checked && !e.custom) continue;
        if (fresh.entries.some(x=>x.id===e.id && x.partId===e.partId)) continue;
        fresh.entries.push({...e,id:fresh.entries.some(x=>x.id===e.id) ? `retained:${e.id}` : e.id});
        continue;
      }
      if (fresh.entries.some(x=>x.id===e.id)) continue;
      if (!e.sourceId) {
        // 직접 추가한 실물은 본체 제거로 잃지 않는다. 자동 동봉품만 제외하고 기록을 보존한다.
        fresh.entries.push(e.ownerId && !currentOwners.has(e.ownerId)
          ? {...e,ownerId:undefined,device:"공용 구성품",qty:e.modelDefault ? 0 : e.qty,checked:false} : e);
      }
      else if (e.sourceId) fresh.entries.push({...e,qty:0,checked:false});
    }
    for (const [id,model] of Object.entries(fresh.deviceModels)) {
      const owner=packingDevices(t).find(e=>e.scheduleId===id);
      if (owner) { fresh.entries.filter(e=>e.ownerId===id).forEach(e=>{e.device=model;}); addDeviceDefaults(t,fresh,owner,model); }
      else delete fresh.deviceModels[id];
    }
    return fresh;
  }
  if (prev.schemaVersion !== 2) throw new Error("구성품 목록 업데이트를 먼저 눌러주세요");
  if (command.action === "model") {
    const owner=packingDevices(t).find(e=>e.scheduleId===command.ownerId && needsDeviceModel(e));
    if (!owner || !MONITOR_MODELS.includes(command.model)) throw new Error("등록된 실제 모니터 모델을 선택해주세요");
    if (prev.deviceModels?.[owner.scheduleId] === command.model) return next;
    if (next.entries.some(e=>e.ownerId===owner.scheduleId && !e.sourceId && !e.modelDefault)) throw new Error("직접 추가한 구성품을 확인한 뒤 모델을 변경해주세요");
    next.entries=next.entries.filter(e=>e.ownerId!==owner.scheduleId || !e.modelDefault);
    next.entries.filter(e=>e.ownerId===owner.scheduleId).forEach(e=>{e.device=command.model;e.checked=false;});
    next.deviceModels={...prev.deviceModels,[owner.scheduleId]:command.model};
    addDeviceDefaults(t,next,owner,command.model);
    return next;
  }
  if (command.action === "save") {
    if (!Array.isArray(command.entries) || !command.entries.length || command.entries.length > 200) throw new Error("구성품은 1~200줄로 입력해주세요");
    const seen = new Set<string>();
    const picked = takenScheduleIds(t);
    next.entries = command.entries.map(raw => {
      const id = validText(raw.id, "구성품 ID");
      const old = prev.entries.find(e => e.id === id);
      // 과거 reconcile이 만든 한글 ID는 저장된 동일 행에 한해 계속 수정 가능해야 한다.
      // 새 ID는 ASCII 규칙을 유지하고, 중복 행은 기존/신규 모두 거부한다.
      const legacyId = !!old && id.startsWith("replacement:") && /^[\p{L}\p{N}_:-]+$/u.test(id);
      if ((!/^[\w:-]+$/.test(id) && !legacyId) || seen.has(id)) throw new Error("구성품 ID가 중복되거나 올바르지 않습니다");
      seen.add(id);
      if (old && (entryIsTaken(old, picked) || Object.hasOwn(prev.counts, old.partId)) &&
          typeof raw.checked === "boolean" && samePackingRows([{ ...old, checked: raw.checked }], [raw])) {
        if (raw.checked && !old.checked && old.qty > 0 && old.unresolved) throw new Error("등록된 실제 종류를 선택한 뒤 확인해주세요");
        return { ...old, checked: raw.checked };
      }
      if (!Number.isSafeInteger(raw.qty) || raw.qty < 0 || raw.qty > 99) throw new Error("수량은 0~99개로 입력해주세요");
      if (old?.retired && raw.qty > 0) throw new Error("교체 전 구성품입니다. 현재 장비의 구성품에서 추가해주세요");
      const direct = raw.custom === true;
      const directName = direct ? validText(raw.name, "구성품 이름", 100) : "";
      if (direct && raw.partId !== `custom:${id}`) throw new Error("직접 입력 구성품 ID를 확인해주세요");
      if (direct && CHOICE.test(directName)) throw new Error("실제로 나가는 구성품 한 종류를 입력해주세요");
      const part = direct ? registeredPart(directName) : PACKING_PARTS.find(p => p.id === raw.partId);
      const unchangedUnresolved = old?.unresolved && raw.partId === old.partId && raw.name === old.name;
      if (!part && !direct && !unchangedUnresolved) throw new Error("등록된 구성품을 선택해주세요. 이름 직접 입력은 합산할 수 없습니다");
      const ownerId = raw.ownerId ?? old?.ownerId;
      const owner = packingDevices(t).find(e=>e.scheduleId===ownerId);
      if (ownerId && !owner && !(raw.qty === 0 && old?.ownerId === ownerId)) throw new Error("사용 장비가 예약에서 변경되었습니다. 목록을 업데이트해주세요");
      const name = part?.name ?? (direct ? directName : old!.name);
      const device = owner ? prev.deviceModels?.[owner.scheduleId] ?? owner.name : old?.device ?? validText(raw.device,"사용 장비");
      const entry: PackingEntry = { id, sourceId: old?.sourceId, ownerId, device, name,
        partId: part?.id ?? (direct ? `custom:${id}` : old!.partId), qty: raw.qty, checked: raw.checked === true,
        unresolved: !part && !direct, modelDefault: old?.modelDefault,
        ...(old?.retired ? {retired:true} : {}), ...(direct && !part ? {custom:true} : {}) };
      if (entry.qty > 0 && entry.checked && entry.unresolved) throw new Error("등록된 실제 종류를 선택한 뒤 확인해주세요");
      if (old && (old.name !== entry.name || old.qty !== entry.qty || old.device !== entry.device || old.partId !== entry.partId || old.ownerId !== entry.ownerId)) entry.checked = false;
      return entry;
    });
    // 원본 줄은 삭제 대신 0개(제외)로 남겨 누락과 의도적 제외를 구분한다.
    if (prev.entries.some(e => e.sourceId && !seen.has(e.id))) throw new Error("기본 구성품은 삭제 대신 제외(0개)로 기록해주세요");
    next.note = String(command.note ?? "").trim();
    if (next.note.length > 2000) throw new Error("메모는 2000자까지 입력해주세요");
    return next;
  }
  if (command.action !== "seal") throw new Error("지원하지 않는 구성품 작업입니다");
  for (const e of next.entries) if (e.qty > 0 && e.ownerId && !packingDevices(t).some(owner=>owner.scheduleId===e.ownerId)) throw new Error("사용 장비가 변경되었습니다. 목록을 업데이트해주세요");
  if (packingCandidates(t).some(e=>!prev.sources.some(s=>s.id===e.scheduleId))) throw new Error("예약 구성품이 추가되었습니다. 목록을 업데이트해주세요");
  for (const s of prev.sources) {
    const current = (s.device ? packingDevices(t) : t.equipments).find(e => e.scheduleId === s.id);
    if (!current || current.checkoutState === "excluded" || current.name !== s.name || current.qty !== s.qty) throw new Error("예약 구성품이 변경되었습니다. 원본과 준비 목록을 확인해주세요");
  }
  for (const owner of packingDevices(t)) {
    if (needsDeviceModel(owner) && !prev.deviceModels?.[owner.scheduleId]) throw new Error("7인치 모니터의 실제 모델을 선택해주세요");
    const model=prev.deviceModels?.[owner.scheduleId] ?? owner.name;
    if (templateFor(model).some(r=>/SDI|HDMI/i.test(r.name)) && unassignedVideo(t,prev,owner.scheduleId).length>0 && !prev.entries.some(e=>e.ownerId===owner.scheduleId && /SDI|HDMI/i.test(e.name))) throw new Error("기존 영상선을 사용할 장비에 연결해주세요. 새 선을 중복 추가하지 않습니다");
  }
  if (next.entries.some(packingEntryNeedsPreparation)) throw new Error("각 구성품의 실제 종류·수량과 제외 여부를 확인해주세요");
  next.phase = "sealed";
  next.sealedAt = now;
  return next;
}
