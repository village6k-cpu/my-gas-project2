import test from 'node:test';
import assert from 'node:assert/strict';
import {jobsFor,applyProvider,recordProofs} from './provider.mjs';
import {noticePlan} from './notices.mjs';
import {changeHint,capture} from './capture.mjs';

const at='2026-12-29T12:00:00.000Z';
const id='261222-123', room='chat:123';
const work={id:'a',state:'open',payload:{business_key:id},version:1};
const item={workspaceKey:'a',tradeId:id,registered:true};
const signal={key:'s',source:'customer',room,ref:id,explicit:true};
const row={key:'a',ids:[id],room,title:'대여료',signals:['s'],amount:22000,first:at,latest:at};
const report={pending:[row],verified:[]};
const proofs=[{key:'invoice',state:300}];
const result=applyProvider(report,{a:{proofs,resolve:true,auto:true}});
test('미리보기, 추정 거래, 중복 업무, 수정 요청은 자동으로 처리하지 않는다',()=>{
  const make=(w=work,s=signal,r=report,changes={})=>jobsFor([w],r,[s],[item],at,changes)[0];
  assert.equal(make().candidate,true);
  assert.equal(make().explicit,true);
  assert.equal(make({...work,payload:{business_key:id,owner_request_summary:'33,000원 발행'}}).candidate,false);
  assert.equal(make(work,{...signal,source:'preview'}).candidate,false);
  assert.equal(make(work,{...signal,ref:''}).candidate,false);
  assert.equal(make({...work,state:'resolved'}).candidate,false);
  assert.equal(make(work,signal,{...report,pending:[row,row]}).candidate,false);
  assert.equal(make(work,signal,report,{[room]:at}).special,true);
  assert.equal(make({...work,title:'사업자 정정'}).special,true);
  assert.equal(changeHint('계산서 발행 하지마세요'),true);
  assert.equal(changeHint('메일 주소 변경합니다'),true);
  assert.equal(changeHint('발행 부탁드려요'),false);
});
test('새 고객 직접 요청과 단순 문의를 구분한다',()=>{
  const text=s=>capture({room_key:room,created_at:at,local_context:{job:{previewText:s},turn_internal:{
    snapshot:{navigation:{conversation_evidence:{capture_integrity:{ok:true},messages:[{role:'customer',text:s}]}}}}}})[0];
  assert.equal(text('계산서 발행 부탁드립니다').explicit,true);
  assert.equal(text('계산서 가능할까요?').explicit,false);
});
test('자동발행과 신규 충돌은 한 번만 알리고 은행대기는 조용히 감시한다',()=>{
  const n=noticePlan({},result,[signal],at);
  assert.match(n.text,/자동 발행 완료/);
  assert.deepEqual(n.next.reported,['invoice']);
  assert.equal(noticePlan(n.next,result,[signal],at).text,undefined);
  const waiting=applyProvider(report,{a:{reason:'대기',waiting:true}});
  assert.equal(noticePlan({},waiting,[signal],at).text,undefined);
  const dropped=applyProvider(result,{a:{reason:'팝빌 증빙 변경 확인'}});
  const conflict=noticePlan(n.next,dropped,[signal],at);
  assert.match(conflict.text,/증빙 판단 필요/);
  assert.equal(noticePlan(conflict.next,dropped,[signal],at).text,undefined);
  assert.equal(dropped.pending.length,1);
  assert.equal(dropped.verified.length,0);
});
test('같은 증빙 재실행은 쓰지 않고 국세청 성공으로 변경되면 반영한다',async()=>{
  const old={...work,resolution_evidence:{popbill:{proofs}}};
  const db={write:async(w,c)=>({...w,...c})};
  assert.deepEqual(await recordProofs(db,[old],result,at),[]);
  const sent=applyProvider(report,{a:{proofs:[{key:'invoice',state:304}]}});
  assert.deepEqual(await recordProofs(db,[old],sent,at),['a']);
  await assert.rejects(recordProofs({write:async()=>({})},[work],result,at),/readback/);
});
test('발행 사후 보고에 입금 대기 건을 대표 확인으로 집계하지 않는다',()=>{
  const waiting={...row,key:'b',waiting:true};
  const n=noticePlan({},{...result,pending:[waiting]},[signal],at);
  assert.match(n.text,/자동 발행 완료/);
  assert.deepEqual(n.next.reported,['invoice']);
  const mixed=noticePlan({},{...result,pending:[waiting,{...row,key:'c'}]},[signal],at);
  assert.match(mixed.text,/자동 발행 완료/);assert.doesNotMatch(mixed.text,/입금 대기/);
});

test('종료된 오래된 업무와 누락된 이전 업무도 증빙 없이는 점검에서 사라지지 않는다',async()=>{
  const {monitorRows}=await import('./run.mjs');
  const old={...work,first_opened_at:'2025-02-01T02:00:00Z',state:'dismissed'};
  assert.deepEqual(monitorRows([old],[],[]),[old]);
  const missing=monitorRows([],[],[{...row,key:'deleted'}]);
  assert.equal(missing[0].state,'dismissed');
  assert.equal(missing[0].id,'deleted');
  assert.deepEqual(monitorRows([old],[{trade_id:id,amount:22000}],[]),[old]);
  const flags=monitorRows([],[{trade_id:id,customer_name:'고객',amount:22000,checkout_at:at}],[]);
  assert.equal(flags[0].payload.business_key,id);
  assert.equal(flags[0].state,'dismissed');
});
test('고객 양식, 예약 중 계산서 표기와 공급일 여러 건을 점검하되 임의 발급하지 않는다',()=>{
  const req=text=>capture({room_key:room,created_at:at,local_context:{job:{previewText:text},turn_internal:{
    snapshot:{navigation:{conversation_evidence:{capture_integrity:{ok:true},messages:[{role:'customer',text}]}}}}}});
  assert.equal(req('[세금계산서] 고객 / 12월 7일 / 입금자')[0].explicit,false);
  assert.equal(req('신청인 (세금계산서) 12/7 대여')[0].explicit,false);
  assert.equal(req('세금계산서 발행 12/2 픽업 12/4 픽업')[0].special,true);
  assert.equal(req('세금계산서 발행 안 해주셔도 됩니다').length,0);
});
test('종료 후 미확인과 장기 전송 대기는 대표에게 한 번 알린다',()=>{
  const a={...row,closed:true,overdue:true,reason:'거래 연결 필요'};
  const b=noticePlan({lastSuccess:at,conflicts:[]},{providerChecked:true,pending:[a],verified:[]},[],at);
  assert.match(b.text,/종료 후 미확인/);
  assert.equal(noticePlan(b.next,{providerChecked:true,pending:[a],verified:[]},[],at).text,undefined);
  const c=noticePlan({}, {providerChecked:true,pending:[],verified:[{...row,proofs:[{key:'k',state:300,issuedAt:'20261222094500'}]}]},[],at);
  assert.match(c.text,/국세청 전송/);
});
test('삭제된 업무와 바뀐 원장은 이전 대조 결과로 숨기지 않는다',async()=>{
  const {bindReceipts}=await import('./run.mjs');
  const {digest}=await import('./capture.mjs');
  const r={...row,closed:true,overdue:true,waiting:false,reason:'거래 연결 필요'};
  const note={identity:digest([room,at,row.title,row.signals,row.ids]),evidence:digest([22000,r.reason,false]),note:'대조 중'};
  const review=update=>bindReceipts({pending:[{...r,...update}],verified:[],excluded:[]},[work],{a:note},{});
  assert.equal(review({}).pending[0].reviewed,true);
  for(const update of [{amount:25000},{reason:'팝빌 증빙 변경 확인'},{signals:['s','new']},{waiting:true}]){
    assert.equal(review(update).pending[0].reviewed,undefined);
  }
  const missing=bindReceipts({pending:[],verified:[r],excluded:[]},[{...work,missingSource:true}],{}, {});
  assert.equal(missing.verified.length,0);
  assert.equal(missing.pending[0].verified,false);
  assert.match(missing.pending[0].reason,/조회 누락/);
});
test('잘못 연결된 기존 업무는 실제 거래 전체가 같은 홈택스 합산 승인으로 확인돼야 분리한다',async()=>{
  const {bindReceipts}=await import('./run.mjs');
  const {digest}=await import('./capture.mjs');
  const r={...row,reason:'거래 확인',waiting:false};
  const covered=['260101-001','260101-002'];
  const check={identity:digest([room,at,row.title,row.signals,row.ids]),covered,
    evidence:digest([row.amount,r.reason,false]),note:'기존 연결 오류'};
  const doc={source:'hometax',state:'verified',key:'hometax:group',invoiceTotal:33000,
    tradeAmounts:{[covered[0]]:11000,[covered[1]]:22000}};
  const rows=covered.map(t=>({key:'ledger:'+t,external:true,amount:doc.tradeAmounts[t],
    proofs:[{...doc,amount:doc.tradeAmounts[t]}]}));
  const run=(verified,input=r)=>bindReceipts({pending:[input],verified,excluded:[]},[work],{a:check},{});
  assert.equal(run(rows).excluded.length,1);
  assert.equal(run(rows,{...r,signals:['s','new']}).pending.length,1);
  for(const partial of [rows.slice(0,1),[rows[0],{...rows[1],amount:33000}],
    [rows[0],{...rows[1],proofs:[{...rows[1].proofs[0],key:'other'}]}]])
    assert.equal(run(partial).pending.length,1);
});
test('홈택스 거래와 동일한 방의 확인한 안내만 분리하고 재요청은 유지한다', async()=>{
  const {bindReceipts}=await import('./run.mjs');
  const {digest}=await import('./capture.mjs');
  const g={...row,gap:true,reason:'대화 원문 확인'};
  const note={identity:digest([room,at,row.title,row.signals,row.ids]),followup:'b'};
  const apply=(target,signals=row.signals)=>bindReceipts({pending:[{...g,signals}],verified:[{...row,key:'b',...target}],excluded:[]},[],{a:note},{});
  assert.equal(apply({external:true}).excluded.length,1);
  for(const target of [{external:false},{external:true,room:'other'}])assert.equal(apply(target).pending.length,1);
  assert.equal(apply({external:true},['s','new']).pending.length,1);
});
