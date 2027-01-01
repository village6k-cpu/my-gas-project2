const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const { createRequire } = require('node:module');
const appRoot = path.join(__dirname, '../apps/today-dashboard'), appRequire = createRequire(path.join(appRoot, 'package.json'));
const ts = appRequire('typescript'), next = appRequire('next/server');
const model = import('../apps/today-dashboard/lib/followups/invoice-model.mjs');
const clone = x => JSON.parse(JSON.stringify(x));
const work = { id: '11111111-1111-4111-8111-111111111111', version: 1, work_type: 'tax_invoice', state: 'open', title: '고객 계산서 발행', summary: '261102-001 계산서 요청', payload: { business_key: '261102-001' }, first_opened_at: '2026-11-02T01:00:00.000Z' };
const item = { tradeId: '261102-001', customerName: '고객', status: 'ready', canIssue: true, amount: 43890, buyer: { corpNum: '1234567890', email: 'invoice@example.com' }, fingerprint: 'a'.repeat(64), missing: [] };
const body = { action: 'issue', id: work.id, expectedVersion: 1, tradeId: item.tradeId, fingerprint: item.fingerprint, buyer: item.buyer };
async function harness(options = {}) {
  const calls = { claims: [], gas: [], rpc: [], updates: [], reads: 0 };
  const query = { select() { return this; }, eq() { return this; }, in() { return this; }, order() { return this; }, range() { return this; },
    update(data) { this.patch = clone(data); calls.updates.push(clone(data)); return this; }, maybeSingle() {
    calls.reads++; return Promise.resolve({ data: { ...clone(work), ...(options.work || {}), ...(this.patch || {}), ...(options.concurrent && calls.reads > 1 ? { version: 2 } : {}) }, error: null });
  }, then(resolve) { return Promise.resolve({ data: options.listWork || [], error: null }).then(resolve); } };
  const db = { from: () => ({ ...query }), async rpc(name, args) { calls.rpc.push({ name, args }); return { data: options.completionConflict ? { applied: false, row: null } : { applied: true, row: { state: 'resolved', version: 2, resolution_evidence: {} } }, error: null }; } };
  db.schema = schema => {
    assert.equal(schema, 'village');
    return {
      rpc: async (name, args) => {
        if(name==='service_vat_status') {
          assert(args.p_trades.length<=200);
          return {data:options.vat ? [{trade_id:item.tradeId,stage:options.vat,tax:3990}] : [],error:null};
        }
        if(name==='complete_invoice_review') {
          calls.rpc.push({name,args:clone(args)});
          return options.conflict ? {error:{code:'40001'}} : {data:2,error:null};
        }
        assert.equal(name, 'service_claim_invoice');
        calls.claims.push(clone(args));return {data: !options.denied,error:null};
      },
      from: name => {
        if(name==='trades') return {...query,then(resolve){
          return Promise.resolve({data:options.issuedLedger?[{trade_id:item.tradeId,proof_type:'세금계산서',issue_status:'발행완료'}]:[],error:null}).then(resolve);
        }};
        assert.equal(name,'service_links');
        return {...query,then(resolve) {
          const data=(options.listWork||[]).filter(w=>w.state!=='resolved').map(w=>({
            source_id:w.id,service_tasks:{lane:w.lane||'staff',phase:'ready',next_at:options.nextAt||null}}));
          return Promise.resolve({data,error:null}).then(resolve);
        }};
      }
    };
  };
  const module = { exports: {} }, m = await model;
  const source = fs.readFileSync(path.join(appRoot, 'lib/server/invoiceRequests.ts'), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(js, { module, exports: module.exports, process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-service' } }, console, require: id => {
    if (id === '@supabase/supabase-js') return { createClient: () => db };
    if (id === 'node:crypto') return require(id);
    if (id.includes('invoice-model')) return m;
    if (id.includes('gasPublic')) return { gasPost: async input => {
      calls.gas.push(clone(input));
      if (input.action === 'taxInvoiceWorkspace') return { success: true, buyers: [], items: (input.options.targets || input.tids.map(tradeId => ({ key: tradeId, tradeId }))).map(target => ({ ...clone(item), ...(options.issuedLedger && options.unissued !== target.tradeId ? {proofType:'세금계산서',issueStatus:'발행완료',canIssue:false}:{}), tradeId: target.tradeId, workspaceKey: target.key, ...(target.buyer ? { buyer: target.buyer } : {}) })) };
      if (input.dryRun === true) return { success: true, item: { ...clone(item), ...(options.preview || {}) }, ...(options.alreadyIssued ? { alreadyIssued: true } : {}) };
      if (options.timeout) throw Error('network timeout');
      if (options.unknown) return { success: false, outcomeUnknown: true, error: '発行結果確認必要' };
      return { success: true, item: { ...clone(item), status: 'issued', canIssue: false, mgtKey: 'PROVIDER-1', ...(options.issued || {}) } };
    } };
    throw Error('unmocked ' + id);
  } });
  return { api: module.exports, calls };
}
test('supply-only invoice stays blocked until the supplement is verified, even after saving a buyer',async()=>{
  const h=await harness({vat:'pending',listWork:[work]});
  const view=await h.api.listInvoiceRequests(false,false);
  assert.equal(view.rows[0].vatPending,3990);assert.equal(view.rows[0].canIssue,false);
  const prepared=await h.api.processInvoiceRequest({...body,action:'prepare'},'heybilli:actor');
  assert.equal(prepared.row.canIssue,false);
  await assert.rejects(()=>h.api.processInvoiceRequest(body,'heybilli:actor'),/부가세 입금/);
  assert.equal(h.calls.claims.length,0);assert.ok(!h.calls.gas.some(x=>x.dryRun===false));
  const paid=await harness({vat:'confirmed',listWork:[work]});
  const row=(await paid.api.listInvoiceRequests(false,false)).rows[0];
  assert.equal(row.vatPaid,3990);assert.equal(row.canIssue,true);
  assert.equal((await paid.api.processInvoiceRequest(body,'heybilli:actor')).issued,true);
  assert.equal(paid.calls.claims.length,1);
});
test('real issuance verifies dry-run first and completes only after persisted provider evidence', async () => {
  const h = await harness(); const result = await h.api.processInvoiceRequest(body, 'heybilli:actor');
  assert.deepEqual(h.calls.claims,[{p_source:work.id,p_version:1,p_trade:item.tradeId,p_actor:'actor',p_path:'staff'}]);
  assert.equal(result.issued, true); assert.equal(result.row.workState, 'resolved'); assert.equal(result.row.version, 2);
  assert.deepEqual(h.calls.gas.map(c => c.dryRun), [true, false]); assert.equal(h.calls.rpc.length, 1);
  assert.equal(h.calls.updates[0].resolution_evidence.taxInvoice.mgtKey, 'PROVIDER-1');
});
test('dry run never sends an invoice or completes a work item', async () => {
  const h = await harness(); const result = await h.api.processInvoiceRequest({ ...body, dryRun: true }, 'actor');
  assert.equal(result.dryRun, true); assert.equal(h.calls.gas.length, 1); assert.equal(h.calls.rpc.length, 0); assert.equal(h.calls.updates.length, 0);
});
test('provider timeout, negative acknowledgment and missing management key never complete work', async () => {
  for (const options of [{ timeout: true }, { unknown: true }, { issued: { mgtKey: '' } }]) {
    const h = await harness(options); await assert.rejects(h.api.processInvoiceRequest(body, 'actor')); assert.equal(h.calls.rpc.length, 0);
  }
});
test('amount review and concurrent work edit block the final external call', async () => {
  for (const options of [{ preview: { canIssue: false } }, { concurrent: true }]) {
    const h = await harness(options); await assert.rejects(h.api.processInvoiceRequest(body, 'actor')); assert.equal(h.calls.gas.length, 1); assert.equal(h.calls.rpc.length, 0);
  }
});
test('correction and combined requests cannot use the single-trade issue endpoint', async () => {
  for (const title of ['고객 합산 계산서 요청', '고객 계산서 정정 요청']) {
    const h = await harness({ work: { title } }); await assert.rejects(h.api.processInvoiceRequest(body, 'actor')); assert.equal(h.calls.gas.length, 0);
  }
});
test('completion conflict reports invoice success without replaying external issuance', async () => {
  const h = await harness({ completionConflict: true }); const result = await h.api.processInvoiceRequest(body, 'actor');
  assert.equal(result.issued, true); assert.ok(result.warning); assert.equal(result.row.status, 'issued'); assert.equal(result.row.workState, 'open'); assert.equal(h.calls.gas.length, 2);
});
test('both HTTP methods authenticate before accessing work, finance or issuance', async () => {
  const mod = { exports: {} }; let calls = 0;
  const source = fs.readFileSync(path.join(appRoot, 'app/api/follow-ups/invoices/route.ts'), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(js, { module: mod, exports: mod.exports, require: id => {
    if (id === 'next/server') return next;
    if (id.includes('serviceAccess')) return {serviceAccess:()=>calls++,invoiceAvailable:()=>calls++};
    if (id.includes('authCache')) return { getAuthedUser: async () => null };
    if (id.includes('invoiceRequests')) return { listInvoiceRequests: () => calls++, processInvoiceRequest: () => calls++, searchInvoiceTrades: () => calls++ };
    throw Error(id);
  } });
  for (const method of ['GET', 'POST']) assert.equal((await mod.exports[method](new next.NextRequest('https://example.test/api/follow-ups/invoices', { method }))).status, 401);
  assert.equal(calls, 0);
});
test('prepare persists the explicitly chosen trade and buyer with a new version', async () => {
  const h = await harness(); const result = await h.api.processInvoiceRequest({ ...body, action: 'prepare', tradeId: '261102-002' }, 'actor');
  assert.equal(result.row.version, 2); assert.equal(h.calls.updates[0].resolution_evidence.invoiceDraft.tradeId, '261102-002');
  assert.equal(h.calls.rpc.length, 0); assert.ok(h.calls.gas.every(c => c.action === 'taxInvoiceWorkspace'));
});
test('prepare dry run does not write a selection or send an invoice', async () => {
  const h = await harness(); const result = await h.api.processInvoiceRequest({ ...body, action: 'prepare', dryRun: true }, 'actor');
  assert.equal(result.dryRun, true); assert.equal(h.calls.updates.length, 0); assert.equal(h.calls.rpc.length, 0);
});
test('list refresh uses the prepared target and verified evidence instead of original trade text', async () => {
  const prepared = { ...clone(work), resolution_evidence: { invoiceDraft: { tradeId: '261102-002', buyer: item.buyer } } };
  const h = await harness({ listWork: [prepared] }); const result = await h.api.listInvoiceRequests();
  assert.equal(result.rows[0].item.tradeId, '261102-002'); assert.equal(h.calls.gas[0].options.targets[0].key, work.id);
});
test('a denied invoice claim never reaches live issuance or marks the job complete',async()=>{
  const h=await harness({denied:true});
  await assert.rejects(h.api.processInvoiceRequest(body,'heybilli:actor'),/발행 보류/);
  assert.equal(h.calls.claims.length,1);
  assert.deepEqual(h.calls.gas.map(c=>c.dryRun),[true]);
  assert.equal(h.calls.updates.length,0);assert.equal(h.calls.rpc.length,0);
});
test('staff invoice list excludes waiting tasks until their scheduled check',async()=>{
  const h=await harness({listWork:[work],nextAt:new Date(Date.now()+3600000).toISOString()});
  assert.equal((await h.api.listInvoiceRequests(true,false)).count,0);
});
test('active manager list omits archives and resolved history, preview never issues or reads GAS',async()=>{
  const h=await harness({listWork:[work,{...work,id:'past',lane:'archive'},{...work,id:'done',state:'resolved'}]});
  const quick=await h.api.listInvoiceRequests(false,true,'preview');
  assert.deepEqual(clone(quick.rows.map(r=>r.id)),[work.id]);
  assert.equal(quick.rows[0].canIssue,false);
  assert.equal(h.calls.gas.length,0);
  const full=await h.api.listInvoiceRequests(false,true);
  assert.equal(full.rows.length,1);
  assert.equal(h.calls.gas[0].options.targets.length,1);
  assert.equal((await h.api.listInvoiceRequests(true,true)).count,1);
  assert.equal((await h.api.listInvoiceRequests(false,true,'history')).rows.length,2);
});
test('existing issued ledger with follow-up instructions is separate, a correction remains open',async()=>{
  for(const [title,expected] of [['고객 계산서 전송 결과 확인',true],['고객 계산서 정정본 확인',false]]){
    const h=await harness({listWork:[{...work,title,summary:'계산서 재발행하지 마세요.'}],issuedLedger:true});
    const hint=(await h.api.listInvoiceRequests(false,true,'preview')).rows[0];
    assert.equal(hint.followOnly,expected);
    assert.equal(hint.canIssue,false);
    const r=(await h.api.listInvoiceRequests(false,true)).rows[0];
    assert.equal(!!r.followOnly,expected);
    assert.equal(r.canIssue,false);
  }
});

const group = Array.from({length:7},(_,i)=>'261102-00'+(i+1));
const bundle = {...work,payload:{business_key:group.join(' ')},resolution_evidence:{invoiceDraft:{tradeId:'261224-004'}}};
const complete = {id:work.id,action:'complete',expectedVersion:1,taskId:'task',taskVersion:7,confirmed:true,
  amounts:group.map(()=>item.amount),tradeIds:group};
test('seven original IDs override a mistaken single selection and share one read-only ledger call',async()=>{
  const h=await harness({work:bundle,listWork:[bundle],issuedLedger:true});
  const r=(await h.api.listInvoiceRequests()).rows[0];
  assert.deepEqual(clone(r.tradeIds),group); assert.equal(r.allIssued,true);
  assert.equal(r.trades.length,7); assert.equal(r.canIssue,false);
  assert.equal(r.item,null); assert.equal(h.calls.gas.length,1);
  assert.deepEqual(h.calls.gas[0].tids,group); assert.doesNotMatch(r.complexReason,/합산/);
  for(const action of ['prepare','issue']) await assert.rejects(h.api.processInvoiceRequest({...body,action},'actor'),/단건/);
  assert.equal(h.calls.gas.length,1);
});
test('links save only on explicit selection and survive refresh, without preparing or issuing a single invoice',async()=>{
  const h=await harness();
  const linked=await h.api.processInvoiceRequest({...complete,action:'link'},'actor');
  assert.deepEqual(h.calls.updates[0].resolution_evidence.invoiceDraft,{tradeIds:group});
  assert.equal(linked.row.version,2);assert.equal(linked.row.canIssue,false);
  const refreshed=await harness({listWork:[{...work,...h.calls.updates[0]}]});
  assert.deepEqual(clone((await refreshed.api.listInvoiceRequests()).rows[0].tradeIds),group);
  assert.deepEqual(h.calls.claims,[]);assert.deepEqual(h.calls.rpc,[]);
  const one=await harness({vat:'pending'});
  const single=await one.api.processInvoiceRequest({...complete,action:'link',tradeIds:[item.tradeId]},'actor');
  assert.equal(single.row.vatPending,3990);assert.equal(single.row.canIssue,false);
});
test('review rechecks every amount and issued marker, then closes only the selected task without issuing',async()=>{
  const h=await harness({work:bundle,issuedLedger:true});
  const result=await h.api.processInvoiceRequest(complete,'heybilli:staff');
  assert.equal(result.completed,true);assert.equal(result.row.workState,'resolved');
  assert.equal(h.calls.gas.length,1);assert.equal(h.calls.gas[0].action,'taxInvoiceWorkspace');
  assert.equal(h.calls.rpc.length,1);assert.equal(h.calls.rpc[0].name,'complete_invoice_review');
  const p=h.calls.rpc[0].args;
  assert.equal(p.p_actor,'staff');assert.equal(p.p_task_version,7);assert.equal(p.p_source,work.id);
  assert.deepEqual(p.p_review.trades.map(t=>t.tradeId),group);
  assert.match(p.p_note,/7건 307,230원/);assert.equal(h.calls.claims.length,0);
  const history=await harness({listWork:[{...bundle,state:'resolved',resolution_evidence:{invoiceReview:p.p_review,serviceAudit:{note:p.p_note}}}]});
  const saved=(await history.api.listInvoiceRequests(false,true,'history')).rows[0];
  assert.equal(saved.completionNote,p.p_note);assert.equal(saved.trades.length,7);assert.equal(history.calls.gas.length,0);
});
test('a partial selection, unissued line, changed amount, unchecked confirmation or conflict cannot close the request',async()=>{
  for(const [options,patch] of [[{unissued:group[5]},{}],[{},{tradeIds:group.slice(0,6)}],[{},{amounts:[1]}],
    [{},{confirmed:false}],[{},{tradeIds:[...group,group[0]]}],[{},{action:'link',tradeIds:[group[0]]}],[{conflict:true},{}]]) {
    const h=await harness({work:bundle,issuedLedger:true,...options});
    await assert.rejects(h.api.processInvoiceRequest({...complete,...patch},'actor'));
    assert.equal(h.calls.claims.length,0);assert.equal(h.calls.updates.length,0);
    assert.equal(h.calls.rpc.length,options.conflict?1:0);assert.ok(h.calls.gas.every(c=>c.action==='taxInvoiceWorkspace'));
  }
});
test('history opens from saved records and only checks the requested row against GAS on demand',async()=>{
  const h=await harness({listWork:[{...work,state:'resolved'}]});
  const history=await h.api.listInvoiceRequests(false,true,'history');
  assert.equal(history.rows[0].historySummary,true);assert.equal(h.calls.gas.length,0);
  const detail=await h.api.listInvoiceRequests(false,true,'history',work.id);
  assert.equal(detail.rows[0].item.tradeId,item.tradeId);assert.equal(h.calls.gas.length,1);
  const hidden=await harness({listWork:[{...work,lane:'archive'}]});
  assert.equal((await hidden.api.listInvoiceRequests(false,false,'history',work.id)).rows.length,0);
  assert.equal(hidden.calls.gas.length,0);
});
