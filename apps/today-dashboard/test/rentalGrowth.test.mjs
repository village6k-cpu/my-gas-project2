import { test } from "node:test";
import assert from "node:assert/strict";
import { priorLines, repeatSelection } from "../lib/domain/rentalRepeat.ts";
import { inviteCode, balance, mobile, prepare, contract, credit } from "../lib/server/referralLedger.ts";

const sample = [
  {name:"소니 FX3 바디세트",setName:"소니 FX3 바디세트",qty:2,isSetHeader:false},
  {name:"배터리",setName:"소니 FX3 바디세트",qty:6,isSetHeader:false},
  {name:"소니 캠 AX-700",setName:"소니 캠 AX-700",qty:1,isSetHeader:true},
  {name:"미니 삼각대",setName:"",qty:1,isSetHeader:false},
  {name:"미니 삼각대",setName:"",qty:1,isSetHeader:false},
];
const catalog = [{name:"소니 FX3 바디 세트", id:71},{name:"소니 AX-700 캠코더(4K)",alias:"소니 캠 AX-700",id:21},{name:"미니 삼각대",id:59}];
test("old and current set rows, no components or private fields in selection",()=>{
  assert.equal(priorLines(sample).lines.length,4);
  assert.equal(repeatSelection(sample,catalog),"71x2,21x1,59x2");
  assert.equal(repeatSelection(sample.slice(1),catalog),null);
  assert.equal(repeatSelection(sample,catalog.slice(1)),null);
  assert.equal(repeatSelection(sample,[...catalog,{id:12,name:"미니 삼각대"}]),null);
  assert.equal(repeatSelection([...sample,{name:"보유 장비 별도 요청",qty:1,setName:""}],catalog),null);
});
const key = "fixture-key";
const from = "01000000001", to = "01000000002", other = "01000000003";
const code = inviteCode(key,from);
const row = (n,tel,status="예약")=>contract(["261220-00"+n,"테스트",tel,"","2026-12-2"+n+" 00:00:00","1899-12-30 09:00:00","","","",status,"",""]);
const list = [row(1,from,"반납완료"),row(2,to),row(3,other),row(4,from),row(5,to)];
const id=n=>list[n-1].id;
test("only first rental, personal code matches formatted phones",()=>{
  assert.equal(mobile("+82 10-0000-0001"),from);
  assert.equal(code,inviteCode(key,"010-0000-0001"));
  assert.equal(code.length,20);
  assert.equal(prepare("new",id(2),code,list,[],key).entry.first,id(2));
  assert.throws(()=>prepare("new",id(4),code,list,[],key),/본인/);
  assert.throws(()=>prepare("new",id(5),code,list,[],key),/첫 대여/);
  assert.throws(()=>prepare("new",id(2),"f".repeat(20),list,[],key),/코드/);
  assert.throws(()=>prepare("new",id(2),code,list,[credit([to,from,id(2)])],key),/이력/);
  assert.throws(()=>prepare("new",id(2),code,[list[0],{...list[1],fixed:true}],[],key),/일반/);
});
test("one credit per confirmed first rental, one redemption per trade",()=>{
  const earned = [credit([to,from,id(2)]),credit([other,from,id(3)])];
  assert.equal(balance(from,earned,list).counts.remaining,2);
  const plan = prepare("use",id(4),"",list,earned,key);
  const spent = [plan.entry,earned[1]];
  assert.deepEqual(balance(from,spent,list).counts,{earned:2,used:1,remaining:1,pending:0});
  assert.throws(()=>prepare("use",id(4),"",list,spent,key),/이미/);
  assert.equal(balance(from,earned,[row(2,to,"취소"),list[2]]).counts.remaining,1);
  assert.equal(balance(from,[earned[0],earned[0]],list).counts.remaining,0);
  assert.equal(balance(from,[credit([to,from,"RQ-261220-002"])],list).counts.pending,1);
  assert.equal(balance(from,[credit([to,from,id(2),"RQ-261220-004"])],list).counts.remaining,0);
  assert.equal(balance(from,[credit([to,"",id(2),"","테스트"])],list).counts.earned,0);
});
