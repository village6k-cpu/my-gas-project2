"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { authFetch } from "@/lib/data/authFetch";
import { compressInventoryAuditEvidence } from "@/lib/inventory-audit/compressEvidence";

type CatalogItem = { equipment_id: string; name: string; aliases: string[]; category: string | null; stock_total: number | null };
type Details = { equipmentId: string | null; description: string; location: string; condition: string; serial: string; previousMark: string; note: string };
type Unit = Details & { unitNo: number; code: string; markedAt: string | null; hasPhoto: boolean; voidReason: string; revision: number };
type Filter = "all" | "pending" | "review" | "reconcile";

const CONDITIONS: Record<string, string> = { unknown: "상태 미확인", normal: "정상 확인", damaged: "파손·격리", repair: "정비 중" };
const FILTERS: Record<Filter, string> = { all: "실물 목록", pending: "부착 대기", review: "확인 필요", reconcile: "품목별 대조" };
const EMPTY: Details = { equipmentId: null, description: "", location: "", condition: "unknown", serial: "", previousMark: "", note: "" };
const INPUT = "mt-1 w-full rounded-lg bg-white px-3 py-2.5 text-sm text-ink ring-1 ring-line";
const BUTTON = "tap rounded-lg bg-white px-3 py-2.5 text-xs font-bold text-brand-700 ring-1 ring-brand-200 disabled:opacity-40";
const PRIMARY = "tap rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40";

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
  const rows = [["빌리지 번호", "품목 ID", "실물 이름", "위치", "상태", "제조사 시리얼", "기존 번호", "부착 확인", "메모", "사진", "발급 취소 사유"]];
  for (const unit of units) {
    rows.push([unit.code, unit.equipmentId ?? "", unit.description, unit.location, CONDITIONS[unit.condition], unit.serial, unit.previousMark, unit.markedAt ?? "", unit.note, unit.hasPhoto ? "있음" : "", unit.voidReason]);
  }
  const text = rows.map((row) => row.map((value) => {
    const safe = /^\s*[=+\-@]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "빌리지-실물-주기.csv";
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function InventoryUnitMarks({ catalog }: { catalog: CatalogItem[] }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-xl bg-white p-3.5 shadow-card ring-1 ring-brand-200">
      <h2 className="text-sm font-bold text-ink">실물 주기 · 번호 부착</h2>
      <p className="mt-1 text-xs text-ink-mute">케이블 한 줄부터 카메라까지, 실물마다 번호를 발급하고 부착 여부를 확인합니다.</p>
      <button className={PRIMARY + " mt-2 w-full"} onClick={() => setOpen(true)}>실물 주기 열기</button>
      {open && <UnitWorkspace catalog={catalog} close={() => setOpen(false)} />}
    </section>
  );
}

function UnitWorkspace({ catalog, close }: { catalog: CatalogItem[]; close(): void }) {
  const [units, setUnits] = useState<Unit[]>([]);
  const [owner, setOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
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
  const [lastLocation, setLastLocation] = useState("");
  const [newCodes, setNewCodes] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    setError("");
    try {
      const rows: Unit[] = [];
      let before: number | null = null;
      do {
        const page = await request(before ? "?before=" + before : "");
        rows.push(...page.units);
        setOwner(page.owner);
        before = page.next;
      } while (before);
      setUnits(rows);
    } catch (cause) {
      setLoadFailed(true);
      setError(cause instanceof Error ? cause.message : "목록을 불러오지 못했습니다.");
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const active = useMemo(() => units.filter((unit) => !unit.voidReason), [units]);
  const byItem = useMemo(() => {
    const counts = new Map<string, { found: number; marked: number }>();
    for (const unit of active) {
      if (!unit.equipmentId) continue;
      const count = counts.get(unit.equipmentId) ?? { found: 0, marked: 0 };
      count.found++;
      if (unit.markedAt) count.marked++;
      counts.set(unit.equipmentId, count);
    }
    return counts;
  }, [active]);
  const marked = active.filter((unit) => unit.markedAt).length;
  const pending = active.length - marked;
  const review = active.filter(needsReview).length;
  const needle = search.trim().toLowerCase();
  const displayed = units.filter((unit) => {
    if (filter === "pending" && (unit.markedAt || unit.voidReason)) return false;
    if (filter === "review" && (!needsReview(unit) || unit.voidReason)) return false;
    return [unit.code, unit.description, unit.location, unit.equipmentId, unit.serial, unit.previousMark, unit.note]
      .some((value) => value?.toLowerCase().includes(needle));
  });
  const items = catalog.filter((item) => matchesItem(item, itemSearch)).slice(0, 8);
  const reconciliationItems = catalog.filter((item) => matchesItem(item, needle));
  const canBatch = draft && !editing && draft.equipmentId && !draft.serial.trim() && !draft.previousMark.trim() && draft.condition !== "damaged";

  function openDraft(unit?: Unit) {
    setError("");
    setNotice("");
    setItemSearch("");
    setEditing(unit ?? null);
    setQuantity("1");
    setRequestId(crypto.randomUUID());
    setDraft(unit ?? { ...EMPTY, location: lastLocation });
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

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    await perform(async () => {
      if (editing) {
        const result = await request("", jsonRequest("PATCH", { ...draft, unitNo: editing.unitNo, revision: editing.revision, action: "edit" }));
        merge([result.unit]);
        setNotice(result.unit.code + " 기록을 저장했습니다.");
      } else {
        const result = await request("", jsonRequest("POST", { ...draft, requestId, quantity: canBatch ? quantity : 1 }));
        const issued = result.units as Unit[];
        merge(issued);
        setLastLocation(draft.location);
        setNewCodes(issued.map((unit) => unit.code));
        setSearch("");
        setFilter("pending");
        setVisibleLimit(50);
        setExpanded(issued.length === 1 ? issued[0].unitNo : null);
        setVerifiedCode(false);
        setVoidReason("");
        setPhotoUrl("");
        setNotice("발급 완료. 실물에 해당 번호를 붙이고 부착을 확인해 주세요.");
      }
      setDraft(null);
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
      setNotice(unit.code + " · " + { mark: "부착 완료", relabel: "부착 대기로 이동", void: "발급 취소 완료" }[name]);
    });
  }

  function toggle(unit: Unit) {
    setExpanded(expanded === unit.unitNo ? null : unit.unitNo);
    setVerifiedCode(false);
    setVoidReason("");
    setPhotoUrl("");
    setError("");
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="실물 주기" className="fixed inset-0 z-[100] flex flex-col bg-paper">
      <header className="safe-top flex items-center justify-between gap-3 border-b border-line bg-white px-4 py-3">
        <div><h2 className="text-base font-bold">실물 주기 · 번호 부착</h2><p className="text-xs text-ink-mute">발급 {active.length} · 붙임 {marked} · 대기 {pending} · 확인 필요 {review}</p></div>
        <button disabled={saving} onClick={close} className={BUTTON}>닫기</button>
      </header>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-3 p-3 pb-28">
          <details className="rounded-xl bg-white p-3 ring-1 ring-line" open={units.length === 0}>
            <summary className="cursor-pointer text-sm font-bold">처음 하는 직원이라면</summary>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-ink-soft">
              <li>선반 한 칸이나 케이스 하나부터 시작해요. 위치를 A-01처럼 적고 가방, 캡, 어댑터, 케이블도 하나씩 꺼내요.</li>
              <li>장비에 적힌 모델명을 찾으세요. 케이블 양쪽 단자와 길이를 기록해요. 모르겠으면 품목 연결을 비우고 외형을 적은 뒤 사진을 추가해요.</li>
              <li>기존 번호가 보이면 먼저 검색해요. 같은 실물이 있으면 그 기록만 열어요. 제조사 시리얼과 빌리지 번호는 입력칸이 따로 있어요.</li>
              <li>번호를 발급받은 뒤 케이블은 끝 가까운 피복에, 장비는 평평한 면에 붙여요. 단자·통풍구·조작부·제조사 표시는 가리지 않아요.</li>
              <li>붙인 번호를 화면과 대조해 부착을 확인하고 제자리에 돌려놓아요. 대여 중인 장비는 반납될 때 확인해요.</li>
            </ol>
          </details>
          {error && <p role="alert" className="rounded-lg bg-attention-bg p-3 text-sm font-semibold text-attention-fg">{error}</p>}
          {notice && <p role="status" className="rounded-lg bg-checkin-bg p-3 text-xs font-semibold text-checkin-fg">{notice}</p>}
          {loadFailed && <button className={BUTTON} disabled={saving || loading} onClick={() => void load()}>목록 다시 불러오기</button>}
          {draft ? (
            <form onSubmit={save} className="space-y-3 rounded-xl bg-white p-4 ring-1 ring-line">
              <h3 className="text-sm font-bold">{editing ? editing.code + " 기록 수정" : "새 실물 기록"}</h3>
              <Field name="재고 품목 찾기"><input className={INPUT} value={itemSearch} onChange={(e) => setItemSearch(e.target.value)} placeholder="예: FX6, HDMI, CAM-001" /></Field>
              {draft.equipmentId && (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-700">
                  <span>{catalog.find((item) => item.equipment_id === draft.equipmentId)?.name ?? draft.equipmentId}</span>
                  <button type="button" onClick={() => { setDraft({ ...draft, equipmentId: null }); setQuantity("1"); }}>연결 해제</button>
                </div>
              )}
              {itemSearch.trim() && (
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
              <Field name="실물 이름 또는 외형"><input className={INPUT} required maxLength={160} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="예: HDMI 양쪽 같은 모양 · 검정 · 2m" /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field name="현재 위치"><input className={INPUT} required maxLength={100} value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} placeholder="예: A-01 / 검은 케이스" /></Field>
                <Field name="실물 상태"><select className={INPUT} value={draft.condition} onChange={(e) => setDraft({ ...draft, condition: e.target.value })}>{Object.entries(CONDITIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
                <Field name="제조사 시리얼 · 있으면"><input className={INPUT} maxLength={100} autoCapitalize="characters" value={draft.serial} onChange={(e) => setDraft({ ...draft, serial: e.target.value })} /></Field>
                <Field name="기존 빌리지 번호 · 있으면"><input className={INPUT} maxLength={80} autoCapitalize="characters" value={draft.previousMark} onChange={(e) => setDraft({ ...draft, previousMark: e.target.value })} /></Field>
              </div>
              <Field name="현장 메모"><textarea className={INPUT} maxLength={400} required={draft.condition === "damaged"} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="빠진 구성품, 헷갈리는 부분, 파손 위치" /></Field>
              {canBatch && (
                <Field name="같은 품목·같은 상태로 발급할 수량 (최대 25개)"><input className={INPUT} type="number" min={1} max={25} required value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
              )}
              <div className="flex gap-2">
                <button type="submit" disabled={saving} className={PRIMARY}>{saving ? "저장 중…" : editing ? "수정 저장" : "붙일 번호 발급"}</button>
                <button type="button" disabled={saving} className={BUTTON} onClick={() => { setDraft(null); setError(""); }}>목록으로</button>
              </div>
            </form>
          ) : (
            <>
              {newCodes.length > 0 && <div className="rounded-xl bg-brand-50 p-3 text-sm ring-1 ring-brand-200"><b>방금 발급한 번호</b><p className="mt-1 font-mono text-xs leading-loose">{newCodes.join(" · ")}</p><button className={BUTTON + " mt-1"} disabled={saving} onClick={() => void perform(async () => { await navigator.clipboard.writeText(newCodes.join("\n")); setNotice("번호를 줄마다 복사했습니다."); })}>라벨용 번호 복사</button></div>}
              <div className="flex flex-wrap gap-2">
                <button disabled={loading || loadFailed || saving} className={PRIMARY} onClick={() => openDraft()}>＋ 새 실물 기록</button>
                <button disabled={loading || saving} className={BUTTON} onClick={() => void load()}>새로고침</button>
                <button disabled={loading || loadFailed || units.length === 0} className={BUTTON} onClick={() => exportUnits(units)}>전체 기록 CSV</button>
              </div>
              <input aria-label="실물·품목 검색" className={INPUT} value={search} placeholder="빌리지 번호, 모델명, 위치, 시리얼 검색" onChange={(e) => { setSearch(e.target.value); setVisibleLimit(50); }} />
              <div className="flex flex-wrap gap-2">{(Object.keys(FILTERS) as Filter[]).map((key) => (
                <button className={BUTTON + (filter === key ? " bg-brand-50" : "")} aria-pressed={filter === key} key={key} onClick={() => { setFilter(key); setVisibleLimit(50); }}>{FILTERS[key]}</button>
              ))}</div>
              {loading && <p className="text-xs text-ink-mute">서버 저장 기록을 불러오는 중…</p>}
              {!loading && !loadFailed && filter === "reconcile" && <div className="space-y-2">
                <p className="rounded-lg bg-white p-3 text-xs leading-relaxed text-ink-soft ring-1 ring-line">원장 수량과 등록한 실물을 비교해요. 차이가 나면 반출 중·외부 수리·아직 확인하지 못한 위치를 확인하세요. 원장 수량은 기존 전체 실사에서 승인합니다.</p>
                {reconciliationItems.slice(0, visibleLimit).map((item) => (
                  <div key={item.equipment_id} className="flex justify-between gap-2 rounded-lg bg-white p-3 text-xs ring-1 ring-line">
                    <span className="font-bold">{item.name}<span className="ml-1 font-normal text-ink-mute">{item.equipment_id}</span></span>
                    <span className="shrink-0">원장 {item.stock_total ?? "미기록"} · 발견 {byItem.get(item.equipment_id)?.found ?? 0} · 붙임 {byItem.get(item.equipment_id)?.marked ?? 0}</span>
                  </div>
                ))}
                {reconciliationItems.length > visibleLimit && <button className={BUTTON} onClick={() => setVisibleLimit(visibleLimit + 50)}>품목 더 보기</button>}
              </div>}
              {!loading && filter !== "reconcile" && displayed.length === 0 && <p className="rounded-lg bg-white p-4 text-sm text-ink-mute">표시할 실물 기록이 없습니다.</p>}
              {filter !== "reconcile" && displayed.slice(0, visibleLimit).map((unit) => (
                <article key={unit.unitNo} className="rounded-xl bg-white p-3 ring-1 ring-line">
                  <button className="flex w-full items-start justify-between gap-2 text-left" aria-expanded={expanded === unit.unitNo} disabled={saving} onClick={() => toggle(unit)}>
                    <span className="min-w-0 break-words"><b className="text-sm">{unit.code} · {unit.description}</b><span className="mt-0.5 block text-xs text-ink-mute">{unit.location} · {CONDITIONS[unit.condition]}{!unit.equipmentId && " · 품목 확인 필요"}</span></span>
                    <span className="shrink-0 rounded-full bg-paper px-2 py-1 text-xs font-bold">{unit.voidReason ? "발급 취소" : unit.markedAt ? "부착 완료" : "부착 대기"}</span>
                  </button>
                  {expanded === unit.unitNo && <div className="mt-2 space-y-2 border-t border-line pt-2 text-xs">
                    {unit.voidReason && <p>취소 사유 · {unit.voidReason}</p>}
                    {unit.equipmentId && <p>연결 품목 · {unit.equipmentId}</p>}
                    {unit.serial && <p>제조사 시리얼 · {unit.serial}</p>}
                    {unit.previousMark && <p>기존 번호 · {unit.previousMark}</p>}
                    {unit.note && <p className="whitespace-pre-wrap break-words">{unit.note}</p>}
                    {!unit.voidReason && <>
                      {!unit.markedAt && <label className="flex items-center gap-2 rounded-lg bg-brand-50 p-2"><input type="checkbox" checked={verifiedCode} onChange={(e) => setVerifiedCode(e.target.checked)} />실물에 {unit.code}를 붙이고 화면의 번호와 대조했어요.</label>}
                      <div className="flex flex-wrap gap-2">
                        {unit.markedAt
                          ? <button disabled={saving} className={BUTTON} onClick={() => void action(unit, "relabel")}>라벨 떨어짐 · 재부착</button>
                          : <button disabled={saving || !verifiedCode} className={PRIMARY} onClick={() => void action(unit, "mark")}>부착 확인</button>}
                        <button disabled={saving} className={BUTTON} onClick={() => openDraft(unit)}>기록 수정</button>
                      </div>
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
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function matchesItem(item: CatalogItem, search: string) {
  const key = search.trim().toLowerCase();
  return [item.name, item.equipment_id, item.category, ...item.aliases].some((value) => value?.toLowerCase().includes(key));
}

function Field({ name, children }: { name: string; children: ReactNode }) {
  return <label className="block text-xs font-semibold text-ink-soft">{name}{children}</label>;
}
