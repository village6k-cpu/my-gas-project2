"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BankCheck } from "./BankCheck";
import { authFetch } from '@/lib/data/authFetch';
import { invoiceRequestSummary } from '@/lib/followups/invoice-model.mjs';
import { shortDate, timeLabel } from '@/lib/domain/status';

type Buyer = { corpNum: string; corpName: string; ceoName: string; email: string; addr: string; bizType: string; bizClass: string };
type Invoice = { tradeId: string; customerName: string; phone: string; checkoutAt: string; checkinAt: string;
  amount: number | null; supplyCost: number | null; tax: number | null; buyer: Buyer; paymentMethod: string;
  depositStatus: string; purposeType: string; issueStatus: string; issueNote: string; mgtKey: string; fingerprint: string };
type TradeLine = { tradeId: string; checkoutAt: string; amount: number | null; issued: boolean };
type RequestRow = { id: string; version: number; title: string; summary: string; requestedAt: string; priority: string;
  historySummary?: boolean; companyNames?: string[]; taskId?: string; taskVersion?: number; trades?: TradeLine[]; allIssued?: boolean; requiredIds?: string[]; completionNote?: string;
  customerLabel: string; tradeIds: string[]; workState: string; item: Invoice | null; complexReason: string | null;
  nextStep?: string; followOnly?: boolean; vatPending?: number | null; vatPaid?: number; blockers: string[]; status: 'ready' | 'needs_info' | 'issued'; canIssue: boolean; conversationUrl: string | null };
type Company = { id: string; name: string };
type Candidate = { trade_id: string; customer_name: string; checkout_at: string; amount: number | null };
type Payload = { ok: true; rows: RequestRow[]; buyers: Company[]; observedAt: string };
type Filter = 'pending' | 'ready' | 'needs_info' | 'issued' | 'history';
const EMPTY_BUYER: Buyer = { corpNum: '', corpName: '', ceoName: '', email: '', addr: '', bizType: '', bizClass: '' };
const money = (value: number | null | undefined) => value == null ? '금액 확인 필요' : `${value.toLocaleString('ko-KR')}원`;
function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value || '일정 확인 필요' : date.toLocaleString('ko-KR', {
    timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
}
const rentalLabel = (value: string) => /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value || '') ? `${shortDate(value)} ${timeLabel(value)}` : '일정 확인 필요';
async function api(body: Record<string, unknown>) {
  const response = await authFetch('/api/follow-ups/invoices', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.ok !== true) throw new Error(data?.error || '요청 결과를 확인하지 못했습니다. 새로고침 후 발행 상태를 확인해주세요.');
  return data;
}

export function InvoiceRequestsView({ active, refreshVersion, onCount }: { active: boolean; refreshVersion: number; onCount: (n: number) => void }) {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState<Filter>('pending');
  const [search, setSearch] = useState('');
  const history = filter === 'history';
  const [past, setPast] = useState<Payload | null>(null);
  const [preview, setPreview] = useState<RequestRow[] | null>(null);
  const requestId = useRef(0), actions = useRef(0);
  const inFlight = useRef(0);
  const load = useCallback(async (force = false) => {
    if (actions.current || (!force && inFlight.current)) return;
    const current = ++requestId.current;
    inFlight.current = current;
    setLoading(true);
    try {
      const response = await authFetch('/api/follow-ups/invoices' + (history ? '?view=history' : ''), {cache:'no-store'});
      const data = await response.json();
      if (!response.ok || data?.ok !== true || !Array.isArray(data.rows)) throw new Error('load failed');
      if (current !== requestId.current) return;
      if (history) setPast(data);
      else { setPayload(data); setPreview(null); }
      setUnavailable(false);
    } catch {
      if (current === requestId.current) setUnavailable(true);
    } finally {
      if (current === requestId.current) setLoading(false);
      if (inFlight.current === current) inFlight.current = 0;
    }
  }, [history]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    if (!history && !payload) {
      // 먼저 읽기 전용 근무 목록을 표시한다. 실제 발행 버튼은 원장 대조가 끝난 후에만 만든다.
      void authFetch('/api/follow-ups/invoices?view=preview', {signal:controller.signal, cache:'no-store'})
        .then(r => r.ok ? r.json() : null)
        .then(d => { if (!controller.signal.aborted && d?.preview && Array.isArray(d.rows)) setPreview(d.rows); })
        .catch(() => {});
    }
    return () => controller.abort();
  }, [active, history, payload]);
  useEffect(() => {
    if (!active) return;
    void load(true);
    const tick = () => { if (!document.hidden && !history) void load(); };
    const timer = setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); requestId.current++; };
  }, [active, refreshVersion, load, history]);
  useEffect(()=>{const refresh=()=>{if(active)void load(true);};window.addEventListener('bank-matched',refresh);return ()=>window.removeEventListener('bank-matched',refresh);},[active,load]);
  const updateRow = useCallback((row: RequestRow, message?: string, buyers?: Company[]) => {
    requestId.current++;
    setLoading(false);
    if (row.workState === 'resolved' && !history && row.completionNote) {
      setPayload(p => p && ({ ...p, rows:p.rows.filter(r => r.id !== row.id) }));
      setPast(p => p && ({ ...p, rows:[row,...p.rows.filter(r => r.id !== row.id)] }));
    } else {
      (history ? setPast : setPayload)(p => p && ({ ...p, buyers:buyers || p.buyers, rows:p.rows.map(r => r.id === row.id ? row : r) }));
    }
    if (message) setNotice(message);
  }, [history]);
  const summary = useMemo(() => invoiceRequestSummary(payload?.rows || []), [payload]);
  useEffect(() => { if (payload) onCount(summary.pending); }, [payload, summary.pending, onCount]);
  const current = history ? past : payload;
  const pendingCount = payload ? summary.pending : preview?.filter(row => !row.followOnly).length;
  const followCount = (payload?.rows ?? preview)?.filter(row => row.followOnly || row.status === 'issued').length;
  const rows = useMemo(() => (current?.rows || []).filter(row => {
    const follow = row.followOnly || row.status === 'issued';
    const pending = !['resolved', 'dismissed'].includes(row.workState) && !follow;
    if (filter === 'pending' ? !pending : filter === 'issued' ? !follow :
        filter !== 'history' && (!pending || row.status !== filter)) return false;
    return !search.trim() || [row.title, row.customerLabel, ...row.tradeIds, ...(row.companyNames || []), row.item?.buyer.corpName, row.item?.buyer.corpNum]
      .some(value => value?.toLowerCase().includes(search.trim().toLowerCase()));
  }), [current, filter, search]);
  return <section aria-label="계산서 요청 작업대" className="flex-1 p-3 pb-24 lg:p-4">
    <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
      <div><h2 className="text-lg font-extrabold text-ink">계산서 요청</h2><p className="mt-1 text-[13px] text-ink-mute">발행처·금액·청구 또는 영수 구분을 확인하세요. 필요한 경우 아래 입금 확인에서 대조하세요. 발행 후에는 전달 여부까지 확인해 주세요.</p></div>
      <span className="text-[11px] text-ink-faint">{current ? `${history ? '기록 조회' : '원장 확인'} ${dateLabel(current.observedAt)}` : unavailable ? '원장 확인 실패' : '원장 확인 중'}</span>
    </div>
    <div className="mb-4 grid grid-cols-3 gap-2">
      {([['ready', '바로 발행 가능', summary.ready], ['needs_info', '정보 확인 필요', summary.needsInfo], ['issued', '발행 후 확인', followCount]] as const).map(([key, label, count]) =>
        <button type="button" key={key} onClick={() => setFilter(key)} className={`tap rounded-xl border p-3 text-left ${filter === key ? 'border-brand-600 bg-brand-50' : 'border-line bg-white'}`}>
          <span className="block text-[12px] font-semibold text-ink-mute">{label}</span><strong className="mt-1 block text-2xl tabular-nums text-ink">{payload || key === 'issued' ? count ?? '—' : '—'}</strong>
        </button>)}
    </div>
    <div className="mb-3 flex flex-wrap gap-2">
      <button type="button" onClick={() => setFilter('pending')} className={`tap rounded-full px-3 py-2 text-[13px] font-bold ${filter === 'pending' ? 'bg-ink text-white' : 'bg-white ring-1 ring-line'}`}>처리 대기 {pendingCount ?? '—'}</button>
      <button type="button" onClick={() => setFilter('history')} className={`tap rounded-full px-3 py-2 text-[13px] font-bold ${history ? 'bg-ink text-white' : 'bg-white ring-1 ring-line'}`}>이전 기록·완료</button>
      <input aria-label="계산서 요청 검색" placeholder="고객·발행처·거래번호 검색" value={search} onChange={e => setSearch(e.target.value)} className="min-w-0 flex-1 rounded-xl border border-line bg-white px-3 py-2 text-sm" />
    </div>
    {unavailable && <div role="alert" className="mb-3 rounded-xl bg-attention-bg p-3 text-sm font-bold text-attention-fg">원장을 불러오지 못했습니다. 마지막 내용을 표시하며 발행은 잠시 중지합니다. <button type="button" onClick={() => void load()} className="underline">다시 확인</button></div>}
    {notice && <p role="status" className="mb-3 rounded-xl bg-checkin-bg p-3 text-sm font-bold text-checkin-fg">{notice}</p>}
    {!current && !history && (filter === 'pending' || filter === 'issued') && preview && <div className="mb-3 divide-y rounded-xl bg-white px-4">
      {preview.filter(r => Boolean(r.followOnly) === (filter === 'issued') && [r.title,...r.tradeIds].join(' ').includes(search.trim())).map(r => <div key={r.id} className="py-3 text-sm">
        <strong>{r.title}</strong><p className="mt-1 text-ink-mute">{r.nextStep || r.summary}</p>
      </div>)}
    </div>}
    {loading && !current ? <p className="rounded-xl bg-white p-8 text-center text-ink-mute">{history ? '이전 기록을 불러오는 중입니다…' : '계산서 요청과 발행 원장을 대조하고 있습니다…'}</p>
      : <div className="grid gap-3 xl:grid-cols-2">{rows.map(row => <InvoiceCard key={row.id} row={row} buyers={current?.buyers || []} disabled={unavailable}
        onUpdate={updateRow} onBusy={busy => { actions.current += busy ? 1 : -1; if (busy) requestId.current++; }} />)}</div>}
    {!loading && current && !rows.length && <p className="rounded-xl border border-dashed border-line bg-white p-10 text-center font-bold text-ink-mute">{search ? '검색 결과가 없습니다' : filter === 'issued' ? '발행 후 확인할 건이 없습니다' : '표시할 계산서 요청이 없습니다'}</p>}
  </section>;
}

function InvoiceCard({ row, buyers, disabled, onUpdate, onBusy }: { row: RequestRow; buyers: Company[]; disabled: boolean;
  onUpdate: (row: RequestRow, message?: string, buyers?: Company[]) => void; onBusy: (busy: boolean) => void }) {
  const item = row.item;
  const [editing, setEditing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const busyRef = useRef(false);
  const editVersion = useRef(row.version);
  const [draft, setDraft] = useState<Buyer>(item?.buyer || EMPTY_BUYER);
  const tradeId = item?.tradeId || '';
  const trades = row.trades || [];
  const closed = ['resolved','dismissed'].includes(row.workState);
  const total = trades.every(t => t.amount != null) ? trades.reduce((sum,t) => sum + Number(t.amount),0) : null;
  const [linking,setLinking] = useState(false), [selected,setSelected] = useState<string[]>([]);
  const [confirming,setConfirming] = useState(false), [note,setNote] = useState('');
  const [choices,setChoices] = useState<Record<string,Candidate>>({});
  const [reviewKey,setReviewKey] = useState('');
  const currentKey = JSON.stringify([row.version,row.taskVersion,trades]);
  const [query, setQuery] = useState(row.customerLabel), [candidates, setCandidates] = useState<Candidate[]>([]);
  const [searched, setSearched] = useState(false);
  useEffect(() => { if (!editing) setDraft(item?.buyer || EMPTY_BUYER); }, [item, editing]);
  async function run(task: () => Promise<void>) {
    if (busyRef.current || disabled) return;
    busyRef.current = true; setBusy(true); setError(''); onBusy(true);
    try { await task(); } catch (e) { setError(e instanceof Error ? e.message : '처리하지 못했습니다'); }
    finally { busyRef.current = false; setBusy(false); onBusy(false); }
  }
  function prepare(buyerId?: string) {
    return run(async () => {
      const data = await api({ action: 'prepare', id: row.id, expectedVersion: editing ? editVersion.current : row.version, tradeId,
        ...(buyerId ? { buyerId } : { buyer: draft }) });
      onUpdate(data.row); setDraft(data.row.item.buyer); setEditing(false);
    });
  }
  function issue() {
    if (!item || !row.canIssue || editing || linking || confirming) return;
    return run(async () => {
      try {
        const data = await api({ action: 'issue', id: row.id, expectedVersion: row.version,
          tradeId: item.tradeId, fingerprint: item.fingerprint, buyer: item.buyer });
        onUpdate(data.row, data.warning || `${row.customerLabel} · ${money(data.row.item.amount)} 발행 완료 · 후속업무에서 전달 확인까지 마치세요.`);
      } catch (e) {
        onUpdate({ ...row, canIssue: false, status: 'needs_info', blockers: ['발행 상태를 새로 확인해주세요. 확인 전에는 재발행하지 마세요.'] });
        throw e;
      }
    });
  }
  function findTrades() {
    return run(async () => {
      const response = await authFetch('/api/follow-ups/invoices?search=' + encodeURIComponent(query));
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || '검색 실패');
      setCandidates(data.trades); setSearched(true);
      setChoices(old => ({ ...old, ...Object.fromEntries(data.trades.map((c:Candidate) => [c.trade_id,c])) }));
    });
  }
  function saveLinks() {
    return run(async () => {
      const data = await api({ action:'link', id:row.id, expectedVersion:editVersion.current, tradeIds:selected });
      onUpdate(data.row, '거래 ' + selected.length + '건을 연결했습니다.' + (data.row.status === 'issued' ? ' 발행 후 확인에서 완료 처리하세요.' : ''), data.buyers);
      setLinking(false);
    });
  }
  function complete() {
    if (!row.allIssued || !confirming || reviewKey !== currentKey) return;
    return run(async () => {
      const data = await api({ action:'complete', id:row.id, expectedVersion:row.version, taskId:row.taskId,
        taskVersion:row.taskVersion, tradeIds:row.tradeIds, amounts:trades.map(t => t.amount), confirmed:true, note });
      onUpdate(data.row, row.customerLabel + ' · 거래 ' + trades.length + '건 완료 처리했습니다. 이전 기록·완료에서 확인할 수 있습니다.');
      setConfirming(false);
    });
  }
  const reviewed = closed || row.allIssued || row.followOnly;
  const editingPanel = linking || editing || confirming;
  const amounts = selected.map(id => trades.find(t => t.tradeId === id)?.amount ?? choices[id]?.amount);
  const sum = amounts.every(v => v != null) ? amounts.reduce<number>((s,v) => s + Number(v),0) : null;
  if (row.historySummary) return <article className="rounded-2xl border border-line bg-white p-4 text-sm shadow-sm">
    <div className="flex items-center justify-between gap-2">
      <strong>{row.customerLabel}</strong><span className="text-xs text-ink-mute">{dateLabel(row.requestedAt)} · {closed ? '처리완료' : '이전 기록'}</span>
    </div>
    <p className="mt-2 font-semibold">{row.title}</p>
    {row.completionNote && <p className="mt-2 text-checkin-fg">{row.completionNote}</p>}
    <p className="mt-2 text-xs text-ink-mute">{[...(row.companyNames || []), ...row.tradeIds].join(' · ')}</p>
    {error && <p role="alert" className="mt-2 text-attention-fg">{error}</p>}
    <button type="button" disabled={busy || disabled} className="tap mt-3 rounded-lg border border-line px-3 py-2 font-bold" onClick={() => void run(async () => {
      const response = await authFetch('/api/follow-ups/invoices?view=history&id=' + encodeURIComponent(row.id), {cache:'no-store'});
      const data = await response.json();
      const detail = data.rows?.find((r:RequestRow) => r.id === row.id);
      if (!response.ok || !detail || detail.historySummary) throw new Error('요청이 변경됐습니다. 이전 기록을 다시 확인해주세요.');
      onUpdate(detail,undefined,data.buyers);
    })}>{busy ? '조회 중…' : row.tradeIds.length ? '원장 상세 확인' : '요청 상세 확인'}</button>
  </article>;
  const tone = reviewed || row.status === 'issued' ? 'bg-checkin-bg text-checkin-fg' : row.status === 'ready' ? 'bg-brand-50 text-brand-700' : 'bg-warn-bg text-warn-fg';
  return <article className={`rounded-2xl border bg-white p-4 shadow-sm ${row.priority === 'p0' ? 'border-attention-ring' : 'border-line'}`} aria-label={`${row.customerLabel} 계산서 요청`}>
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0"><h3 className="text-lg font-extrabold text-ink">{row.customerLabel}</h3><p className="mt-0.5 text-[12px] text-ink-mute">요청 {dateLabel(row.requestedAt)}{item ? ` · ${item.tradeId}` : ''}</p></div>
      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-extrabold ${tone}`}>{closed ? '처리완료' : row.allIssued ? '기발행 확인' : row.status === 'issued' ? '발행완료' : row.status === 'ready' ? '발행가능' : '확인필요'}</span>
    </div>
    {!(closed && row.completionNote) && <p className="mt-3 text-[13px] font-semibold leading-relaxed text-ink-soft">{row.title}</p>}
    {row.completionNote && <p className="mt-2 rounded-xl bg-checkin-bg p-3 text-[13px] font-semibold text-checkin-fg">{row.completionNote}</p>}
    {!closed && row.nextStep && <p className="mt-1 text-[13px] text-ink-mute">{row.nextStep}</p>}
    {trades.length > 0 && (trades.length > 1 || !item) && <details open={!closed} className="mt-3 rounded-xl bg-paper p-3">
      <summary className="cursor-pointer text-sm font-bold">거래 {trades.length}건 · {money(total)}
        <span className="mt-1 block text-xs text-ink-mute">원장 발행완료 {trades.filter(t => t.issued).length}/{trades.length}건</span></summary>
      <ul className="mt-2 divide-y divide-line">{trades.map(t => <li key={t.tradeId} className="flex items-center justify-between gap-2 py-2 text-xs tabular-nums">
        <div><strong>{t.tradeId}</strong><div className="mt-0.5 text-ink-mute">{rentalLabel(t.checkoutAt)}</div></div>
        <div className="text-right"><strong>{money(t.amount)}</strong><div className={t.issued ? 'text-checkin-fg' : 'text-warn-fg'}>{t.issued ? '발행완료' : '확인 필요'}</div></div>
      </li>)}</ul>
    </details>}
    {item && <>
      <div className="mt-3 rounded-xl bg-paper p-3">
        <div className="flex items-center justify-between gap-2"><strong className="text-xl tabular-nums text-ink">{money(item.amount)}</strong><span className="rounded-md bg-white px-2 py-1 text-xs font-bold text-ink-soft">{item.purposeType} · VAT 포함</span></div>
        <p className="mt-1 text-[12px] text-ink-mute">공급가 {money(item.supplyCost)} + 부가세 {money(item.tax)}</p>
        <p className="mt-2 text-[12px] text-ink-mute">{item.paymentMethod || '결제수단 미입력'} · {row.vatPending ? '공급가액 입금 · 부가세 '+money(row.vatPending)+' 확인 필요' : row.vatPaid ? '부가세 '+money(row.vatPaid)+' 포함 전액 입금' : item.depositStatus || '미입금'}</p>
        {!closed && (item.depositStatus!=='입금완료' || !!row.vatPending) && row.status!=='issued' && <BankCheck key={item.tradeId} tradeId={item.tradeId} onSaved={()=>window.dispatchEvent(new Event('bank-matched'))}/>}
      </div>
      <dl className="mt-3 grid grid-cols-[64px_minmax(0,1fr)] gap-x-2 gap-y-1.5 text-[13px]">
        <dt className="text-ink-faint">발행처</dt><dd className="font-bold text-ink">{item.buyer.corpName || '선택 필요'}</dd>
        <dt className="text-ink-faint">사업자</dt><dd className="text-ink-soft">{item.buyer.corpNum || '확인 필요'}{item.buyer.ceoName ? ` · ${item.buyer.ceoName}` : ''}</dd>
        <dt className="text-ink-faint">이메일</dt><dd className="break-all text-ink-soft">{item.buyer.email || '입력 필요'}</dd>
        <dt className="text-ink-faint">대여기간</dt><dd className="text-ink-soft">{rentalLabel(item.checkoutAt)} ~ {rentalLabel(item.checkinAt)}</dd>
      </dl>
    </>}
    {!closed && row.allIssued && row.complexReason && <p className="mt-3 text-xs font-semibold text-ink-mute">{row.complexReason}</p>}
    {!reviewed && row.status !== 'issued' && row.blockers.length > 0 && <div className="mt-3 rounded-xl bg-warn-bg p-3 text-[12px] font-semibold leading-relaxed text-warn-fg">{row.blockers.join(' · ')}</div>}
    {row.status === 'issued' && item?.mgtKey && <p className="mt-3 break-all text-xs text-checkin-fg">발행 관리번호 {item?.mgtKey}</p>}
    <details className="mt-3 text-[12px] text-ink-mute"><summary className="cursor-pointer font-semibold">고객 요청 내용</summary>{closed && row.completionNote && <p className="mt-2 font-bold">{row.title}</p>}<p className="mt-2 whitespace-pre-wrap leading-relaxed">{row.summary}</p></details>
    {error && <p role="alert" className="mt-3 rounded-xl bg-attention-bg p-3 text-sm font-semibold text-attention-fg">{error}</p>}
    {linking && <div className="mt-3 space-y-2 rounded-xl border border-line bg-paper p-3">
      <strong className="text-sm">선택 {selected.length}건 · {money(sum)}</strong>
      <p className="text-xs text-ink-mute">여러 거래를 선택해도 합산 발행되지 않습니다.</p>
      <div className="flex flex-wrap gap-1">{selected.map(id => <button type="button" key={id}
        disabled={busy || row.requiredIds?.includes(id)} onClick={() => setSelected(prev => prev.filter(v => v !== id))}
        className="rounded-lg bg-white px-2 py-2 text-xs font-bold ring-1 ring-line">{id}{row.requiredIds?.includes(id) ? ' · 원본' : ' ×'}</button>)}</div>
      <div className="flex gap-2"><input aria-label="연결할 거래 검색" value={query} onChange={e => { setQuery(e.target.value); setSearched(false); setCandidates([]); }}
        onKeyDown={e=>{if(e.key==='Enter' && !e.nativeEvent.isComposing) void findTrades();}} disabled={busy}
        placeholder="고객명 또는 거래번호" className="min-w-0 flex-1 rounded-lg border border-line bg-white px-2 py-2 text-sm" />
        <button type="button" disabled={busy} className="tap rounded-lg bg-white px-3 text-sm font-bold ring-1 ring-line" onClick={() => void findTrades()}>거래 찾기</button></div>
      <div className="max-h-64 divide-y divide-line overflow-y-auto">{candidates.map(c => <label key={c.trade_id} className="flex cursor-pointer items-center gap-2 py-2 text-xs">
        <input type="checkbox" className="size-5 shrink-0 accent-brand-600" disabled={busy || row.requiredIds?.includes(c.trade_id)}
          checked={selected.includes(c.trade_id)} onChange={e => {
            const add = e.target.checked;
            setSelected(prev => add ? [...prev,c.trade_id] : prev.filter(id => id !== c.trade_id));
          }}/>
        <span className="min-w-0 flex-1"><strong>{c.trade_id} · {c.customer_name}</strong><br/>{dateLabel(c.checkout_at)}</span>
        <strong>{money(c.amount)}</strong>
      </label>)}</div>
      {searched && !candidates.length && <p className="text-xs text-ink-mute">찾은 거래가 없습니다. 이름 또는 거래번호를 확인해주세요.</p>}
      <button type="button" disabled={busy || !selected.length} onClick={() => void saveLinks()}
        className="tap w-full rounded-lg bg-ink px-2 py-3 text-sm font-bold text-white disabled:opacity-40">{busy ? '확인 중…' : selected.length + '건 연결 저장'}</button>
    </div>}
    {confirming && <div className="mt-3 space-y-2 rounded-xl bg-paper p-3 text-sm">
      <strong>거래 {trades.length}건 · {money(total)}</strong>
      <p>고객 요청과 전달 확인을 모두 마쳤나요? 후속업무만 완료하며 계산서 발행이나 고객 발송은 없습니다.</p>
      <input value={note} onChange={e => setNote(e.target.value)} maxLength={300} aria-label="완료 메모" placeholder="완료 메모 (선택)" className="w-full rounded-lg border border-line p-2"/>
      {reviewKey !== currentKey && <p role="alert">거래 정보가 변경되었습니다. 닫고 다시 확인해주세요.</p>}
      <button type="button" disabled={busy || disabled || reviewKey !== currentKey || !row.allIssued} onClick={() => void complete()}
        className="tap w-full rounded-lg bg-ink px-2 py-3 font-bold text-white disabled:opacity-40">{busy ? '원장 확인 중…' : '모두 확인하고 완료'}</button>
    </div>}
    {editing && <div className="mt-3 space-y-2 rounded-xl border border-line bg-paper p-3">
      <label className="block text-xs font-bold text-ink-soft">등록 발행처<select aria-label="등록 발행처" value={buyers.some(b => b.id === draft.corpNum) ? draft.corpNum : ''} disabled={busy || !tradeId} onChange={e => {
        if (e.target.value) void prepare(e.target.value); else setDraft({ ...EMPTY_BUYER });
      }} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm"><option value="">신규 발행처 정보 입력</option>{buyers.map((b, i) => <option key={`${b.id}:${i}`} value={b.id}>{b.name} · {b.id}</option>)}</select></label>
      {([['corpNum', '사업자등록번호'], ['corpName', '상호'], ['ceoName', '대표자명'], ['email', '수신 이메일'], ['addr', '사업장 주소'], ['bizType', '업태'], ['bizClass', '종목']] as const).map(([key, label]) =>
        <label key={key} className="block text-xs font-semibold text-ink-mute">{label}<input value={draft[key]} onChange={e => setDraft(current => ({ ...current, [key]: e.target.value }))} className="mt-1 w-full rounded-lg border border-line bg-white px-2 py-2 text-sm text-ink" /></label>)}
      <p className="text-xs leading-relaxed text-ink-mute">등록된 발행처를 선택하거나 신규 정보를 입력하세요. 기존 사업자 정보와 다르면 확인 후 발행합니다.</p>
      <button type="button" disabled={busy || !tradeId} onClick={() => void prepare()} className="tap w-full rounded-lg bg-ink px-3 py-2 text-sm font-bold text-white disabled:opacity-40">{busy ? '확인 중…' : '이 정보로 발행 준비'}</button>
    </div>}
    <div className="mt-4 flex flex-wrap gap-2">
      {!closed && editingPanel && <button type="button" disabled={busy} onClick={() => {setEditing(false);setLinking(false);setConfirming(false);setError('');}}
        className="tap rounded-xl border border-line px-3 py-3 text-sm font-bold text-ink-soft">닫기</button>}
      {!closed && !linking && !confirming && !reviewed && !row.complexReason && item && <button type="button" disabled={busy || disabled || editing || !row.canIssue} onClick={() => void issue()} className="tap flex-1 rounded-xl bg-brand-600 px-3 py-3 text-sm font-extrabold text-white disabled:bg-line/70 disabled:text-ink-faint">
        {busy ? '처리 중…' : editing ? '수정한 정보를 먼저 적용해주세요' : row.vatPending ? '부가세 입금 확인 필요' : row.canIssue ? '세금계산서 발행' : '발행 정보 확인 필요'}</button>}
      {!closed && !editingPanel && <>
        {row.allIssued && <button type="button" disabled={busy || disabled} onClick={() => {setReviewKey(currentKey);setConfirming(true);setError('');}}
          className="tap flex-1 rounded-xl bg-ink px-3 py-3 text-sm font-bold text-white">완료 처리</button>}
        {item && !reviewed && !row.complexReason && <button type="button" disabled={busy || disabled}
          onClick={() => {editVersion.current=row.version;setEditing(true);setError('');}} className="tap rounded-xl border border-line px-3 py-3 text-sm font-bold text-ink-soft">정보 수정</button>}
        <button type="button" disabled={busy || disabled} onClick={() => {
          editVersion.current=row.version; setSelected(row.tradeIds || []); setLinking(true);setError('');
          if (query.trim().length >= 2) void findTrades();
        }} className="tap rounded-xl border border-line px-3 py-3 text-sm font-bold text-ink-soft">{trades.length ? '연결 변경' : '거래 연결'}</button>
        {!row.allIssued && row.taskId && <a href={'/follow-ups?task=' + row.taskId} className="tap rounded-xl border border-line px-3 py-3 text-sm font-bold text-ink-soft">후속업무 열기</a>}
      </>}
      {row.conversationUrl && <a href={row.conversationUrl} target="_blank" rel="noreferrer" className="tap rounded-xl border border-line px-3 py-3 text-sm font-bold text-ink-soft">고객 대화</a>}
    </div>
  </article>;
}
