const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const file = require.resolve('../apps/today-dashboard/lib/server/paymentLedgerHandoff.ts');
const ts = createRequire(file)('typescript');
const code = ts.transpileModule(fs.readFileSync(file,'utf8'), {compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
}}).outputText;
const id = '261225-001';

function fixture(overrides={}) {
  let row, release;
  const ready = new Promise(resolve => release=resolve);
  const counts = {refresh:0, gas:0, direct:0};
  let ticket;
  const db = {
    rpc(name,params){
      assert.equal(name,'open_terminal_revision');
      ticket=params.p_id;
      return {abortSignal:async()=>({data:overrides.stage||'offline'})};
    },
    from(table) {
    if(table==='terminal_revision_health' || table==='terminal_revision_checks')return {
      select(){return this;},eq(){return this;},gte(){return this;},abortSignal(){return this;},
      maybeSingle:async()=>({data:table==='terminal_revision_health'?null:
        {id:ticket,trade_id:id,amount:500,contract_status:'예약',checked:true,...overrides.patch}})
    };
    assert.equal(table,'terminal_lookup_handoff');
    let filters=[],action='select',patch,single=false;
    const chain = {
      select(){return chain;}, order(){return chain;},limit(){return chain;},abortSignal(){return chain;},
      is(k,v){filters.push(r=>r[k]===v);return chain;},
      eq(k,v){return this.is(k,v);},
      lt(k,v){filters.push(r=>r[k]<v);return chain;},
      gte(k,v){filters.push(r=>r[k]>=v);return chain;},
      contains(k,ids){filters.push(r=>ids.every(x=>r[k].includes(x)));return chain;},
      update(p){action='update';patch=p;return chain;},
      insert(p){action='insert';patch=p;return chain;},
      delete(){action='delete';return chain;},
      single(){single=true;return chain;},maybeSingle(){return this.single();},
      then(resolve){
        if(action==='insert') row={ticket:randomUUID(),created_at:new Date().toISOString(),
          request_id:null,trade_id:null,...patch};
        const hit=row&&filters.every(f=>f(row));
        if(hit && action==='update')Object.assign(row,patch);
        const data=hit?structuredClone(row):null;
        if(hit && action==='delete')row=undefined;
        resolve({data:single?data:data?[data]:[],error:null});
      }
    };
    return chain;
  }};
  const mod={exports:{}};
  const accelerated=(callback,ms)=>setTimeout(callback,ms/25);
  vm.runInNewContext(code,{module:mod,exports:mod.exports,Date,AbortSignal,clearTimeout,setTimeout:accelerated,
    require(name){
      if(name==='node:crypto')return require(name);
      if(name==='./paymentLedger')return {paymentDb:()=>db,getPayablePaymentBalances:async(ids,preview,fresh)=>{
        assert.equal(preview,undefined);
        if (!fresh) counts.direct++;
        return fresh && !fresh.eligible?[]:[{trade_id:ids[0]}];
      },refreshPaymentAccounts:async(ids,accounts)=>{
        counts.refresh++;
        return accounts.filter(a=>a.deposit_status==='미입금').map(a=>a.trade_id);
      }};
      if(name==='./gasPublic')return {gasPost:async({terminalTicket,tids})=>{
        assert.equal(tids.length,0); counts.gas++;release();
        if(overrides.stall) await new Promise(resolve=>accelerated(resolve,6000));
        if(overrides.ordinary) await new Promise(resolve=>accelerated(resolve,2500));
        const query=await mod.exports.awaitTerminalLookup(db,terminalTicket);
        if(!query.requestId)return {success:true,expired:true};
        const observedAt=new Date().toISOString();
        return {...query,observedAt,accounts:[{trade_id:query.tradeId,observed_at:observedAt,
          billed_amount:500,contract_status:'예약',deposit_status:'미입금',...overrides.account}],...overrides.result};
      }};
      throw Error(name);
    }});
  return {api:mod.exports,ready,counts,row:()=>row,expire:()=>{row.created_at='2000-01-01T00:00:00Z';}};
}
test('phone connection waits for one actual tap, ignores another reservation, and cannot be replayed',async()=>{
  const h=fixture();
  const job=h.api.prepareTerminalLookup([id]);
  await h.ready;
  await h.api.prepareTerminalLookup([id]);
  assert.equal(h.counts.gas,1);
  assert.equal(h.counts.refresh,0);
  assert.equal(await h.api.claimTerminalLookup('261225-002'),undefined);
  const values=await Promise.all([h.api.claimTerminalLookup(id), h.api.claimTerminalLookup(id)]);
  await job;
  assert.equal(values.filter(v=>v?.eligible===true).length,1);
  assert.equal(values.filter(v=>v?.eligible===false).length,1);
  assert.equal(h.counts.refresh,1);
  assert.equal(await h.api.claimTerminalLookup(id),undefined);
  assert.equal(h.row(),undefined);
});
test('a mismatched request or trade never refreshes the account and falls back to a live read',async()=>{
  for(const overrides of [{result:{requestId:randomUUID()}},{result:{tradeId:'261225-002'}},{account:{trade_id:'261225-002'}}]){
    const h=fixture(overrides);
    const job=h.api.prepareTerminalLookup([id]);await h.ready;
    assert.equal(await h.api.claimTerminalLookup(id),undefined);
    await job;assert.equal(h.counts.refresh,0);assert.equal(h.row(),undefined);
  }
});
test('expiry is discarded, and a paid, cancelled or missing ledger row cannot become payable',async()=>{
  const stale=fixture();
  const unused=stale.api.prepareTerminalLookup([id]);await stale.ready;stale.expire();
  assert.equal(await stale.api.claimTerminalLookup(id),undefined);await unused;
  assert.equal(stale.counts.refresh,0);assert.equal(stale.row(),undefined);
  for(const overrides of [{account:{deposit_status:'입금완료'}},{account:{contract_status:'취소'}},{result:{accounts:[]}}]){
    const h=fixture(overrides),job=h.api.prepareTerminalLookup([id]);await h.ready;
    assert.equal((await h.api.claimTerminalLookup(id)).eligible,false);
    await job;assert.equal(h.row(),undefined);
  }
});
test('a missing or late worker uses a fresh direct read, a prepared worker uses the checked result',async()=>{
  const direct=fixture();assert.equal((await direct.api.checkTerminalReservation(id)).source,'direct');
  for(const stall of [false,true]){
    const h=fixture({stall}),job=h.api.prepareTerminalLookup([id]);await h.ready;
    const result=await h.api.checkTerminalReservation(id);
    assert.equal(result.source,stall?'direct':'prepared');
    assert.equal(result.balances[0].trade_id,id);
    await job;
  }
});

test('typical prepared sheet response does not also launch a direct ledger request',async()=>{
  const h=fixture({ordinary:true}), job=h.api.prepareTerminalLookup([id]);
  await h.ready;
  const result=await h.api.checkTerminalReservation(id);
  await job;
  assert.equal(result.source,'prepared');
  assert.equal(h.counts.direct,0);
});

test('only this tap’s ticket can be used. misses fall back, simultaneous attempts never get a second approval',async()=>{
  for(const [stage,patch,expected] of [['waiting',{},'revision'],['waiting',{id:'old'},'direct'],
    ['waiting',{trade_id:'261225-002'},'direct'],['waiting',{checked:false},'direct'],
    ['waiting',{amount:null},'direct'],['waiting',{contract_status:'취소'},'direct'],
    ['offline',{},'direct'],['busy',{},'busy']]){
    const h=fixture({stage,patch});
    const result=await h.api.checkTerminalReservation(id);
    assert.equal(result.source,expected);
    assert.equal(h.counts.direct,expected==='direct'?1:0);
    if(expected==='busy')assert.equal(result.balances.length,0);
  }
});
