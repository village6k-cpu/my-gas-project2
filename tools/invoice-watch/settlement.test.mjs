import test from 'node:test';
import assert from 'node:assert/strict';
import { capture } from './capture.mjs';
import { recordProofs } from './provider.mjs';
import {noticePlan} from './notices.mjs';

const at='2026-12-30T08:00:00Z';
function context(text='네 입금했고 제작사로 발행부탁드립니다!',side='unknown'){
  return {room_key:'chat:12345',created_at:at,local_context:{job:{roomKey:'chat:12345',customerName:'예시',previewText:text},
    turn_internal:{snapshot:{navigation:{conversation_evidence:{capture_integrity:{ok:true},messages:[
      {role:'unknown',text:'두 건 33,000원 세금계산서 제작사로 발행할까요?',layout:{left:72,right:990,viewport_width:1000}},
      {role:side,text,layout:{left:35,right:508,viewport_width:1000}}]}}}}},
    result:{content:JSON.stringify({inquiry_disposition:'already_applied',follow_up_items:[{type:'tax_invoice',businessKey:'261113-001+261223-001'}]})}};
}
test('질문에 붙은 상호·입금 답변은 문맥 검토로 수집하되 바로 발급하지 않는다',()=>{
  const [s]=capture(context());
  assert.equal(s.source,'customer');assert.equal(s.contextual,true);
  assert.equal(s.explicit,false);assert.equal(s.special,true);
  for(const j of [context('입금했고 제작사로 발행부탁드립니다. 다음달에요'),context(undefined,'staff'),context('입금했습니다')]){
    assert.ok(!capture(j).some(x=>x.contextual||x.explicit));
  }
  const j=context();j.local_context.turn_internal.snapshot.navigation.conversation_evidence.capture_integrity.ok=false;
  assert.ok(!capture(j).some(x=>x.contextual));
});
test('날짜 판단이 필요한 잔여분만 한 번 알림',()=>{
  const row={key:'a',title:'입금 대조',first:at,latest:at,ids:['261113-001'],amount:11000,overdue:true,signals:['a'],
    paidReview:true,reason:'작성일 판단 필요',room:'chat:12345'};
  const report={providerChecked:true,verified:[],pending:[row]};
  const next=noticePlan({},report,[],at);
  assert.match(next.text,/11,000원/);assert.equal(noticePlan(next.next,report,[],at).text,undefined);
});
test('부모 완료 이력은 거래별 전달 확인을 재생성하지 않는다',async()=>{
  const parent={id:'a',state:'open',resolution_evidence:{}};
  const r={key:'a',group:true,resolve:true,proofs:[{key:'one',state:304},{key:'two',state:304}],ids:['261201-001','261201-002']};
  let saved;const db={write:async(w,delta)=>saved={...w,...delta}};
  await recordProofs(db,[parent],{verified:[r]},at);
  assert.equal(saved.state,'resolved');assert.equal(saved.resolution_evidence.settlementProofs.proofs.length,2);
  assert.equal(saved.resolution_evidence.popbill,undefined);
  assert.deepEqual(await recordProofs(db,[saved],{verified:[r]},at),[]);
});

import {plan} from './model.mjs';
import {jobsFor} from './provider.mjs';
test('일반 대조는 감시에 남기고 작성일 판단분만 대표 화면과 DM에 표시한다',()=>{
  const r={key:'a',signals:[],room:'chat:12345',title:'정산',ids:['261103-001'],first:at,latest:at,due:at,
    paidReview:true,amount:11000,reason:'작성일 판단 필요'};
  const rest=[{...r,reviewed:true,title:'기검토'},{...r,waiting:true,title:'대기'},
    {...r,paidReview:false,overdue:true,title:'자동 확인 중',reason:'합산 확인'}];
  const report={providerChecked:true,verified:[],pending:rest};
  assert.equal(plan(report,at),null);
  assert.equal(noticePlan({},report,[],at).text,undefined);
  report.pending=[...rest,r];
  const card=plan(report,at);
  assert.match(card.title,/11,000원/);
  for(const s of [card.summary,noticePlan({},report,[],at).text]){
    assert.match(s,/작성일 판단 필요/);assert.doesNotMatch(s,/기검토|대기|자동 확인 중/);
  }
  assert.equal(report.pending.length,4);
});
test('문맥으로만 수집한 단건에 검토 경로를 열되 후속 변경과 재발급은 제외한다',()=>{
  const [s]=capture(context());
  const r={key:'one',room:s.room,first:at,ids:['261205-001'],signals:[s.key]};
  const job=(title,changes={})=>jobsFor([{id:'one',title,state:'open',payload:{business_key:s.ref}}],
    {pending:[r],verified:[]},[s],[],at,changes)[0];
  assert.equal(job('정산').special,true);assert.equal(job('정산').contextOnly,true);
  assert.equal(job('재발급').contextOnly,false);
  assert.equal(job('정산',{[s.room]:at}).contextOnly,false);
});

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {calendarXML,invoiceSlots} from './run.mjs';
import {intake} from './settlement_intake.mjs';
test('야간의 두 시각만 예약한다',()=>{
  assert.deepEqual(invoiceSlots,[[21,0],[23,50]]);
  assert.equal((calendarXML.match(/<dict>/g)||[]).length,2);
  assert.doesNotMatch(calendarXML,/StartInterval|RunAtLoad/);
  assert.match(calendarXML,/Hour<\/key><integer>21<\/integer><key>Minute<\/key><integer>0<\/integer>/);
  assert.match(calendarXML,/Hour<\/key><integer>23<\/integer><key>Minute<\/key><integer>50<\/integer>/);
});
test('낮에 새 정산 단서를 발견하면 해당 방만 읽고, 등록 후와 야간 처리 후에 중복 대조하지 않는다',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'invoice-intake-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const queue=path.join(root,'queue'),messages=path.join(queue,'hermes-gateway');
  fs.mkdirSync(messages,{recursive:true});
  fs.writeFileSync(path.join(queue,'events.ndjson'),'');
  const envFile=path.join(root,'config.json'),state=path.join(root,'state.json');
  fs.writeFileSync(envFile,JSON.stringify({SUPABASE_URL:'https://test.invalid',SUPABASE_SERVICE_ROLE_KEY:'example'}));
  const baseline=JSON.stringify({source:{signals:[],files:{},checkedAt:at}});
  fs.writeFileSync(state,baseline);
  let requests=0;
  const id='00000000-0000-4000-aaa0-000000000000';
  const opts={root,queue,envFile,now:at,send:async(url,init)=>{
    requests++;
    assert.equal(init.method,'GET');
    assert.equal(new URL(url).searchParams.get('room_key'),'eq.chat:12345');
    return new Response(JSON.stringify([{id,room_key:'chat:12345',title:'정산',state:'open',first_opened_at:at,
      last_activity_at:at,payload:{business_key:'261113-001+261223-001'}}]));
  }};
  assert.deepEqual(await intake(opts),[]);assert.equal(requests,0);
  fs.writeFileSync(path.join(messages,'a'.repeat(64)+'.json'),JSON.stringify(context()));
  const [r]=await intake(opts);
  assert.equal(r.key,id);assert.deepEqual(r.ids,['261113-001','261223-001']);
  assert.equal(requests,1);assert.equal(fs.readFileSync(state,'utf8'),baseline);
  assert.equal(fs.existsSync(path.join(root,'report.json')),false);
  assert.deepEqual(await intake(opts),[r]);assert.equal(requests,2);
  fs.mkdirSync(path.join(root,'settlements'));
  fs.writeFileSync(path.join(root,'settlements',id+'.json'),JSON.stringify({signals:r.signals}));
  assert.deepEqual(await intake(opts),[]);assert.equal(requests,2);
  const {source}=JSON.parse(fs.readFileSync(path.join(root,'settlement-intake.json'),'utf8'));
  fs.writeFileSync(state,JSON.stringify({source:{...source,checkedAt:'2026-12-30T12:00:00Z'}}));
  fs.unlinkSync(path.join(root,'settlements',id+'.json'));
  assert.deepEqual(await intake(opts),[]);assert.equal(requests,2);
  // The primary worker can save an assignment after the scheduled capture.
  fs.writeFileSync(state,JSON.stringify({source,pending:[{gap:true,signals:r.signals}]}));
  assert.deepEqual(await intake(opts),[r]);assert.equal(requests,3);
  // A preview may have been upgraded while processing a later full capture.
  fs.unlinkSync(path.join(root,'settlement-intake.json'));
  const preview={...source,files:{},signals:source.signals.map(s=>({...s,source:'preview'}))};
  fs.writeFileSync(state,JSON.stringify({source:preview}));
  assert.deepEqual(await intake(opts),[r]);assert.equal(requests,4);
});
