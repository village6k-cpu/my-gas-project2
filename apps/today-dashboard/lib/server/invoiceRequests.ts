import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { gasPost } from './gasPublic';
import { invoiceWorkReferences, invoiceRequestRow, invoiceRequestSummary } from '../followups/invoice-model.mjs';

type Row = Record<string, any>;
const FIELDS = 'id,version,work_type,title,summary,payload,priority,state,room_key,first_opened_at,resolution_evidence';
export class InvoiceRequestError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export function invoiceDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new InvoiceRequestError('계산서 작업대 연결 설정이 없습니다', 503);
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
function checked(result: { data: any; error: { message: string } | null }) {
  if (result.error) throw new Error('계산서 요청을 읽지 못했습니다');
  return result.data;
}
async function workspace(tids: string[], options: Row = {}): Promise<Row> {
  const result = await gasPost({ action: 'taxInvoiceWorkspace', tids, options }) as Row;
  if (result?.success !== true || !Array.isArray(result.items) || !Array.isArray(result.buyers)) throw new Error(result?.error || '계산서 원본 정보를 확인하지 못했습니다');
  if (tids.some(id => !result.items.some((item: Row) => item.tradeId === id))) throw new Error('계산서 원본 조회 결과가 누락되었습니다');
  return result;
}
// Never trust the sheet's 입금완료 label alone for a supply-only settlement.
async function vatStatuses(db: ReturnType<typeof invoiceDb>, ids: string[]) {
  const byTrade = new Map<string, Row>();
  const unique = [...new Set(ids)];
  for (let offset = 0; offset < unique.length; offset += 200) {
    const statuses = checked(await db.schema('village').rpc('service_vat_status', {
      p_trades: unique.slice(offset, offset + 200),
    }));
    if (!Array.isArray(statuses)) throw new InvoiceRequestError('부가세 입금 정보를 다시 확인해주세요', 503);
    for (const entry of statuses) byTrade.set(entry.trade_id, entry);
  }
  return byTrade;
}
function withVat(row: Row, statuses: Map<string, Row>) {
  const vat = statuses.get(row.item?.tradeId);
  if (!vat || row.status === 'issued') return row;
  if (vat.stage === 'confirmed' || vat.stage === 'manual') return { ...row, vatPaid: vat.tax };
  const pending = vat.stage === 'pending';
  return { ...row, vatPending: pending ? vat.tax : null, canIssue: false, status: 'needs_info',
    blockers: [pending ? '부가세 입금 확인 후 발행하세요. 중복 입금을 요청하지 마세요.' :
      '수납 내역 반영 대기 중입니다. 장부를 새로 확인해 주세요.', ...row.blockers] };
}
// 기존 발행 뒤의 전달·안내 확인은 원장에 발행이 기록된 경우에만 분리한다.
// 재발행 금지 문구는 정정 지시가 아니다. 실제 정정·합산·수신처 불일치는 남긴다.
function followOnly(work: Row, item?: Row) {
  if (item?.proofType !== '세금계산서' || item.issueStatus !== '발행완료') return false;
  const text = [work.title, work.summary, work.payload?.owner_request_summary, work.payload?.recommended_action]
    .join(' ').replace(/재발행(?:과 [^.!?\n]{1,20})?하지\s*(?:말|마)/g, '');
  if (/정정|수정|취소|합산|재발행|현금영수증/.test(text) || item.missing?.some((x:string) => /다릅니다|중복 확인/.test(x))) return false;
  return /전송 결과|전달 확인|발급과 거래내역 반영을 확인|발행 완료/.test(text);
}

export async function listInvoiceRequests(countOnly = false, manager = false, view: 'active'|'preview'|'history' = 'active') {
  const db = invoiceDb();
  const history = view === 'history';
  const work: Row[] = [];
  const states = ['open', 'in_progress', 'snoozed', ...(history ? ['resolved'] : [])];
  for (let offset = 0; offset < 5000; offset += 1000) {
    const rows = checked(await db.from('work_items_v2').select(FIELDS).eq('work_type', 'tax_invoice')
      .in('state', states).order('id').range(offset, offset + 999)) as Row[];
    work.push(...rows);
    if (rows.length < 1000) break;
    if (offset === 4000) throw new Error('계산서 요청이 조회 범위를 초과했습니다');
  }

  // 대표도 근무 후속업무와 같은 목록으로 시작한다. 이전 기록은 별도 요청으로만 연다.
  const active = work.filter(w => w.state !== 'resolved');
  const allowed = new Map<string, Row>();
  if (!history || manager) {
    for (let i=0; i<active.length; i+=100) {
      const lane = history ? 'archive' : 'staff';
      const refs = checked(await db.schema('village').from('service_links')
        .select('source_id,service_tasks!inner(lane,phase,next_at,next_step)')
        .in('source_id',active.slice(i,i+100).map(w=>w.id)).eq('active',true)
        .eq('service_tasks.kind','tax_invoice').eq('service_tasks.lane',lane)) as Row[];
      for (const {source_id,service_tasks: task} of refs) {
        if (task.lane === lane && task.phase !== 'closed' && (!task.next_at || Date.parse(task.next_at) <= Date.now()))
          allowed.set(source_id, task);
      }
    }
  }
  for (let i=work.length-1;i>=0;i--) {
    if (work[i].state === 'resolved' ? !history : !allowed.has(work[i].id)) work.splice(i,1);
  }
  if (countOnly) return {ok:true,count:work.length};
  work.sort((a,b) => Number(b.priority === 'p0') - Number(a.priority === 'p0') || a.first_opened_at.localeCompare(b.first_opened_at));
  if (view === 'preview') {
    // 목록에서도 발행 후 확인을 분리하되 동기화된 발행 표시는 발행 권한으로 사용하지 않는다.
    const ids = [...new Set(work.flatMap(w => invoiceWorkReferences(w).ids))];
    const hints = new Map<string, Row>();
    for (let i = 0; i < ids.length; i += 100) {
      const trades = checked(await db.schema('village').from('trades')
        .select('trade_id,proof_type,issue_status').in('trade_id', ids.slice(i,i+100))) as Row[];
      for (const t of trades) hints.set(t.trade_id, { proofType: t.proof_type, issueStatus: t.issue_status });
    }
    const rows = work.map(w => {
      const row = invoiceRequestRow(w);
      return { ...row, nextStep: allowed.get(w.id)?.next_step,
        followOnly: row.tradeIds.length === 1 && followOnly(w,hints.get(row.tradeIds[0])) };
    });
    return {ok:true, preview:true, rows, buyers:[]};
  }
  const targets = work.flatMap(w => { const r = invoiceWorkReferences(w); return r.ids.length === 1
    ? [{ key: w.id, tradeId: r.ids[0], ...(r.buyer ? { buyer: r.buyer } : {}), ...(r.expectedAmount != null ? { expectedAmount: r.expectedAmount } : {}) }] : []; });
  const items: Row[] = []; let buyers: Row[] = []; let observedAt = new Date().toISOString();
  // 부가세와 원장 조회는 독립적이다. 거래 연결이 필요한 요청은 발행처 선택지도 필요하다.
  const [statuses] = await Promise.all([
    vatStatuses(db, targets.map(t => t.tradeId)),
    (async () => {
      for (let offset = 0; work.length && offset < Math.max(1, targets.length); offset += 200) {
        const batch = targets.slice(offset, offset + 200);
        const snapshot = await workspace([...new Set(batch.map(t => t.tradeId))] as string[], { targets: batch });
        items.push(...snapshot.items); buyers = snapshot.buyers; observedAt = snapshot.observedAt;
      }
    })(),
  ]);
  const byKey = new Map(items.map(i => [i.workspaceKey, i]));
  const rows = work.map(w => {
    const item = byKey.get(w.id);
    if (invoiceWorkReferences(w).ids.length === 1 && !item) throw new Error('계산서 요청별 원본 확인이 누락되었습니다');
    const row = withVat(invoiceRequestRow(w, item || null), statuses);
    const nextStep = allowed.get(w.id)?.next_step;
    if (w.state !== 'resolved' && (row.status === 'issued' || followOnly(w,item))) {
      return {...row, nextStep, followOnly:true, canIssue:false};
    }
    return {...row, nextStep};
  });
  return { ok: true, rows, summary: invoiceRequestSummary(rows), buyers, observedAt };
}
export async function searchInvoiceTrades(search: string) {
  const value = search.trim();
  if (value.length < 2 || value.length > 80 || /[,()%_*]/.test(value)) throw new InvoiceRequestError('고객명 또는 거래번호를 2자 이상 입력해주세요');
  const db = invoiceDb();
  return { ok: true, trades: checked(await db.schema('village').from('trades')
    .select('trade_id,customer_name,checkout_at,amount,billing_company,issue_status')
    .or(`customer_name.ilike.%${value}%,trade_id.ilike.%${value}%`).neq('contract_status', '취소').order('checkout_at', { ascending: false }).limit(30)) };
}
async function currentWork(body: Row, db: ReturnType<typeof invoiceDb>) {
  if (!/^[a-f0-9-]{36}$/i.test(body.id || '') || !Number.isSafeInteger(body.expectedVersion)) throw new InvoiceRequestError('계산서 요청 식별자 오류');
  const work = checked(await db.from('work_items_v2').select(FIELDS).eq('id', body.id).eq('work_type', 'tax_invoice').maybeSingle()) as Row | null;
  if (!work || work.version !== body.expectedVersion || ['resolved', 'dismissed'].includes(work.state)) throw new InvoiceRequestError('다른 곳에서 변경된 요청입니다. 새로고침해주세요', 409);
  return work;
}
export async function processInvoiceRequest(body: Row, actor: string) {
  if (!['prepare', 'issue'].includes(body.action) || !/^\d{6}-\d{3}$/.test(body.tradeId || '')) throw new InvoiceRequestError('발행할 거래를 선택해주세요');
  const db = invoiceDb(), work = await currentWork(body, db);
  if(work.resolution_evidence?.popbill || work.resolution_evidence?.taxInvoice)
    throw new InvoiceRequestError('발행 기록이 있습니다. 재발행하지 말고 전달 상태를 대조하세요.',409);
  const references = invoiceWorkReferences(work);
  if (body.action === 'issue' && references.complexReason) throw new InvoiceRequestError(references.complexReason);
  const options = { ...(body.buyerId ? { buyerId: body.buyerId } : {}), ...(body.buyer ? { buyer: body.buyer } : {}) };
  if (body.action === 'prepare') {
    const snapshot = await workspace([body.tradeId], options);
    const statuses = await vatStatuses(db, [body.tradeId]);
    const draft = { tradeId: body.tradeId, buyer: snapshot.items[0].buyer, fingerprint: snapshot.items[0].fingerprint };
    const evidence = { ...(work.resolution_evidence || {}), invoiceDraft: draft };
    if (body.dryRun === true) return { ok: true, dryRun: true, row: withVat(invoiceRequestRow(work, snapshot.items[0]), statuses), buyers: snapshot.buyers };
    const saved = checked(await db.from('work_items_v2').update({ resolution_evidence: evidence, version: work.version + 1, updated_at: new Date().toISOString() })
      .eq('id', work.id).eq('version', work.version).select(FIELDS).maybeSingle()) as Row | null;
    if (!saved) throw new InvoiceRequestError('다른 곳에서 변경된 요청입니다. 새로고침해주세요', 409);
    return { ok: true, row: withVat(invoiceRequestRow(saved, snapshot.items[0]), statuses), buyers: snapshot.buyers };
  }
  if (!/^[a-f0-9]{64}$/.test(body.fingerprint || '')) throw new InvoiceRequestError('발행 정보를 다시 확인해주세요');
  const request = { action: 'issueTaxInvoiceWorkspace', tradeId: body.tradeId, fingerprint: body.fingerprint, buyer: body.buyer };
  const preview = await gasPost({ ...request, dryRun: true }) as Row;
  if (preview?.success !== true || !preview.item || !preview.alreadyIssued && preview.item.canIssue !== true) throw new InvoiceRequestError(preview?.error || '발행 정보를 다시 확인해주세요', 409);
  if (!preview.alreadyIssued) {
    const status = (await vatStatuses(db, [body.tradeId])).get(body.tradeId);
    if (status && !['confirmed','manual'].includes(status.stage))
      throw new InvoiceRequestError('부가세 입금 확인 후 발행하세요. 원장을 새로 확인해 주세요.', 409);
  }
  if (body.dryRun === true) return { ok: true, dryRun: true, row: invoiceRequestRow(work, preview.item) };
  await currentWork(body, db); // 원본 조회 중 다른 직원이 종료·수정한 요청은 발행하지 않는다.
  if(!preview.alreadyIssued) {
    const {data:reserved,error}=await db.schema('village').rpc('service_claim_invoice',{
      p_source:work.id,p_version:work.version,p_trade:body.tradeId,p_actor:actor.replace(/^heybilli:/,''),p_path:'staff',
    });
    if(error||reserved!==true) throw new InvoiceRequestError('발행 보류 · 거래 연결, 기존 발행 시도와 팝빌 내역을 확인하세요. 중복 발행하지 마세요.',409);
  }
  const operationId = createHash('sha256').update(`${body.tradeId}:${body.fingerprint}`).digest('hex');
  let result: Row;
  try {
    result = preview.alreadyIssued ? preview : await gasPost({ ...request, dryRun: false, mutationId: operationId,
      operationId, capability: 'invoice.workspace_issue' }) as Row;
  } catch {
    throw new InvoiceRequestError('발행 결과를 확인하지 못했습니다. 다시 발행하지 말고 새로고침 후 원장을 확인해주세요.', 503);
  }
  if (result?.success !== true || result.item?.status !== 'issued' || !result.item.mgtKey) throw new InvoiceRequestError(result?.error || '발행 결과 확인이 필요합니다. 다시 발행하지 마세요', 503);
  let warning: string | null = null;
  let finalWork = work;
  try {
    const completion = checked(await db.rpc('complete_heybilli_work_item_v2', {
      p_id: work.id, p_expected_version: work.version, p_completed_by: actor,
    }));
    if (completion?.applied !== true || completion.row?.state !== 'resolved') throw new Error('completion conflict');
    finalWork = { ...work, state: 'resolved', version: completion.row.version };
    const evidence = { ...(completion.row.resolution_evidence || {}), taxInvoice: {
      tradeId: body.tradeId, amount: result.item.amount, buyer: result.item.buyer, mgtKey: result.item.mgtKey, verifiedAt: new Date().toISOString(),
    } };
    const stored = await db.from('work_items_v2').update({ resolution_evidence: evidence }).eq('id', work.id).eq('version', completion.row.version);
    if (stored.error) warning = '계산서는 발행됐습니다. 업무 기록의 증빙 연결을 확인해주세요.';
  } catch { warning = '계산서는 발행됐습니다. 후속조치 완료 상태만 다시 확인해주세요.'; }
  return { ok: true, issued: true, row: invoiceRequestRow(finalWork, result.item), warning };
}
