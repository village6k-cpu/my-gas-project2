import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { inviteCode, contract, credit } from "../lib/server/referralLedger.ts";

// Only fixtures are reachable from this route test. Never submit a real discount.
const mock = "data:text/javascript,"+encodeURIComponent('export const getAuthedUser=async req=>req.staff, getVillageGasInternalKey=()=>"fixture", rateLimited=()=>false, contracts=()=>globalThis.fixture.list, readLedger=()=>globalThis.fixture.ledger, gasPost=args=>globalThis.fixture.save(args);');
const hooks = registerHooks({
  resolve(specifier,context,next) {
    if (specifier==="next/server") return next("next/server.js",context);
    if (specifier==="@/lib/server/referralLedger") return {shortCircuit:true,url:new URL("../lib/server/referralLedger.ts",import.meta.url).href};
    if (specifier.startsWith("@/lib/server/")) return {shortCircuit:true,url:mock};
    return next(specifier,context);
  },
});
const {POST} = await import("../app/api/referrals/route.ts");
hooks.deregister();
test("staff preview must be confirmed, bound to target and read back after application",async()=>{
  const referrer = "01000000009", friend = "01000000008";
  const source = (id,phone) => contract([id,"가나다",phone,"","2026-12-28","10:00","","","","예약"]);
  const list = [source("261228-001",referrer),source("261228-002",friend)];
  const ledger = [];
  let saved = 0;
  globalThis.fixture = {list,ledger,save(args){
    assert.equal(args.action,"applyVerifiedReferralDiscount");
    assert.equal(args.verified,true);
    assert.equal(args.referredPhone,friend);
    assert.equal(args.referrerPhone,referrer);
    saved++;
    ledger[0]=credit([friend,referrer,args.firstBookingId,args.referrerBookingId]);
    return {success:true,rate:5,contractRegenPending:[args.firstBookingId]};
  }};
  const input = {mode:"new",code:inviteCode("fixture",referrer),id:list[1].id,action:"preview"};
  const send = (body,uid="staff")=>POST({staff:uid ? {id:uid,email_confirmed_at:"verified"}:null,json:async()=>body});
  assert.equal((await send(input,null)).status,401);
  const preview = await (await send(input)).json();
  assert.ok(preview.check);
  assert.ok(!JSON.stringify(preview).includes(friend));
  const apply = {...input, ...preview, confirmed:true, action:"apply"};
  assert.equal((await send({...apply,confirmed:false})).status,409);
  assert.equal((await send(apply,"other")).status,409);
  assert.equal((await send({...apply,expires:1})).status,409);
  assert.equal(saved,0);
  assert.equal((await (await send(apply)).json()).success,true);
  assert.equal((await send(apply)).status,409);
  const use = {mode:"use",code:"",id:list[0].id,action:"preview"};
  const second = await (await send(use)).json();
  assert.equal(second.remaining,1);
  const redeem = {...use,...second,confirmed:true,action:"apply"};
  assert.equal((await (await send(redeem)).json()).success,true);
  assert.equal((await send(redeem)).status,409);
  assert.equal(saved,2);
  delete globalThis.fixture;
});
