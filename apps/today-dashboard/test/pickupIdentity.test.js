const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');

function load(file, mocks) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022},
  }).outputText;
  const module = {exports:{}};
  vm.runInNewContext(code, {module,exports:module.exports,require: n => mocks[n] ?? require(n)});
  return module.exports;
}

const tradeId = '991231-901';
const revision = 'b'.repeat(64);

test('explicit ID and proof required, only verified session supplies the staff identity', async () => {
  const calls = [];
  let user = null;
  const api = load('app/api/checkout/identity/route.ts', {
    'next/server': { NextResponse: Response },
    '@/lib/server/authCache': { getAuthedUser:async () => user },
    '@/lib/server/inventoryAuditDb': { getInventoryAuditServiceClient: () => ({
      rpc:async (name,args) => { calls.push({name,args}); return {data:{status:'verified'}}; },
    }) },
  });
  const req = body => ({json: async () => body});
  const body = {tradeId, revision, idChecked:true, proof:'card', actor:'fake', number:'must never persist'};
  assert.equal((await api.POST(req({ids:[tradeId]}))).status,401);
  assert.equal((await api.PATCH(req(body))).status,401);
  user = {id:'real'};
  assert.equal((await api.POST(req({ids:Array(81).fill(tradeId)}))).status,400);
  assert.equal((await api.PATCH(req({...body,idChecked:false}))).status,400);
  assert.equal((await api.PATCH(req({...body,proof:''}))).status,400);
  assert.equal(calls.length,0);
  const res = await api.PATCH(req(body));
  assert.equal(res.status,200);
  assert.match(res.headers.get('cache-control'), /no-store/);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[{
    name:'confirm_pickup_identity',
    args:{p_actor:'real',p_trade:tradeId,p_revision:revision,p_id_checked:true,p_proof:'card'},
  }]);
});

test('student proof cannot be skipped for a flagged general-rate pickup, even on a return card', () => {
  const {PickupIdentity} = load('components/PickupIdentity.tsx', {
    'react': {...React, useState: initial => [initial,()=>{}]},
    '@/lib/data/authFetch': {}, '@/lib/supabase/client': {isSupabase:true},
  });
  const show = state => renderToStaticMarkup(React.createElement(PickupIdentity,{
    trade:{tradeId,setupDone:true,discountType:'일반'},identity:{active:true,state},
  }));
  const pending = {status:'pending',missed:true,revision,student:true};
  assert.match(show(pending), /반출 후 누락 · 반납 때 확인/);
  assert.match(show(pending), /신분증·학생증 미확인/);
  assert.equal(show({status:'repeat'}),'');
  assert.match(show({status:'error'}),/다시 조회/);
  let i = 0;
  const open = load('components/PickupIdentity.tsx', {
    'react': {...React, useState: initial => [i++ === 0 ? true : initial,()=>{}]},
    '@/lib/data/authFetch': {}, '@/lib/supabase/client': {isSupabase:true},
  });
  const form = student => {
    i = 0;
    return renderToStaticMarkup(React.createElement(open.PickupIdentity, {
      trade:{tradeId},identity:{active:true,state:{...pending,student}},
    }));
  };
  assert.doesNotMatch(form(true),/비학생/);
  assert.match(form(true),/재학증명서/);
  assert.match(form(false),/비학생/);
  assert.match(form(false),/disabled=""[^>]*>직접 확인한 내용 저장/);
  assert.doesNotMatch(form(false),/checked=""|type="file"|type="text"/);
});
