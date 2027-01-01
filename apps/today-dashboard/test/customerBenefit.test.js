const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const source = fs.readFileSync(__dirname + "/../app/api/customer/benefit/route.ts", "utf8");
const code = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const body = {confirmed:true,n:1,amount:100000,customerName:"가상고객",phone:"01090909223",tradeId:"991201-967"};
function run(response, actor=true) {
  const calls=[], module={exports:{}}, input={trade:body.tradeId,claim:"test",rate:10,cap:20000};
  const db={rpc: async(name,args)=>{calls.push([name,args]);return {data:name==="customer_claim"?input:true};}};
  const mocks={"next/server":{NextResponse:Response},
    "@/lib/server/authCache":{getAuthedUser:async()=>actor?{id:"real"}:null},
    "@/lib/server/gasInternalKey.mjs":{getVillageGasInternalKey:()=>"dummy"},
    "@/lib/server/paymentLedger":{paymentDb:()=>db,refreshPaymentAccounts:async()=>{calls.push(["refresh"]);}}};
  vm.runInNewContext(code,{module,exports:module.exports,require:n=>mocks[n],AbortSignal,
    fetch:async(_,opts)=>{calls.push(["sheet",JSON.parse(opts.body).input]);return Response.json(response);}});
  return {calls,post:b=>module.exports.POST({json:async()=>b})};
}
test("no anonymous, unconfirmed or caller-specified discount", async()=>{
  const d=run({},false);assert.equal((await d.post(body)).status,401);assert.equal(d.calls.length,0);
  const h=run({ok:true,claim:"test",trade:body.tradeId,amount:95000});
  assert.equal((await h.post({...body,confirmed:false})).status,400);assert.equal(h.calls.length,0);
  assert.equal((await h.post({...body,actor:"fake",rate:100})).status,200);
  assert.equal(h.calls[0][1].p_actor,"real");assert.equal(h.calls[1][1].rate,10);
  assert.deepEqual(h.calls.map(c=>c[0]),["customer_claim","sheet","refresh","customer_approve"]);
});
test("a timeout or mismatched receipt holds the benefit, a proven refusal releases it", async()=>{
  for (const response of [{ok:false},{ok:true,amount:95000,trade:body.tradeId,claim:"wrong"}]){
    const h=run(response);assert.equal((await h.post(body)).status,503);assert.equal(h.calls.length,2);
  }
  const h=run({ok:false,unchanged:true});assert.equal((await h.post(body)).status,409);assert.equal(h.calls[2][1].p_amount,null);
});
