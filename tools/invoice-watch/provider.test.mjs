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
test('발행한 건과 은행 대기는 조용히 감시하고 새 증빙 충돌만 한 번 보고한다',()=>{
  const n=noticePlan({},result,[signal],at);
  assert.equal(n.text,undefined);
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
  assert.equal(n.text,undefined);
  assert.deepEqual(n.next.reported,['invoice']);
  const mixed=noticePlan({},{...result,pending:[waiting,{...row,key:'c'}]},[signal],at);
  assert.equal(mixed.text,undefined);
});
