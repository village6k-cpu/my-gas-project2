import test from 'node:test';
import assert from 'node:assert/strict';
import {MIN,shiftAt} from './policy.mjs';
import {signal,planDesk,capture} from './desk.mjs';
import {store,dispatch} from './run.mjs';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const now=Date.parse('2026-12-30T07:00:00+09:00');
const iso=n=>new Date(now+n*MIN).toISOString();
const cfg={dashboard:'https://example.invalid',people:{jang:{name:'직원'}},settlements:{after:now-100*MIN,ownerTrades:{}},
 roster:[{days:[1,2,3],start:7,end:10,person:'jang'},{days:[5,6,0],start:7,end:12,person:'lee'}]};
const job=(text,staff=false,age=12)=>({room_key:'chat:123456',created_at:iso(-age),
  local_context:{turn_internal:{snapshot:{navigation:{conversation_evidence:{capture_integrity:{ok:true},messages:[
    {text,layout:{left:staff?870:55,right:staff?1260:320,viewport_width:1280}}
  ]}}}}}});
test('답변 확인은 원문을 보관하지 않고 명확한 최신 문장만 반영',()=>{
  const e=job('전화번호 010-1111-1111 계산서 언제 주시나요?');
  const a=signal(e,now,cfg.roster);
  assert.equal(signal(job('입금했어요 확인 부탁드려요'),now,cfg.roster).p_title,'입금 대조 확인');
  assert.equal(a.p_origin,'channel');assert.equal(a.p_due,iso(15));
  assert.ok(!JSON.stringify(a).includes('1111'));
  assert.equal(signal(job('감사합니다'),now,cfg.roster),undefined);
  e.application={applied_audit:{auto_reply_sent:true}};
  assert.equal(signal(e,now,cfg.roster),undefined);
  assert.equal(signal(job('확인 후 연락드릴게요',true),now,cfg.roster).p_origin,'promise');
  assert.equal(signal(job('매장 앞인데 안 열려요'),now,cfg.roster).p_due,iso(5));
  assert.equal(signal(job('계산서 보내드릴게요',true),now,cfg.roster).p_origin,'promise');
  assert.equal(signal({...job('언제요?'),superseded_by:'new'},now,cfg.roster),undefined);
});
test('수집 중복과 과거 대화, 후속 회신 및 확인 대기 시간 보호',async t=>{
  const base=mkdtempSync(join(tmpdir(),'follow-'));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const c={...cfg,bridgeEnv:join(base,'settings.json')};
  writeFileSync(c.bridgeEnv,JSON.stringify({QUEUE_DIR:base}));
  const q=join(base,'hermes-gateway');mkdirSync(q);
  const put=(key,item)=>writeFileSync(join(q,key.repeat(64)+'.json'),JSON.stringify(item));
  const hits=new Set(),state={};
  const send=async(_,name,body)=>{assert.equal(name,'service_intake');hits.add(body.p_key);return 'id';};
  put('a',job('가능할까요?',false,90));put('b',job('예약 문의',false,4));
  await capture(c,state,now,send);assert.equal(hits.size,0);
  await capture(c,state,now+8*MIN,send);await capture(c,state,now+9*MIN,send);assert.equal(hits.size,1);
  put('c',job('재문의?',false,2));put('d',job('발행했습니다.',true,1));
  await capture(c,state,now+10*MIN,send);assert.equal(hits.size,1);
});
const shift=shiftAt(now,cfg.roster),snapshot={trades:[],money:new Map(),blocked:new Set()};
const task={id:'x',kind:'tax_invoice',lane:'staff',assigned:'jang',deadline:iso(30),room:'chat:012345',version:1};
test('한 방의 두 업무를 한 번 알리고 임박·기한 경과·마감만 별도 안내',()=>{
  const state={},sent={},desk={tasks:[task,{...task,id:'y',kind:'reply_needed'}],issues:[]};
  const poll=n=>{const out=planDesk(cfg,state,shift,now+n*MIN,desk,snapshot,sent);
    out.forEach(m=>sent[m.id]=now+n*MIN);return out;};
  const [m]=poll(0);assert.equal(m.recipient,'jang');assert.match(m.text,/대화 1개 \/ 조치 2건/);assert.match(m.text,/계산서 1건/);
  assert.deepEqual(poll(5),[]);assert.equal(poll(20).length,1);assert.deepEqual(poll(25),[]);
  assert.equal(poll(30).length,1);assert.equal(poll(160).length,1);
  assert.deepEqual(poll(170),[]);assert.deepEqual(poll(180),[]);
});
test('대표에게는 판단과 신규 입금 대조만, 기존 거래는 연장해도 제외',()=>{
  const state={},sent={},desk={tasks:[{...task,lane:'decision'}],issues:[]};
  const row={trade_id:'261230-001',return_at:iso(-5),deposit_status:'미입금',return_done:true};
  const snap={...snapshot,trades:[row,{...row,trade_id:'261230-002',return_at:iso(-500)}]};
  const [m]=planDesk(cfg,state,shift,now,desk,snap,sent);
  assert.equal(m.recipient,'owner');assert.match(m.text,/261230-001/);assert.doesNotMatch(m.text,/261230-002/);
  sent[m.id]=now;assert.deepEqual(planDesk(cfg,state,shift,now+MIN,desk,snap,sent),[]);
  desk.tasks=[];assert.deepEqual(planDesk(cfg,state,shift,now+2*MIN,desk,snap,sent),[]);
});
test('발송 보류 중 해결된 건은 건너뛰고 재시작해도 중복 DM 없음',async()=>{
  const log=store(':memory:'),state={cases:{},shift,to:shift.to};
  const desk={tasks:[task],issues:[]};
  const first=planDesk(cfg,state,shift,now,desk,snapshot,{});log.save(state,first,now);
  assert.equal(planDesk(cfg,state,shift,now+MIN,desk,snapshot,{},log.pending())[0].id,first[0].id);
  const calls=[];
  const fake={channel:async id=>id,post:async id=>{calls.push(id);return 'ok';}};
  planDesk(cfg,state,shift,now+2*MIN,{tasks:[],issues:[]},snapshot,{});
  await dispatch(log,fake,state,now+2*MIN,()=>now+2*MIN);
  assert.deepEqual(calls,[]);
  const next=planDesk(cfg,state,shift,now+3*MIN,desk,snapshot,log.sent(),log.pending());log.save(state,next,now);
  await dispatch(log,fake,log.get(),now+3*MIN,()=>now+3*MIN);
  assert.deepEqual(calls,['jang']);
  assert.deepEqual(planDesk(cfg,log.get(),shift,now+4*MIN,desk,snapshot,log.sent(),log.pending()),[]);
  log.close();
});

