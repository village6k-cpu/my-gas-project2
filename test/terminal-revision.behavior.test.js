const test = require('node:test');
const assert = require('node:assert/strict');
const worker = import('../tools/terminal-revision/worker.mjs');
const at = Date.now();
const iso = new Date(at).toISOString();
const id = '270101-001';
const base = {trade_id:id, contract_status:'예약', billed_amount:11000, deposit_status:'미입금',
  observed_at:iso, customer_name:'test', payer_name:'test'};
const make = (patch={}) => ({success:true, accounts:[base], observedAt:iso, ...patch});

test('each tap checks both document versions, retains no names and rejects either change',async()=>{
  const {indexSnapshot,verifyTap}=await worker;
  const index=indexSnapshot(make(),'4/5',at);
  assert.deepEqual(index.rows.get(id),{amount:11000,contract_status:'예약'});
  let n=0;
  for(const doc of ['4/5','4/6','5/5','4/5']) {
    const r=await verifyTap(index,id,async()=>{n++;return doc});
    assert.equal(r.checked,doc==='4/5');
  }
  assert.equal(n,4);
  await assert.rejects(verifyTap(index,id,async()=>{throw Error('offline')}));
  assert.equal((await verifyTap(index,id,async()=>'4/5',()=>at+610000)).checked,false);
});

test('a missing, duplicate, paid, cancelled or invalid sheet row can never enable the fast path',async()=>{
  const {indexSnapshot,verifyTap}=await worker;
  for(const patch of [{accounts:[]},{accounts:[base,base]},{duplicateTradeIds:[id]},
    ...[{billed_amount:0},{billed_amount:null},{contract_status:'취소'},{contract_status:'계약누락'},
      {deposit_status:'입금완료'},{deposit_status:'부분입금'},{observed_at:'different'}].map(p=>({accounts:[{...base,...p}]}))]){
    const index=indexSnapshot(make(patch),'1/2',at);
    assert.deepEqual(await verifyTap(index,id,async()=>'1/2'),{checked:false});
  }
  assert.throws(()=>indexSnapshot(make({success:false}),'1/2',at));
  assert.throws(()=>indexSnapshot(make(),'1/2',at+180000));
});
