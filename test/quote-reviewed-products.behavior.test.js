'use strict';
const fs = require('node:fs'), vm = require('node:vm');
const test = require('node:test'), assert = require('node:assert/strict');
const source = fs.readFileSync(require('node:path').join(__dirname,'../tools/ai-browser-worker/worker.mjs'),'utf8');
function setup(search) {
  const c = {text: x=>String(x??''), fetchGasSearch:search, parseNumber:Number, calcRentalDaysForQuote:()=>1,
    fetchVerifiedReferralRate:()=>0, normalizeDatePart:String, normalizeTimePart:String, calculateVillagePayment:amount=>({amount})};
  vm.runInNewContext(source.slice(source.indexOf('function priceQuestion('), source.indexOf('async function fetchVerifiedReferralRate('))
    +source.slice(source.indexOf('async function buildContractCalculation('),source.indexOf('async function fetchConfirmRequestRows(')),c);
  return c;
}
const row = (name,price) => ({data:[name,'','','','','',price]});
test('price resolution accepts confirmed aliases and explicit zero, rejects partial, invalid and conflicting prices',async()=>{
  const c = setup(async (_,sheet,col,q)=>{
    assert.equal(col,'A');
    if(q.toUpperCase().replace(/\s/g,'')==='솔리드컴SE5S') return [row('솔리드컴 SE 5구',50000)];
    if(q==='인디') return [row('인디7',25000)];
    if(q==='충돌') return [row(q,0),row(q,5000)];
    return [row(q, q==='웨건'?0:q==='오류'?'1,2':'')];
  });
  assert.equal((await c.fetchSetMasterPrice({},'솔리드컴 SE 5S')).price,50000);
  assert.equal((await c.fetchSetMasterPrice({},'웨건')).price,0);
  for(const q of ['인디','미정','오류','충돌','플로우텍 에이스m']) assert.equal(await c.fetchSetMasterPrice({},q),null);
  assert.match(c.priceQuestion({name:'플로우텍 에이스m',qty:1}), /셔틀러 플로우텍.*셔틀러 에이스 M/);
});
test('free markers require numeric zero, never override a blank and keep unknown zero pending',async()=>{
  const line = (name,note,price)=>({data:['','T','',name,1,'','','','','',note,price]});
  const c=setup(async (_,sheet,col,q)=>sheet==='계약마스터'?[{data:['T']}]:sheet==='세트마스터'?
    [row(q,q==='웨건'?0:'')]:[line('바디','',10000),line('케이지','[단가확정:무상]',0),line('웨건','',0),
      line('빈칸','[단가확정:무상]',''),line('미정','',0)]);
  const r=await c.buildContractCalculation({},'T');
  assert.equal(r.payment.amount,10000);
  assert.equal(r.includedItems.length,2);
  assert.equal(r.unresolvedItems.map(x=>x.name).join(','),'빈칸,미정');
});
