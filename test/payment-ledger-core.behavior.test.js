const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const appRoot = path.join(__dirname, '../apps/today-dashboard');
const localRequire = createRequire(path.join(appRoot, 'package.json'));
const ts = localRequire('typescript');
const source = fs.readFileSync(path.join(appRoot, 'lib/server/paymentLedger.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const copy = value => JSON.parse(JSON.stringify(value));
const account = (changes = {}) => ({ status: '미입금', deposit_status: '', trade_id: '261020-001', customer_name: '김수납', payer_name: '김수납', billed_amount: 100000, paid_amount: 0, opening_paid: 0, balance: 100000, credit: 0, review_required: false, contract_status: '예약', checkout_at: '2026-10-20T09:00:00+09:00', revision: 1, needs_projection: false, baseline_at: '2026-10-19T00:00:00Z', ...changes });
const receipt = (changes = {}) => ({ id: 'receipt-1', source: 'bank', source_id: 'bank-1', amount: 100000, allocated_amount: 0, remaining_amount: 100000, occurred_at: '2026-10-20T00:00:00Z', payer_name: '김수납', status: 'active', revision: 1, review_reason: null, allocations: [], ...changes });
function harness(options = {}) {
  const events = [];
  const calls = { rpc: [], gas: [], queries: [] };
  const state = { accounts: copy(options.accounts || [account()]), receipts: copy(options.receipts || [receipt()]), aliases: copy(options.aliases || []) };
  function query(table) {
    const filters = [];
    let single = false;
    let range = null;
    const chain = {};
    for (const method of ['select', 'order', 'eq', 'in', 'gt', 'range', 'single', 'maybeSingle', 'update']) {
      chain[method] = (...args) => {
        calls.queries.push({ table, method, args: copy(args) });
        if (['eq', 'in', 'gt'].includes(method)) filters.push({ method, key: args[0], value: args[1] });
        if (method === 'range') range = args;
        if (['single', 'maybeSingle'].includes(method)) single = true;
        return chain;
      };
    }
    chain.then = (resolve, reject) => {
      let rows;
      if (table === 'payment_account_balances' || table === 'payment_accounts') rows = state.accounts;
      else if (table === 'payment_receipt_balances' || table === 'payment_receipts') rows = state.receipts;
      else if (table === 'payment_receipt_aliases') rows = state.aliases;
      else if (table === 'customer_redemptions') rows = options.redemptions || [];
      else if (table === 'payment_allocations') rows = state.receipts.flatMap(r => r.allocations.map(a => ({ ...a, receipt_id: r.id })));
      else throw Error('Unexpected table: ' + table);
      rows = rows.filter(row => filters.every(f => f.method === 'eq' ? row[f.key] === f.value : f.method === 'in' ? f.value.includes(row[f.key]) : row[f.key] > f.value));
      if (range) rows = rows.slice(range[0], range[1] + 1);
      return Promise.resolve({ count: options.receiptCount ?? rows.length, data: copy(single ? rows[0] || null : rows), error: null }).then(resolve, reject);
    };
    return chain;
  }
  const db = {
    from: query,
    async rpc(name, args) {
      events.push(name); calls.rpc.push({ name, args: copy(args) });
      if (name === 'payment_ingest_receipt') {
        const input = args.p_receipt;
        if (!state.receipts.length) state.receipts.push(receipt({ ...input, id: 'receipt-1', remaining_amount: input.amount }));
        if (input.status === 'cancelled') state.receipts[0].status = 'cancelled';
        return { data: { success: true, receiptId: state.receipts[0].id, duplicate: !!options.duplicate }, error: null };
      }
      if (name === 'service_bank_sweep') {
        if(options.matchBank) {
          const r=state.receipts[0];r.revision++;r.remaining_amount=0;r.allocated_amount=r.amount;
          r.allocations=[{trade_id:'261020-001',amount:r.amount}];
        }
        return {data:{enabled:true,matched:options.matchBank?1:0,project:[]},error:null};
      }
      if (name === 'payment_set_allocations') {
        if (options.allocateError) return { data: null, error: { message: options.allocateError } };
        const target = state.receipts.find(r => r.id === args.p_receipt_id);
        target.allocations = copy(args.p_allocations);
        target.allocated_amount = target.allocations.reduce((sum, a) => sum + a.amount, 0);
        target.remaining_amount = target.amount - target.allocated_amount;
        target.revision++;
      }
      if (name === 'payment_require_review') state.accounts.find(a => a.trade_id === args.p_trade_id).review_required = true;
      return { data: { success: true }, error: null };
    },
  };
  const mod = { exports: {} };
  vm.runInNewContext(compiled, {
    module: mod, exports: mod.exports, Buffer, Date, Error, console,
    process: { env: { PAYMENT_LEDGER_ENABLED: 'true', PAYMENT_LEDGER_CUTOVER_AT: '2026-10-19T00:00:00Z', NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-service' } },
    require(id) {
      if (id === 'node:crypto') return require(id);
      if (id === '@supabase/supabase-js') return { createClient: () => db };
      if (id === './gasInternalKey.mjs') return { getVillageGasInternalKey: () => 'test-internal' };
      if (id === './gasPublic') return { gasPost: async payload => {
        calls.gas.push(copy(payload)); events.push('gas:' + payload.action);
        if (options.gasError) throw Error(options.gasError);
        if (payload.action === 'paymentLedgerSnapshot') return { success: true, accounts: options.snapshotAccounts === undefined ? state.accounts : options.snapshotAccounts };
        if (payload.action === 'paymentLedgerProjection') return { success: true, applied: [], rejected: [] };
        throw Error('Unexpected GAS action');
      } };
      throw Error('Unexpected module: ' + id);
    },
  });
  return { api: mod.exports, state, events, calls };
}
const inputFor = source => ({ source, sourceId: source + '-1', amount: 100000, occurredAt: '2026-10-20T00:00:00Z', payerName: '김수납' });
const frontInput = { tradeId: '261020-001', paymentKey: 'front-1', paidAmount: 26400, approvalNumber: '12345678', timestamp: '2026-10-20T09:00:00+09:00', customerName: '김수납' };

test('Toss amount and date coincidence offers a candidate but never automatically allocates', async () => {
  const h = harness({ receipts: [receipt({ source: 'toss' })] });
  assert.equal(h.api.receiptCandidates(h.state.receipts[0], h.state.accounts).length, 1, 'fixture must be a matching amount/date candidate');
  const result = await h.api.ingestPayment(inputFor('toss'), 'test', { refresh: false, project: false });
  assert.equal(result.status, 'unmatched');
  assert.equal(h.calls.rpc.some(call => call.name === 'payment_set_allocations'), false);
});
test('verified Toss ingestion reconciles terminal evidence after account refresh and before projection', async () => {
  const h = harness({ receipts: [receipt({ source: 'front', review_reason: '승인 시각 확인 필요' })] });
  await h.api.ingestPayment(inputFor('toss'), 'provider_bridge');
  assert.ok(h.events.indexOf('payment_refresh_accounts') < h.events.indexOf('payment_reconcile_front_approval'));
  assert.ok(h.calls.rpc.some(c => c.name === 'payment_reconcile_front_approval' && c.args.p_receipt_id === 'receipt-1'));
  const bank = harness();
  await bank.api.ingestPayment(inputFor('bank'), 'bank_bridge');
  assert.equal(bank.events.includes('payment_reconcile_front_approval'), false);
});
test('bank import uses only the atomic matching policy and reads back the stored receipt', async () => {
  const h=harness({matchBank:true});
  const result=await h.api.ingestPayment(inputFor('bank'),'bank_bridge',{refresh:false,project:false});
  assert.equal(result.status,'allocated');assert.equal(result.revision,2);
  assert.ok(h.calls.rpc.some(c=>c.name==='service_bank_sweep'&&c.args.p_auto));
  assert.ok(!h.calls.rpc.some(c=>c.name==='payment_set_allocations'));
});
test('batch insert has no standalone auto-allocation before the last receipt', async () => {
  const h=harness({matchBank:true});
  const result=await h.api.ingestPayment(inputFor('bank'),'bank_bridge',{refresh:false,project:false,auto:false});
  assert.equal(result.status,'unmatched');assert.deepEqual(h.calls.rpc.map(r=>r.name),['payment_ingest_receipt']);
});
test('bank amount tie-break leaves equal balances, old bookings, and a settled exact match unallocated', async () => {
  const alternate = account({ trade_id: '261020-002', balance: 60000 });
  for (const accounts of [
    [account(), account({ trade_id: '261020-003' })],
    [account(), alternate, account({ trade_id: '261020-003', balance: 0, paid_amount: 100000 })],
    [alternate, account({ trade_id: '261020-003', checkout_at: '2026-08-01T09:00:00+09:00' })],
    [alternate, account({ trade_id: '261020-003', payer_name: '김수', customer_name: '김수' })],
  ]) {
    const h = harness({
      accounts,
      receipts: [receipt({ payer_name: '김수납(촬영팀) 모바일', raw: { remark1: '김수납(촬영팀)' } })],
    });
    const result = await h.api.ingestPayment(inputFor('bank'), 'bank_bridge', { refresh: false, project: false });
    assert.equal(result.status, 'unmatched');
    assert.equal(h.calls.rpc.some(call => call.name === 'payment_set_allocations'), false);
  }
});
test('duplicate bank receipt manually unlinked at a later revision never automatically rematches', async () => {
  const h = harness({ duplicate: true, receipts: [receipt({ revision: 3 })] });
  const result = await h.api.ingestPayment(inputFor('bank'), 'repeated_bank_feed', { refresh: false, project: false });
  assert.equal(result.duplicate, true);
  assert.equal(result.status, 'unmatched');
  assert.equal(h.calls.rpc.some(call => call.name === 'payment_set_allocations'), false);
  assert.equal(h.state.receipts[0].revision, 3);
});
test('front approval is durably ingested before GAS snapshot failure', async () => {
  const h = harness({ receipts: [], gasError: 'GAS timeout' });
  await assert.rejects(h.api.recordFrontPayment(frontInput), /GAS timeout/);
  assert.equal(h.state.receipts.length, 1);
  assert.equal(h.state.receipts[0].source, 'front');
  assert.equal(h.state.receipts[0].source_id, frontInput.paymentKey);
  assert.equal(h.state.receipts[0].amount, 26400);
  assert.equal(h.state.receipts[0].raw.tradeId, frontInput.tradeId);
  assert.ok(h.events.indexOf('payment_ingest_receipt') < h.events.indexOf('gas:paymentLedgerSnapshot'));
  assert.equal(h.calls.rpc.some(call => call.name === 'payment_set_allocations'), false);
});
test('front approval remains unmatched after allocation fails, with original identity retained', async () => {
  const h = harness({ receipts: [], allocateError: 'receipt revision conflict' });
  await assert.rejects(h.api.recordFrontPayment(frontInput), /receipt revision conflict/);
  assert.equal(h.state.receipts[0].remaining_amount, 26400);
  assert.deepEqual(h.state.receipts[0].allocations, []);
  const ingest = h.calls.rpc.find(call => call.name === 'payment_ingest_receipt').args.p_receipt;
  assert.equal(ingest.approval_number, frontInput.approvalNumber);
  assert.equal(ingest.occurred_at, '2026-10-20T00:00:00.000Z');
  assert.ok(h.events.indexOf('payment_ingest_receipt') < h.events.indexOf('payment_set_allocations'));
});
test('terminal excludes discounts awaiting contract confirmation or showing a stale price', async () => {
  for (const [state, final_amount, expected] of [['applying', null, 0], ['applied', 95000, 0], ['applied', 100000, 1]]) {
    const h = harness({ receipts: [], redemptions: [{ trade_id:'261020-001', state, final_amount }] });
    assert.equal((await h.api.getPayablePaymentBalances(['261020-001'])).length,expected);
  }
});
test('payable lookup blocks explicit reservation of unallocated approval even when canonical source is toss', async () => {
  const h = harness({ accounts: [account(), account({ trade_id: '261020-002' })], receipts: [receipt({ source: 'toss', explicit_trade_id: '261020-001', remaining_amount: 26400 })] });
  const payable = await h.api.getPayablePaymentBalances(['261020-001', '261020-002']);
  assert.deepEqual(Array.from(payable, a => a.trade_id), ['261020-002']);
  assert.equal(h.calls.queries.some(call => call.table === 'payment_receipt_balances' && call.method === 'eq' && call.args[0] === 'source'), false, 'deduplicated source must not bypass pending approval protection');
});
test('historical card cancellation with opening paid requires review instead of silently preserving paid status', async () => {
  const h = harness({ receipts: [], accounts: [account({ opening_paid: 26400, paid_amount: 26400, balance: 73600, baseline_at: '2026-10-20T00:00:00Z' })] });
  const result = await h.api.recordFrontPayment({ ...frontInput, timestamp: '2026-10-18T09:00:00+09:00', cancelled: true });
  assert.equal(result.pendingReview, true);
  const review = h.calls.rpc.find(call => call.name === 'payment_require_review');
  assert.equal(review.args.p_trade_id, '261020-001');
  assert.match(review.args.p_request_id, /^historical-cancel:/);
  assert.equal(h.state.accounts[0].review_required, true);
  assert.equal(h.calls.rpc.some(call => call.name === 'payment_set_allocations'), false);
  assert.ok(h.events.indexOf('payment_ingest_receipt') < h.events.indexOf('payment_require_review'));
});
test('new cancellation after baseline does not incorrectly flag historical opening paid', async () => {
  const h = harness({ receipts: [], accounts: [account({ opening_paid: 26400, baseline_at: '2026-10-19T00:00:00Z' })] });
  const result = await h.api.recordFrontPayment({ ...frontInput, cancelled: true });
  assert.equal(result.ok, true);
  assert.equal(h.calls.rpc.some(call => call.name === 'payment_require_review'), false);
});
test('manual pending and recovered key identities ingest the same unbound approval receipt', async () => {
  const h = harness({ receipts: [] });
  for (const tradeId of ['manual-pending', 'manual-front-1']) {
    const result = await h.api.recordFrontPayment({ ...frontInput, tradeId });
    assert.equal(result.ok, true);
    assert.equal(result.unallocatedAmount, 26400);
  }
  const ingests = h.calls.rpc.filter(call => call.name === 'payment_ingest_receipt');
  assert.equal(ingests.length, 2);
  assert.equal(ingests[0].args.p_receipt.raw.tradeId, null);
  assert.equal(ingests[1].args.p_receipt.raw.tradeId, null);
  assert.deepEqual(ingests[0].args.p_receipt, ingests[1].args.p_receipt, 'changing a local manual display key must not change the immutable approval payload');
  assert.equal(ingests[0].args.p_request_id, ingests[1].args.p_request_id);
  assert.equal(h.calls.rpc.some(call => call.name === 'payment_set_allocations'), false);
});
test('front approval replay acknowledges staff-unlinked receipt without automatically relinking it', async () => {
  const h = harness({ duplicate: true, receipts: [receipt({ source: 'front', source_id: 'front-1', amount: 26400, remaining_amount: 26400, revision: 3, allocations: [] })] });
  const result = await h.api.recordFrontPayment(frontInput);
  assert.equal(result.ok, true);
  assert.equal(result.allocatedAmount, 0);
  assert.equal(result.unallocatedAmount, 26400);
  assert.equal(h.state.receipts[0].revision, 3);
  assert.equal(h.calls.rpc.some(call => call.name === 'payment_set_allocations'), false);
});
test('missing requested GAS account snapshot rejects strict refresh and never exposes an old payable account', async () => {
  const h = harness({ accounts: [account()], snapshotAccounts: [] });
  await assert.rejects(h.api.refreshPaymentAccounts(['261020-001']), /장부에서 예약을 찾지 못/);
  assert.equal(h.calls.rpc.some(call => call.name === 'payment_refresh_accounts'), false, 'incomplete snapshot must not be accepted as a current refresh');
  assert.deepEqual(copy(await h.api.getPayablePaymentBalances(['261020-001'])), []);
  assert.equal(h.calls.queries.some(call => call.table === 'payment_account_balances'), false, 'stale account must not be used after authoritative source omits the reservation');
});
test('phone lookup isolates a missing historical ledger row and still returns the currently verified balance', async () => {
  const current = account({ trade_id: 'CURRENT', billed_amount: 26400, balance: 26400 });
  const h = harness({ accounts: [account({ trade_id: 'HISTORICAL', balance: 99000 }), current], snapshotAccounts: [current] });
  const payable = await h.api.getPayablePaymentBalances(['HISTORICAL', 'CURRENT']);
  assert.deepEqual(copy(payable).map(a => [a.trade_id, a.balance]), [['CURRENT', 26400]]);
  const queried = h.calls.queries.filter(q => q.table === 'payment_account_balances' && q.method === 'in');
  assert.deepEqual(queried.map(q => q.args), [['trade_id', ['CURRENT']]], 'missing rows must never reuse cached payment accounts');
  assert.equal(h.calls.gas.length, 1, 'one authoritative snapshot per phone lookup');
});
test('a failed authoritative phone snapshot still blocks all payment candidates', async () => {
  const h = harness({ gasError: 'upstream unavailable' });
  await assert.rejects(h.api.getPayablePaymentBalances(['261020-001']), /upstream unavailable/);
  assert.equal(h.calls.queries.length, 0);
});

test('self-service requires zero receipts and unpaid status across snapshot and ledger', async () => {
  for (const changes of [
    {paid_amount:10000, balance:90000, status:'부분입금'}, {paid_amount:10000},
    {deposit_status:'입금완료'}, {deposit_status:'결제완료'}, {deposit_status:'일부입금'},
    {status:'입금완료'}, {review_required:true}, {balance:80000}, {credit:500},
  ]) {
    const h = harness({accounts:[account(changes)]});
    assert.deepEqual(copy(await h.api.getPayablePaymentBalances(['261020-001'])), [], JSON.stringify(changes));
  }
  const stale = harness({accounts:[account()], snapshotAccounts:[account({deposit_status:'입금완료'})]});
  assert.deepEqual(copy(await stale.api.getPayablePaymentBalances(['261020-001'])), []);
});
test('explicit approval blocks a second charge even after allocation, cancelled approval alone does not', async () => {
  for (const status of ['active','cancelled']) {
    const h = harness({receipts:[receipt({status, source:'front',explicit_trade_id:'261020-001',remaining_amount:0})]});
    assert.equal((await h.api.getPayablePaymentBalances(['261020-001'])).length, status==='active'?0:1);
  }
});

test('do not offer another payment if the active approval result is truncated', async () => {
  const h = harness({ receiptCount: 2 });
  await assert.rejects(h.api.getPayablePaymentBalances(['261020-001']), /승인 이력/);
});

test('only a recent matching phone preview skips GAS. approval rechecks the sheet', async () => {
  const row = account({observed_at:new Date().toISOString()});
  const preview = [{trade_id:row.trade_id,amount:row.billed_amount,contract_status:row.contract_status}];
  const h=harness({accounts:[row],snapshotAccounts:[]});
  assert.equal((await h.api.getPayablePaymentBalances([row.trade_id],preview)).length,1);
  assert.equal(h.calls.gas.length,0);
  assert.equal((await h.api.getPayablePaymentBalances([row.trade_id])).length,0);
  assert.equal(h.calls.gas.length,1);
  for(const changes of [{observed_at:null},{observed_at:new Date(0).toISOString()},{needs_projection:true},{billed_amount:15000},{contract_status:'취소'}]) {
    const stale=harness({accounts:[{...row,...changes}],snapshotAccounts:[]});
    assert.equal((await stale.api.getPayablePaymentBalances([row.trade_id],preview)).length,0);
    assert.equal(stale.calls.gas.length,1);
  }
  const blocked=harness({accounts:[row],receipts:[receipt({explicit_trade_id:row.trade_id})]});
  assert.equal((await blocked.api.getPayablePaymentBalances([row.trade_id],preview)).length,0);
  assert.equal(blocked.calls.gas.length,0);
});

test('one-time sheet response must match the reservation and the exact refreshed balance and still exclude approvals',async()=>{
  const id='261020-001',observedAt=new Date().toISOString();
  const ready={tradeId:id, observedAt,eligible:true};
  const open=account({observed_at:observedAt});
  for(const [result, count, gas] of [
    [ready,1,0],[{...ready,eligible:false},0,0],
    [{...ready,tradeId:'261020-002'},1,1],
    [{...ready,observedAt:'2025-01-01T00:00:00Z'},1,1],
  ]) {
    const h=harness({accounts:[open]});
    assert.equal((await h.api.getPayablePaymentBalances([id],undefined,result)).length,count);
    assert.equal(h.calls.gas.length,gas);
  }
  const paid=harness({accounts:[open],receipts:[receipt({source:'front',explicit_trade_id:id})]});
  assert.equal((await paid.api.getPayablePaymentBalances([id],undefined,ready)).length,0);
  assert.equal(paid.calls.gas.length,0);
  const partial=harness({accounts:[{...open,paid_amount:500}]});
  assert.equal((await partial.api.getPayablePaymentBalances([id],undefined,ready)).length,0);
});

test('current sheet versions must match the live account, with approvals and payment checks still enforced',async()=>{
  const id='261020-001';
  const proof={tradeId:id,observedAt:'',eligible:true,revision:{amount:100000,contractStatus:'예약'}};
  for(const [patch,approved,gas,expected] of [
    [{},false,0,1],[{},true,0,0],[{paid_amount:500},false,0,0],
    [{credit:500},false,0,0],[{review_required:true},false,0,0],[{deposit_status:'입금완료'},false,0,0],
    [{billed_amount:80000},false,1,0],[{contract_status:'취소'},false,1,0],[{needs_projection:true},false,1,0]
  ]){
    const h=harness({accounts:[account(patch)],snapshotAccounts:[],receipts:approved?[receipt({explicit_trade_id:id})]:[]});
    assert.equal((await h.api.getPayablePaymentBalances([id],undefined,proof)).length,expected);
    assert.equal(h.calls.gas.length,gas);
  }
});
