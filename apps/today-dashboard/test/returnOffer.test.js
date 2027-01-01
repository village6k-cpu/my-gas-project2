const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const source = fs.readFileSync(__dirname + "/../app/api/my/return-offer/route.ts", "utf8");
const code = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function setup({valid=true,success=true,status="반납완료",limited=false,fail=false,offerState="available",notice}={}) {
  const calls=[], module={exports:{}}, offer={rate:10,cap:20000,min:0,until:"2027-01-31",state:offerState};
  const db={rpc:async(name,args)=>{
    calls.push([name,args]);
    if(name==='request_return_offer') return {data:args.p_mobile==='01099118877',error:fail};
    return {data:{...offer, notice, phone:"private",name:"private",proof:"private",staff:"private",trade:"private",source:"private"},error:fail};
  }};
  const mocks={"next/server":{NextResponse:Response},
    "@/lib/server/gasPublic":{rateLimited:()=>limited,clientIp:()=>"a"},
    "@/lib/server/myPageData":{MY_PAGE_NO_STORE_HEADERS:{"Cache-Control":"no-store"},
      isValidMyPageToken:()=>valid,getMyPageResponse:async()=>({body:{success,trade:{status,tradeId:"991201-001"}}})},
    "@/lib/server/referralLedger":{confirmed:s=>["예약","반출","반납완료"].includes(s)},
    "@/lib/server/inventoryAuditDb":{getInventoryAuditServiceClient:()=>db}};
  vm.runInNewContext(code,{module,exports:module.exports,require:n=>mocks[n]});
  return {calls,offer,post:(body={})=>module.exports.POST({json:async()=>({...body,token:"test",tradeId:"991201-999",phone:"spoof"})})};
}
test("customer offer reads only the authenticated trade and never returns identity proof or contacts",async()=>{
  const h=setup(), response=await h.post();
  assert.equal(response.status,200);
  assert.match(response.headers.get("cache-control"),/no-store/);
  assert.deepEqual(await response.json(),{offer:h.offer});
  assert.equal(h.calls[0][1].p_trade,"991201-001");
});
test("expired links, cancelled trades, and excessive requests never query offers",async()=>{
  for (const options of [{valid:false},{success:false},{status:"취소"},{limited:true}]) {
    const h=setup(options);assert.ok((await h.post()).status>=400);assert.equal(h.calls.length,0);
  }
  assert.equal((await setup({fail:true}).post()).status,503);
});
test("a premature or used benefit never exposes notice controls, even with a stale optional flag",async()=>{
  for(const state of ["preview","applying","applied"]) {
    const h=setup({offerState:state,notice:"optional"});
    const {offer}=await (await h.post()).json();
    assert.equal(offer.state,state);
    assert.equal(offer.notice,undefined);
  }
  const h=setup({notice:"optional"});
  assert.equal((await (await h.post()).json()).offer.notice,"optional");
});

test("only an explicit application with a complete mobile can request a single notice",async()=>{
  const h=setup();
  assert.equal((await h.post({request:true,mobile:'8877'})).status,400);
  assert.equal(h.calls.length,0);
  assert.equal((await h.post({request:true,mobile:'010-9911-8877'})).status,200);
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls[0])),["request_return_offer",{p_trade:"991201-001",p_mobile:"01099118877"}]);
  assert.equal((await h.post({request:true,mobile:'010-9911-8878'})).status,409);
  assert.equal((await setup({success:false}).post({request:true,mobile:'01099118877'})).status,403);
});
