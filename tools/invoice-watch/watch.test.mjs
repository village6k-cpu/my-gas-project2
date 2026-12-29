import test from 'node:test';
import assert from 'node:assert/strict';
import {capture, preview, scan} from './capture.mjs';
import {reconcile, dueAt, plan, targets} from './model.mjs';

const first='2026-12-17T03:28:42.000Z', now='2026-12-29T21:00:00.000Z', room='chat:123';
const ask='계산서 발행 가능 할까요?', again='금일 중에 0803 마크로렌즈 꼭 계산서 발행 제발 부탁드립니다';
const work={id:'abc',version:4,work_type:'tax_invoice',title:'테스트 렌즈 계산서',room_key:room,state:'open',
  first_opened_at:'2026-12-17T15:15:35.000Z',last_activity_at:now,payload:{business_key:'260803-911',owner_request_summary:'27,720원 발행 요청'}};
function job(text=ask,at=first,role='unknown',id='260803-911'){
  return {room_key:room,created_at:at,local_context:{job:{customerName:'테스트',previewText:'중요 테스트 6 '+text+' 오후 12:28'},
    turn_internal:{snapshot:{navigation:{conversation_evidence:{capture_integrity:{ok:true},messages:[{role,text,layout:{left:55,right:310,viewport_width:1280}}]}}}}},
    result:{content:JSON.stringify({inquiry_disposition:'already_applied',follow_up_items:id?[{type:'tax_invoice',businessKey:id}]:[]})},
    application:{final_audit:{status:'superseded_by_newer_room_event',follow_up_inserted:0}}};
}
const signals=[...capture(job()),...capture(job(again,now))];
const proof={workspaceKey:work.id,tradeId:'260803-911',customerName:'테스트',amount:27720,status:'issued',proofType:'세금계산서',issueStatus:'발행완료',mgtKey:'proof',missing:[]};
const check=(rows=[work],items=[],events=signals)=>reconcile({rows,items,signals:events,now});
test('12/17 요청과 12/30 재촉은 이미 반영·중단·업무 존재와 무관하게 하나의 긴급 건',()=>{
  const r=check();assert.equal(r.pending.length,1);
  assert.equal(r.pending[0].first,first);assert.equal(r.pending[0].repeat,true);assert.equal(r.pending[0].urgent,true);
  assert.ok(plan(r,now).summary.includes('260803-911'));assert.equal(r.pending[0].overdue,true);
});
test('발행 상태·관리번호·대상·금액을 모두 확인하고 정정, 재전송, 합산은 별도 확인',()=>{
  assert.equal(check([work],[proof]).pending.length,0);
  for(const change of [{mgtKey:''},{tradeId:'261111-111'},{issueStatus:'발행요청'},{status:'needs_info'},{amount:123},{missing:['거래ID 중복 확인 필요']}]){
    assert.equal(check([work],[{...proof,...change}]).pending.length,1);
  }
  for(const title of ['정정','이메일 재전송','2건 합산'])assert.equal(check([{...work,title}],[proof]).pending.length,1);
  assert.equal(check([{...work,state:'resolved',resolution_evidence:{taxInvoice:{tradeId:'260803-911',mgtKey:'different'}}}],[proof]).pending.length,1);
});
test('이전 카드 종료나 담당자 확인만으로 누락을 지우지 않고 동명이인과 다른 거래를 분리',()=>{
  for(const state of ['resolved','dismissed','snoozed'])assert.equal(check([{...work,state}]).pending.length,1);
  assert.equal(check([{...work,room_key:'chat:456'}],[proof]).pending.length,1);
  assert.equal(check([work],[proof],capture(job(again,now,'customer','261201-002'))).pending.length,1);
  assert.equal(check([],[],signals).pending.length,1);
});
test('안내, 철회, 요금 질문, 과거 대화와 직원 말풍선은 새 요청 아님',()=>{
  for(const text of ['계산서 안 해주셔도 됩니다','계산서 필요 없습니다','세금계산서 발행 시 부가세가 얼마인가요?','계산서 발행 요청 확인했습니다','계산서 발행 완료했습니다','사업자등록증.pdf']){
    assert.deepEqual(capture(job(text,first,'customer',null)),[],text);
  }
  assert.deepEqual(capture(job(ask,first,'staff',null)),[]);
  const old=job(ask,first,'customer',null);old.local_context.job.previewText='감사합니다';assert.deepEqual(capture(old),[]);
  assert.equal(capture(job('세금 계산서 부탁드려요',first,'customer',null)).length,1);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {store,run,ledger,publish} from './run.mjs';
const env={SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'test-only-fake-secret'};
const response=(body,status=200)=>new Response(JSON.stringify(body),{status});
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'invoice-watch-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const queue=path.join(dir,'queue'),output=path.join(dir,'out'),envFile=path.join(dir,'bridge.json');
  fs.mkdirSync(path.join(queue,'hermes-gateway'),{recursive:true});
  fs.writeFileSync(path.join(queue,'events.ndjson'),'');
  const config={...env,VILLAGE_FINANCE_ENV:path.join(dir,'finance.env')};
  fs.writeFileSync(config.VILLAGE_FINANCE_ENV,'VILLAGE2_API_URL=https://script.google.com/test');
  fs.writeFileSync(envFile,JSON.stringify(config));
  return {queue,output,envFile,config,now};
}
test('기한은 한국시간 기준, 기존 지정 시각은 보존하고 미완료 업무가 사라지면 재확인',()=>{
  assert.equal(dueAt(first),'2026-12-17T09:00:00.000Z');
  assert.equal(dueAt('2026-12-31T14:00:00.000Z'),'2027-01-01T01:00:00.000Z');
  const result=check([{...work,due_at:now}]);
  assert.equal(result.pending[0].due,now);
  assert.equal(reconcile({rows:[],items:[],signals:[],previous:result.pending,now}).pending.length,1);
  assert.equal(plan(check(),first).payload.business_key,plan(check(),now).payload.business_key);
  assert.equal(plan(check([work],[proof]),now),null);
});
test('중복 발행 금지 안내 문구를 고객의 재발행 의사로 오인하지 않는다',()=>{
  const w={...work,payload:{...work.payload,recommended_action:'기존 발행은 재발행하지 말고 안내하세요.'}};
  assert.equal(check([w],[proof]).verified.length,1);
  assert.deepEqual(capture(job('회사(세금계산서) 렌즈 예약 가능할까요?',first,'customer',null)),[]);
});
test('미리보기 후 다른 말, 파일 회전, 부분 기록, 재시작과 장기 이월',t=>{
  const {queue}=fixture(t),file=path.join(queue,'events.ndjson');
  const line=text=>JSON.stringify({roomKey:room,customerName:'테스트',previewText:'중요 테스트 1 '+text+' 오후 12:28',receivedAt:first});
  fs.writeFileSync(file,line(ask)+'\n'+line('감사합니다')+'\n'+line(again));
  const a=scan(queue,{},now);assert.equal(a.signals.length,1);
  fs.appendFileSync(file,'\n');const b=scan(queue,a,now);assert.equal(b.signals.length,2);
  fs.renameSync(file,file+'.1');fs.writeFileSync(file,line(ask)+'\n');
  const c=scan(queue,b,now);assert.equal(c.signals.length,2);
  const d=scan(queue,c,'2027-02-14T02:00:00Z');assert.equal(d.signals.length,2);assert.equal(d.bytes,0);
  assert.equal(preview({roomKey:room,previewText:ask+' 12월 31일',receivedAt:'2027-01-01T01:00:00Z'}).at,'2026-12-31T14:59:59.000Z');
});
test('원장 일부 누락과 키 충돌은 실패. 발행 API를 호출하지 않는다',async t=>{
  const {config}=fixture(t);
  assert.equal(targets([work])[0].tradeId,'260803-911');
  for(const items of [[],[{...proof,workspaceKey:'wrong'}]]) {
    await assert.rejects(ledger(config,[work],async(url,opt)=>{
      assert.equal(JSON.parse(opt.body).action,'taxInvoiceWorkspace');return response({success:true,items});
    }),/ledger/);
  }
});
test('첫 실행과 반복 실행은 한 장만 유지. 읽음·확인 완료만으로 사라지지 않는다',async()=>{
  let row=null,writes=0;
  const db=store(env,async(url,opt)=>{
    if(opt.method==='GET')return response(row?[row]:[]);
    if(row)assert.equal(url.searchParams.get('version'),'eq.'+row.version);
    row={id:'id',version:1,...row,...JSON.parse(opt.body)};writes++;
    return response([row]);
  });
  const c=plan(check(),now);await db.overview(c,now);await db.overview(c,now);assert.equal(writes,1);
  row.state='resolved';await db.overview(c,now);assert.equal(writes,2);assert.equal(row.state,'open');
  await db.overview(null,now);assert.equal(row.state,'resolved');
});
test('작업 충돌·다음 페이지 오류는 성공 처리하지 않는다',async()=>{
  await assert.rejects(store(env,async()=>response([])).write(work,{due_at:first},now),/conflict/);
  let n=0;
  await assert.rejects(store(env,async()=>++n===1?response([work]):response({},503)).list(),/503/);
});
test('복구 대상은 고객 발화로 확인되고 15분이 지난 방만, 기존 카드 재확인 후 미연결로 등록',async()=>{
  const made=[];
  const db={request:async()=>[],write:async(_,card)=>{made.push(card);return {id:'1'}}};
  await publish(db,[],check([],[],capture(job(again,now))),now,now);
  await publish(db,[],check([],[],[{...signals[0],source:'preview'}]),now,now);
  assert.equal(made.length,0);
  await publish(db,[],check([]),now,now);
  assert.equal(made.length,1);assert.equal(made[0].work_type,'tax_invoice');assert.deepEqual(targets(made),[]);
  await publish({...db,request:async()=>[work]},[],check([]),now,now);
  assert.equal(made.length,1);
});
test('모의 점검은 쓰기 없이 독립 저장, 장애가 직전 기록을 지우지 않는다',async t=>{
  const cfg=fixture(t);
  const send=async(url,opt)=>{
    if (String(url).includes('script.google.com')) return response({success:true,items:[proof]});
    assert.equal(opt.method,'GET');return response(url.searchParams.get('offset')==='0'?[work]:[]);
  };
  const h=await run({...cfg,send});assert.equal(h.verified,1);
  const file=path.join(cfg.output,'preview','state.json'),before=fs.readFileSync(file,'utf8');
  assert.ok(!fs.existsSync(path.join(cfg.output,'state.json')));
  await assert.rejects(run({...cfg,send:async()=>response({},503)}));
  assert.equal(fs.readFileSync(file,'utf8'),before);
  const failure=await run({...cfg,now:'2026-12-29T22:00:00.000Z',send:async(url,opt)=>String(url).includes('script.google.com')?response({},503):send(url,opt)});
  assert.equal(failure.status,'ledger_failed');assert.equal(failure.pending,1);
});

import {withdrawals} from './capture.mjs';
import {notifyOwner,noticePlan} from './notices.mjs';
test('자정 직후 목록 재수집, 요청 뒤 사업자등록증과 별도 철회 증거',t=>{
  const {queue}=fixture(t);
  assert.equal(preview({roomKey:room,customerName:'테스트',previewText:'중요 테스트 1 '+ask+' 오후 12:28',
    receivedAt:'2026-12-17T15:00:19Z',reason:'read_room_catchup'}).key,signals[0].key);
  const j=job(ask,first,'customer',null),ctx=j.local_context,e=ctx.turn_internal.snapshot.navigation.conversation_evidence;
  ctx.job.unreadCount=2;ctx.job.previewText='사업자등록증.pdf';e.messages[0].message_id='1';
  e.messages.push({message_id:'2',role:'customer',text:'사업자등록증.pdf'});
  e.visible_static_text_tail='여기까지 읽었습니다.,'+ask+',사업자등록증.pdf';
  assert.equal(capture(j)[0].key,signals[0].key);
  j.created_at=now;const file='a'.repeat(64)+'.json',key=signals[0].key;
  const entry={file,key,requestId:'1',withdrawalId:'3'};
  for (const role of ['staff','customer']) {
    e.messages[2]={message_id:'3',role,text:'계산서는 발행 안 해주셔도 됩니다.'};
    fs.writeFileSync(path.join(queue,'hermes-gateway',file),JSON.stringify(j));
    const excluded=withdrawals(queue,[entry],signals);
    assert.equal(excluded.has(key),role==='customer');assert.equal(excluded.has(signals[1].key),false);
  }
});
test('대표 DM 경로·영수증 검증, 장애 재시도, 같은 알림 중복 방지, 매일 오전 재점검',async t=>{
  const {queue:dir}=fixture(t);
  const options={env:{AI_WORKER_PRICING_OWNER_SLACK_USER_ID:'U123',SLACK_CARD_MENTION_USER_IDS:'U123',
    WORK_ORCHESTRATOR_V2_SLACK_TEAM_ID:'T1',WORK_ORCHESTRATOR_V2_SLACK_BOT_USER_ID:'U2',SLACK_BOT_TOKEN:'mock'},dir,report:check(),signals,now};
  let posts=0;
  const send=async(url,opt)=>{
    if (url.endsWith('auth.test'))return response({ok:true,team_id:'T1',user_id:'U2'});
    assert.equal(JSON.parse(opt.body).channel,'U123');posts++;
    return response({ok:true,channel:'D1',ts:posts===1?undefined:'1.2'});
  };
  assert.equal((await notifyOwner({...options,env:{...options.env,SLACK_CARD_MENTION_USER_IDS:'U4'},send})).status,'pending');
  assert.equal(posts,0);
  assert.equal((await notifyOwner({...options,send})).status,'pending');
  assert.equal((await notifyOwner({...options,send})).status,'sent');
  assert.equal((await notifyOwner({...options,send})).status,'unchanged');assert.equal(posts,2);
  const morning='2026-12-31T01:00:00.000Z';
  await notifyOwner({...options,now:morning,send});await notifyOwner({...options,now:morning,send});assert.equal(posts,3);
  await notifyOwner({...options,error:'ledger',send});await notifyOwner({...options,error:'ledger',send});assert.equal(posts,4);
  assert.equal(fs.readFileSync(path.join(dir,'owner-receipts.ndjson'),'utf8').trim().split('\n').length,3);
});
test('같은 요청이 복구된 뒤 DM 재전송 없이 유지, 재촉이나 증빙 없는 종료는 재알림',()=>{
  const gap=check([],[],signals.slice(0,1));
  const p=noticePlan({},gap,signals,now);
  const linked=check([work],[],signals.slice(0,1));
  assert.equal(noticePlan(p.next,linked,signals,now).text,undefined);
  assert.ok(noticePlan(p.next,check(),signals,now).text);
  assert.ok(noticePlan(p.next,check([{...work,state:'resolved'}]),signals,now).text);
});
test('합산은 개별 거래 모두 조회하고 일부 내역을 전체 발행으로 오인하지 않는다',()=>{
  const many={...work,payload:{business_key:'260803-911:260803-912'}};
  assert.deepEqual(targets([many]).map(x=>x.tradeId),['260803-911','260803-912']);
  assert.match(check([many],[proof],[]).pending[0].reason,/1\/2/);
  const draft={...work,resolution_evidence:{invoiceDraft:{tradeId:'260803-912'}}};
  assert.equal(check([draft],[{...proof,tradeId:'260803-912'}],[]).verified.length,0);
});
test('이미 있는 다른 거래와 섞이지 않게 검토한 원문 키를 사용한다',()=>{
  const events=capture(job(ask,first,'customer',null));
  const linked={...work,payload:{...work.payload,invoice_signal_keys:[events[0].key]}};
  const other={...work,id:'other',payload:{business_key:'260803-912'}};
  const report=check([linked,other],[proof],events);
  assert.equal(report.verified.length,1);assert.equal(report.pending.length,1);
  assert.equal(report.pending[0].key,'other');
});
test('기존 요청의 재촉이 늦게 확인되면 한 번 더 알린다',()=>{
  const after=check(), before={...after,pending:after.pending.map(r=>({...r,repeat:false}))};
  const firstNotice=noticePlan({},before,signals,now);
  const next=noticePlan(firstNotice.next,after,signals,now);
  assert.match(next.text,/재요청/);
  assert.equal(noticePlan(next.next,after,signals,now).text,undefined);
});
test('반납 예정과 입금 대기는 감시를 유지하고 대표 판단 목록에서 제외한다',()=>{
  const report=check();
  const waiting={...report.pending[0],title:'입금 대기',waiting:true};
  assert.equal(plan({pending:[waiting]},now),null);
  const mixed={pending:[waiting,{...report.pending[0],paidReview:true,amount:27720}]};
  const card=plan(mixed,now);
  assert.doesNotMatch(card.summary,/입금 대기/);
  assert.doesNotMatch(card.title,/기타 0건/);
  assert.equal(mixed.pending.length,2);
});
