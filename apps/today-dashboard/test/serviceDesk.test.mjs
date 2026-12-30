import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const staff={id:'ba71d832-6464-4000-8000-b51cbdb7077e'};
function route(name,{user=staff,manager=false,onDuty=true,available=true,reply={data:2,error:null}}={}) {
  const record=[];
  const modules={
    'next/server':{NextResponse:{json:(body,{status})=>({body,status})}},
    '@/lib/server/inventoryAuditAuth':{isInventoryOwner:()=>false},
    '@/lib/server/authCache':{getAuthedUser:async()=>user},
    '@/lib/server/serviceAccess':{serviceAccess:async()=>({onDuty,manager}),invoiceAvailable:async()=>available},
    '@/lib/server/inventoryAuditDb':{getInventoryAuditServiceClient:()=>({rpc:async(...args)=>{record.push(args);return reply;}})},
    '@/lib/server/invoiceRequests':{
      InvoiceRequestError:class extends Error {constructor(m,status){super(m);this.status=status;}},
      processInvoiceRequest:async(...args)=>{record.push(args);return {ok:true};}
    },
    '@/lib/server/paymentLedger':{paymentLedgerEnabled:()=>true,
      paymentDb:()=>({rpc:async(name,args)=>{record.push([name,args]);return {data:{ok:true,trade:args.p_trade,rows:[]},error:null};}}),
      paymentBalances:async()=>[{balance:0}],projectPaymentBalances:async()=>[],refreshPaymentAccounts:async()=>{},
      allocatePayment:async(...args)=>{record.push(args);return {ok:true};}},
  };
  const file=new URL('../app/api/'+name+'/route.ts',import.meta.url);
  const compiled=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  const exports={};
  Function('exports','require',compiled.outputText)(exports,key=>{assert.ok(modules[key]);return modules[key];});
  return {record,post:body=>exports.POST({json:async()=>body}),get:()=>exports.GET({nextUrl:new URL('https://example.invalid')})};
}
const item={id:staff.id,v:1,note:'고객에게 안내 결과 전달',action:'done'};
test('원장 전체 조회와 기존 수납 재배정은 대표 전용',async()=>{
  const desk=route('payments');
  assert.equal((await desk.get()).status,403);
  assert.equal((await desk.post({action:'allocate'})).status,403);
  assert.equal(desk.record.length,0);
  const boss=route('payments',{manager:true});
  assert.equal((await boss.post({action:'allocate'})).status,200);
  assert.equal(boss.record[0][1],staff.id);
});
test('대조 대기와 비근무 직원은 발행 보류, 근무자는 작업대 사용',async()=>{
  const bill={action:'issue',id:staff.id,expectedVersion:3};
  for(const [opts,status] of [[{available:false},409],[{onDuty:false},403],[{},200]]){
    const r=route('follow-ups/invoices',opts);
    assert.equal((await r.post(bill)).status,status);
    assert.equal(r.record.length,status===200?1:0);
  }
});
test('후속업무는 로그인 필수, 세션 본인과 버전 사용, 충돌 후 자동 재처리 금지',async()=>{
  const blocked=route('follow-ups/desk',{user:null});
  assert.equal((await blocked.post(item)).status,401);
  const r=route('follow-ups/desk',{reply:{error:{code:'40001',message:'changed'}}});
  assert.equal((await r.post({...item,p_actor:'owner'})).status,409);
  assert.equal(r.record[0][1].p_actor,staff.id);
  assert.equal(r.record[0][1].p_version,1);
  assert.equal(r.record.length,1);
  assert.equal((await r.post({...item,action:'wait',next:'2001-01-01'})).status,400);
});
test('계산서 직접 등록은 카톡방·거래번호와 요청 근거 필수',async()=>{
  const r=route('follow-ups/desk');
  assert.equal((await r.post({...item,action:'invoice'})).status,400);
  assert.equal((await r.post({...item,action:'invoice',room:'chat:123456',trade:'261210-001'})).status,200);
  assert.equal(r.record[0][0],'service_invoice_request');
});


test('팝빌 발행 증빙이나 현금영수증 요청이 있으면 발행 가능한 행에서도 재발행 차단',async()=>{
  const {invoiceRequestRow}=await import('../lib/followups/invoice-model.mjs');
  const snap={status:'ready',canIssue:true,customerName:'고객'};
  for(const w of [{resolution_evidence:{popbill:{proofs:[{key:'original'}]}}},{title:'현금영수증 발급 요청'}]){
    const row=invoiceRequestRow({state:'open',...w},snap);
    assert.equal(row.canIssue,false);
    assert.equal(row.status,'needs_info');
    assert.ok(row.blockers.length);
  }
});
test('직원 대조는 근무 시간, 본인 계정, 거래번호, 금액과 근거를 요구하고 범용 배정은 허용하지 않음',async()=>{
  const input={action:'confirm',trade:'270105-001',sender:'',receipt:staff.id,revision:2,amount:30000,note:'카톡에서 이체 시간과 거래번호 확인'};
  for(const [options,status] of [[{user:null},401],[{onDuty:false},403]]){
    const r=route('follow-ups/bank',options);assert.equal((await r.post(input)).status,status);
    assert.equal(r.record.length,0);
  }
  const r=route('follow-ups/bank');
  for(const bad of [{amount:-1},{action:'allocate'},{revision:null},{note:'확인'},{trade:''}]){
    assert.equal((await r.post({...input,...bad})).status,400);
  }
  assert.equal(r.record.length,0);
  assert.equal((await r.post({...input,p_actor:'owner',allowOverpay:true,allocations:[]})).status,200);
  assert.equal(r.record[0][1].p_receipt,null);assert.equal(r.record[1][1].p_actor,staff.id);
  assert.equal(r.record[1][1].p_amount,30000);assert.equal(r.record[1][1].p_allow_overpay,undefined);
});

test('입금 문자만 조회할 때 근무 권한과 예약번호를 검증하고 수납 변경은 무시한다',async()=>{
  const input={action:'sms',trade:'270105-001',sender:' 입금고객 ',p_actor:'owner',receipt:staff.id,amount:100};
  for(const [options,status] of [[{user:null},401],[{onDuty:false},403]]){
    const r=route('follow-ups/bank',options);
    assert.equal((await r.post(input)).status,status);
    assert.equal(r.record.length,0);
  }
  const r=route('follow-ups/bank');
  assert.equal((await r.post({...input,trade:''})).status,400);
  assert.equal((await r.post(input)).status,200);
  assert.deepEqual(r.record,[['service_bank_sms',{p_trade:input.trade,p_actor:staff.id,p_sender:'입금고객'}]]);
});

test('직원 수납 탭은 근무 중에만 예약별 조회를 안내하고 전액 원장 데이터는 주지 않는다',async()=>{
  for (const onDuty of [true,false]) {
    const {body,status}=await route('payments',{onDuty}).get();
    assert.equal(status,403); assert.equal(body.staff,true); assert.equal(body.onDuty,onDuty);
    assert.equal(body.receipts,undefined);assert.equal(body.trades,undefined);
  }
});
