const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const { createRequire } = require('node:module');
const appRoot = path.join(__dirname, '../apps/today-dashboard'), ts = createRequire(path.join(appRoot, 'package.json'))('typescript');
const source = fs.readFileSync(path.join(appRoot, 'components/InvoiceRequestsView.tsx'), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText + '\nmodule.exports.Card = InvoiceCard; module.exports.rentalLabel = rentalLabel;';
function harness(overrides = {}) {
  let cursor = 0, states = [], requests = [], row;
  const buyer = { corpNum: '1234567890', corpName: 'A', ceoName: '대표', email: 'a@example.com', addr: '', bizType: '', bizClass: '' };
  row = { id: 'work', version: 1, title: '고객 계산서', summary: '요청', requestedAt: '2026-11-02T00:00:00Z', customerLabel: '고객', status: 'ready', canIssue: true, blockers: [], workState: 'open',
    item: { tradeId: '261102-001', buyer, amount: 43890, fingerprint: 'a'.repeat(64) }, ...overrides };
  const mod = { exports: {} };
  const react = { useState(initial) { const i = cursor++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; },
    useRef(initial) { const i = cursor++; if (!(i in states)) states[i] = { current: initial }; return states[i]; }, useEffect() {}, useCallback: f => f, useMemo: f => f() };
  vm.runInNewContext(js, { module: mod, exports: mod.exports, console, Date, require: id => {
    if (id === './BankCheck') return { BankCheck: () => null };
    if (id === 'react') return react;
    if (id === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
    if (id.includes('authFetch')) return { authFetch: async (_, init) => {
      if(!init) return {ok:true,json:async()=>({ok:true,trades:[1,2].map(i=>({trade_id:'261102-00'+i,customer_name:'고객',amount:2200}))})};
      const body = JSON.parse(init.body); requests.push(body); return { ok: true, json: async () => ({ ok: true, row: { ...row, version: row.version + 1, item: { ...row.item, buyer: body.buyer } } }) }; } };
    if (id.includes('invoice-model')) return { invoiceRequestSummary() {} };
    if (id.includes('domain/status')) return { shortDate: () => '', timeLabel: () => '' };
    throw Error(id);
  } });
  return { requests, rentalLabel: mod.exports.rentalLabel, render() { cursor = 0; return mod.exports.Card({ row, buyers: [], disabled: false, onUpdate: value => { row = value; }, onBusy() {} }); } };
}
function all(node, predicate) {
  if (!node || typeof node !== 'object') return [];
  const children = Array.isArray(node.props?.children) ? node.props.children : [node.props?.children];
  return [...(predicate(node) ? [node] : []), ...children.flatMap(child => Array.isArray(child) ? child.flatMap(x => all(x, predicate)) : all(child, predicate))];
}
const text = node => typeof node === 'number' ? String(node) : typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node && typeof node === 'object' ? text(node.props?.children) : '';
const button = (tree, label) => all(tree, n => n.type === 'button' && text(n) === label)[0];
test('editing buyer fields disables issuance and cannot submit the previous recipient', async () => {
  const h = harness(); button(h.render(), '정보 수정').props.onClick();
  let tree = h.render(); const label = all(tree, n => n.type === 'label' && text(n).startsWith('수신 이메일'))[0];
  all(label, n => n.type === 'input')[0].props.onChange({ target: { value: 'new@example.com' } });
  tree = h.render(); const issue = button(tree, '수정한 정보를 먼저 적용해주세요'); assert.equal(issue.props.disabled, true);
  issue.props.onClick(); await new Promise(resolve => setImmediate(resolve)); assert.equal(h.requests.length, 0);
  button(tree, '이 정보로 발행 준비').props.onClick(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.requests[0].action, 'prepare'); assert.equal(h.requests[0].buyer.email, 'new@example.com');
});

test('date-only and clock-only legacy payloads do not invent a rental clock', () => {
  const h=harness();
  for(const value of ['', '2026-10-20', '11:30']) assert.equal(h.rentalLabel(value), '일정 확인 필요');
});
const turn=()=>new Promise(resolve=>setImmediate(resolve));
test('selecting two trades does not save the first one on touch',async()=>{
  const h=harness({item:null,tradeIds:[],canIssue:false,status:'needs_info'});
  button(h.render(),'거래 연결').props.onClick();await turn();
  for(let i=0;i<2;i++) all(h.render(),n=>n.type==='input'&&n.props.type==='checkbox')[i].props.onChange({target:{checked:true}});
  assert.equal(h.requests.length,0);
  button(h.render(),'2건 연결 저장').props.onClick();await turn();
  assert.deepEqual(h.requests[0].tradeIds,['261102-001','261102-002']);
  assert.equal(h.requests[0].action,'link');
});
test('completed multi-trade card uses a separate confirm step and has no issue action',async()=>{
  const trades=Array.from({length:7},(_,i)=>({tradeId:'261102-00'+(i+1),issued:true,amount:2200}));
  const group={item:null,trades,tradeIds:trades.map(t=>t.tradeId),canIssue:false,status:'needs_info',allIssued:true,taskVersion:3,taskId:'task'};
  const h=harness(group);
  assert.match(text(h.render()),/거래 7건 · 15,400원/);
  assert.equal(button(h.render(),'세금계산서 발행'),undefined);
  button(h.render(),'완료 처리').props.onClick();
  assert.equal(h.requests.length,0);
  button(h.render(),'모두 확인하고 완료').props.onClick();await turn();
  assert.equal(h.requests[0].action,'complete');
  assert.equal(h.requests[0].amounts.length,7);
  assert.equal(h.requests[0].taskVersion,3);
  for(const patch of [{allIssued:false},{workState:'resolved'}])
    assert.equal(button(harness({...group,...patch}).render(),'완료 처리'),undefined);
  assert.ok(button(harness({...group,followOnly:true}).render(),'완료 처리'));
});
