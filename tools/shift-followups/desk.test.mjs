import test from 'node:test';
import assert from 'node:assert/strict';
import {MIN,DAY,shiftAt,plan} from './policy.mjs';
import {signal,planDesk,capture,reviewObservations,finishShift,remindCarryover,deskSnapshot} from './desk.mjs';
import {store,dispatch} from './run.mjs';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const now=Date.parse('2026-12-30T07:00:00+09:00');
const iso=n=>new Date(now+n*MIN).toISOString();
const cfg={bridgeEnv:join(tmpdir(),'no-bridge-fixture-0101'),dashboard:'https://example.invalid',people:{jang:{name:'직원'}},settlements:{after:now-100*MIN,ownerTrades:{}},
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
test('한 대화는 처음과 퇴근 전만 안내하고 기한 변경으로 재발송하지 않음',()=>{
  const state={},sent={},desk={tasks:[task,{...task,id:'y',kind:'reply_needed'}],issues:[]};
  const poll=n=>{const out=planDesk(cfg,state,shift,now+n*MIN,desk,snapshot,sent);
    out.forEach(m=>sent[m.id]=now+n*MIN);return out;};
  const [m]=poll(0);assert.equal(m.recipient,'jang');assert.match(m.text,/대화 1개/);assert.match(m.text,/계산서 1건/);
  assert.deepEqual(poll(5),[]);assert.equal(poll(20).length,0);assert.deepEqual(poll(25),[]);
  assert.equal(poll(30).length,0);assert.equal(poll(160).length,1);
  assert.deepEqual(poll(170),[]);assert.deepEqual(poll(180),[]);
});
test('신규 입금은 근무자에게, 대표에게는 명시적인 판단 요청만 전달',()=>{
  const state={},sent={},desk={tasks:[{...task,lane:'decision'}],issues:[]};
  const row={trade_id:'261230-001',return_at:iso(-5),deposit_status:'미입금',return_done:true};
  const snap={...snapshot,trades:[row,{...row,trade_id:'261230-002',return_at:iso(-500)}]};
  const [m]=planDesk(cfg,state,shift,now,desk,snap,sent);
  assert.equal(m.recipient,'owner');assert.match(m.text,/대표 판단 필요/);assert.doesNotMatch(m.text,/261230-00|신규 수납/);
  sent[m.id]=now;assert.deepEqual(planDesk(cfg,state,shift,now+MIN,desk,snap,sent),[]);
  desk.tasks=[];assert.deepEqual(planDesk(cfg,state,shift,now+2*MIN,desk,snap,sent),[]);
  desk.tasks=[{...task,kind:'payment_check',origin:'bank'}];
  const checks=planDesk(cfg,state,shift,now+3*MIN,desk,snap,sent);
  assert.equal(checks.length,1);assert.equal(checks[0].recipient,'jang');assert.match(checks[0].text,/입금 확인 1건/);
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


// Exercise real shift planning and the durable outbox without contacting Slack.
const monday=Date.parse('2027-01-04T07:00:00+09:00');
const dutyCfg={...cfg,people:{...cfg.people,lee:{name:'다른직원'}},
  roster:[...cfg.roster,{days:[1,2,3],start:18,end:21,person:'jang'}]};
function duty(from,prior={},withReturn=true){
  const sh=shiftAt(from,dutyCfg.roster),end=sh.to;
  const st={cutoff:monday-30*DAY,cases:{},...prior},sent={};
  const row={trade_id:'270104-001',return_at:new Date(from-MIN).toISOString(),contract_status:'반출'};
  const snap={...snapshot,trades:withReturn?[row]:[],reviewed:new Set(),actors:new Map()};
  const item={...task,phase:'ready',assigned:sh.person,historical:false,next_at:null,
    opened:new Date(from).toISOString(),deadline:new Date(from+30*MIN).toISOString()};
  const desk={tasks:[item],issues:[]};
  const tick=(at,ack=true)=>{
    const events=plan(st,snap,dutyCfg,at,sent);
    if(at<end){
      events.push(...planDesk(dutyCfg,st,sh,at,desk,snap,sent));
      if(!st.shift.carryShown)remindCarryover(st,sh,desk,events);
    }else events.push(...finishShift(dutyCfg,st,sh,at,desk,sent));
    if(ack)for(const m of events)sent[m.id]=at;
    return events;
  };
  const warn=()=>[...tick(from),...tick(end-30*MIN),...tick(end-20*MIN)];
  return {sh,st,sent,row,snap,desk,item,end,tick,warn};
}
test('마감 점검은 실제 조회 필드만 사용하며 다음 근무로 배정을 바꾸지 않음',async()=>{
  const d=duty(monday);
  const db=async(table,columns)=>table==='service_queue'?
    [Object.fromEntries(columns.split(',').map(k=>[k,d.item[k]]))]:[];
  d.desk.tasks=(await deskSnapshot(dutyCfg,false,db)).tasks;
  d.warn();d.tick(d.end);
  assert.deepEqual(d.st.shiftReviews[0].followups,[{id:'x',kind:'tax_invoice'}]);
});
test('같은 직원의 서로 다른 두 근무만 대표에게 묶어 한 번 보고하고 7일 동안 재보고하지 않음',()=>{
  const a=duty(monday);
  a.desk.tasks.push({...a.item,id:'y',kind:'reply_needed'});
  const notices=a.warn();
  assert.ok(notices.every(m=>m.recipient==='jang'));
  assert.match(notices.at(-1).text,/마감 기록 확인 2건/);
  assert.deepEqual(a.tick(a.end),[]);
  assert.equal(a.st.shiftReviews.length,1);
  assert.equal(a.st.shiftReviews[0].followups.length,2);
  assert.equal(a.st.shiftReviews[0].returns.length,1);
  assert.deepEqual(a.tick(a.end+MIN),[]);
  const b=duty(monday+11*60*MIN,JSON.parse(JSON.stringify(a.st)));
  assert.ok(b.warn().some(m=>m.text.includes('이전 근무')));
  const second=b.tick(b.end);
  assert.equal(second.length,1);assert.equal(second[0].recipient,'owner');
  assert.equal(second[0].kind,'repeat');assert.match(second[0].text,/2회/);
  assert.match(second[0].text,/계산서 1건/);assert.doesNotMatch(second[0].text,/270104-001|chat:|012345/);
  assert.deepEqual(b.tick(b.end+5*MIN),[]);
  let prior=b.st;
  for(const offset of [1,2]){
    const d=duty(monday+offset*DAY,prior);d.warn();assert.deepEqual(d.tick(d.end),[]);
    prior=d.st;
  }
  const after=duty(monday+8*DAY,prior);after.warn();assert.equal(after.tick(after.end).length,1);
});
test('마감 직전 해결, 인계, 대기, 재배정, 기한 변경, 이전 내부 대조를 보고에서 제외',()=>{
  const d=duty(monday);
  const types=['waiting','closed','decision','other','waittime','renew','historical','future','early','payment','working'];
  d.desk.tasks=types.map(id=>({...d.item,id}));
  const [wait,closed,decision,other,time,renew,old,future,early,payment,started]=d.desk.tasks;
  old.historical=true;future.deadline=new Date(d.end+DAY).toISOString();
  early.deadline=new Date(monday-MIN).toISOString();payment.kind='payment_check';
  d.warn();
  wait.phase='waiting';closed.phase='closed';decision.lane='decision';other.assigned='lee';
  time.next_at=new Date(d.end+DAY).toISOString();
  renew.deadline=new Date(d.end+DAY).toISOString();
  started.phase='working'; // pressing start is not a resolution or a handover
  d.row.note_checkin='후속 01/04 18:00 고객 회신 대기';
  assert.deepEqual(d.tick(d.end),[]);
  assert.deepEqual(d.st.shiftReviews[0].followups.map(t=>t.id),['working']);
  assert.deepEqual(d.st.shiftReviews[0].returns,[]);
});
test('늦은 배정, 발송 미확인, 종료 조회 실패를 직원 누락으로 추정하지 않음',()=>{
  for(const mode of ['missing','late','last','short','no-db']){
    const d=duty(monday);
    d.tick(mode==='late'?d.end-25*MIN:monday,mode!=='missing');
    if(mode==='short')d.tick(d.end-8*MIN);
    else {d.tick(d.end-30*MIN,mode!=='last'&&mode!=='missing');d.tick(d.end-20*MIN,mode!=='last');}
    if(mode==='no-db'){
      assert.deepEqual(finishShift(dutyCfg,d.st,d.sh,d.end,null,d.sent),[]);
      assert.ok(!d.st.shift.finalized);assert.deepEqual(d.tick(d.end+16*MIN),[]);
      assert.equal(d.st.shiftReviews,undefined);continue;
    }
    assert.deepEqual(d.tick(d.end),[]);
    assert.equal(d.st.shiftReviews[0].followups.length+d.st.shiftReviews[0].returns.length,0,mode);
  }
});
test('다른 직원, 7일 밖의 근무는 합산하지 않고 완료·인계·대표 판단 대기 중인 반납을 제외',()=>{
  const d=duty(monday);d.warn();d.tick(d.end);
  const friday=duty(monday+4*DAY,d.st,false);friday.warn();assert.deepEqual(friday.tick(friday.end),[]);
  const later=duty(monday+7*DAY,friday.st);later.warn();assert.deepEqual(later.tick(later.end),[]);
  for(const mode of ['done','handed','decision','archive']){
    const q=duty(monday);
    if(mode==='archive')q.st.cutoff=monday;
    q.warn();
    if(mode==='done')q.row.return_done=true;
    if(mode==='handed')q.snap.actors.set(q.row.trade_id,'lee');
    if(mode==='decision')q.row.note_checkin='대표확인 파손 검토 요청';
    q.tick(q.end);assert.equal(q.st.shiftReviews[0].returns.length,0,mode);
  }
});
test('마감 재실행과 발송 재시도에도 대신 처리한 직원에게 보고 내역을 노출하지 않음',async()=>{
  const a=duty(monday);a.warn();a.tick(a.end);
  const b=duty(monday+DAY,a.st);b.warn();
  const msg=b.tick(b.end,false);
  const log=store(':memory:');
  log.save(b.st,msg,b.end);log.save(b.st,msg,b.end);
  assert.equal(log.pending().length,1);
  const calls=[],slack={channel:async who=>who,post:async who=>{calls.push(who);return 'ok';}};
  const state=log.get();
  state.shift={key:'later',person:'lee',assigned:{}};
  await dispatch(log,slack,state,b.end+DAY,()=>b.end+DAY);
  await dispatch(log,slack,state,b.end+DAY,()=>b.end+DAY);
  assert.deepEqual(calls,['owner']);assert.equal(log.pending().length,0);
  log.close();
});

test('과거 70건 제외, 90건의 서로 다른 만료 시각에 전체 목록 재발송 금지',()=>{
  const state={}, sent={}, desk={tasks:Array.from({length:160},(_,i)=>({
    ...task,id:String(i),historical:i<70,room:'chat:'+String(100000+i),deadline:iso(i-69),
  })),issues:[]};
  const poll=n=>{const out=planDesk(cfg,state,shift,now+n*MIN,desk,snapshot,sent);
    out.forEach(m=>sent[m.id]=now+n*MIN);return out;};
  const [m]=poll(0);assert.match(m.text,/대화 90개/);
  for(let i=1;i<100;i++)assert.deepEqual(poll(i),[]);
  desk.tasks.push({...task,id:'new',kind:'payment_check',room:'chat:999999'});
  const [fresh]=poll(103);
  assert.match(fresh.text,/입금 확인 1건/);assert.doesNotMatch(fresh.text,/90개|계산서|기한 경과/);
  desk.tasks.push({...task,id:'later',room:'chat:888888',deadline:iso(135)});
  assert.deepEqual(poll(105),[]);
  assert.equal(poll(118).length,1);
  assert.equal(poll(160).length,1);
  assert.deepEqual(poll(165),[]);
});
test('단순 과거 건은 마감 때도 알리지 않고 긴급 문의는 대기 중에도 즉시 알림',()=>{
 const state={},sent={},desk={tasks:[{...task,historical:true}],issues:[]};
 const poll=n=>{const out=planDesk(cfg,state,shift,now+n*MIN,desk,snapshot,sent);
    out.forEach(m=>sent[m.id]=now+n*MIN);return out;};
 assert.deepEqual(poll(0),[]);
 desk.tasks.push({...task,id:'open'});assert.equal(poll(1).length,1);
 desk.tasks.push({...task,id:'urgent',priority:'p0',kind:'reply_needed'});
 assert.equal(poll(2).length,1);assert.deepEqual(poll(3),[]);
 desk.tasks=desk.tasks.slice(0,1);assert.deepEqual(poll(160),[]);
});
test('답변 조건이 충족되지 않은 고객 대기 문구는 약속으로 등록하지 않음',()=>{
 assert.equal(signal(job('결제 수단을 알려주시면 확인하겠습니다. 감사합니다.',true),now,cfg.roster),undefined);
 assert.equal(signal(job('거래 내역을 확인하고 안내드리겠습니다.',true),now,cfg.roster).p_origin,'promise');
});

test('발신 대화는 같은 방·같은 미리보기·복구된 발신 위치까지 일치해야 분리',()=>{
  const text='감독님 안녕하세요. 빌리지입니다. 월말 정산 내역을 안내합니다.';
  const row={id:'one',origin:'work',source:'capture-reconciliation:dom-abcdef',room:'chat:123456',version:2,opened:iso(-20)};
  const preview={customerName:'고객',roomKey:row.room,previewText:'중요 고객 '+text+' 오후 5:00'};
  const events=new Map([['dom-abcdef',preview]]);
  const j=job(text,true), ev=j.local_context.turn_internal.snapshot.navigation.conversation_evidence;
  ev.hint_matched=true;
  const run=()=>reviewObservations([row],[j],events);
  assert.deepEqual(run(),[{p_id:'one',p_version:2,p_source:row.source,p_reason:'outgoing'}]);
  ev.messages[0].layout.left=55;assert.deepEqual(run(),[]);
  ev.messages[0].layout.left=900;ev.hint_matched=false;assert.deepEqual(run(),[]);
  ev.hint_matched=true;j.room_key='chat:987654';assert.deepEqual(run(),[]);
  j.room_key=row.room;ev.messages[0].text='고객의 실제 새 주문';assert.deepEqual(run(),[]);
});
test('같은 방의 다른 회신과 자동 안내는 원래 문의를 지우지 않음',()=>{
 const j=job('렌즈도 대여 가능한가요?'),ev=j.local_context.turn_internal.snapshot.navigation.conversation_evidence;
 ev.messages.unshift({text:'새 대화'},{text:'문의드려요'});
 const row={id:'one',source:'channel:'+signal(j,now,cfg.roster).p_key,origin:'channel',room:j.room_key,version:1,opened:iso(-1)};
 const next=structuredClone(j);next.created_at=iso(-1);
 const seq=next.local_context.turn_internal.snapshot.navigation.conversation_evidence.messages;
 seq.push({text:'영업시간 외 자동응답입니다.',layout:{left:880,right:1260,viewport_width:1280}});
 const run=()=>reviewObservations([row],[j,next],new Map());
 assert.deepEqual(run(),[]);seq.at(-1).text='네, 가능합니다.';assert.equal(run()[0].p_reason,'answered');
 seq[2].text='다른 문의';assert.deepEqual(run(),[]);
});
test('인사와 반납 통보는 답변으로 만들지 않고 뒤에 붙은 요청과 장비 문제는 남김',()=>{
 const thanks='고생많으셨습니다!! 올 한해 감사드렸습니다2027년도 잘 부탁드리겠습니다!!! 평안한 연휴 보내세요!';
 const returned='장비 반납 및 요청하신 자리에 옮겨두었습니다~ 감사합니다.';
 for(const text of [thanks,returned]){
   assert.equal(signal(job(text),now,cfg.roster),undefined);
   assert.equal(signal(job(text+' 추가 예약 가능할까요?'),now,cfg.roster).p_origin,'channel');
   assert.equal(signal(job(text+' 세금계산서 발행 부탁드립니다'),now,cfg.roster).p_origin,'channel');
 }
 assert.equal(signal(job('반납했는데 장비가 고장났어요'),now,cfg.roster).p_title,'긴급 현장 문의 확인');
 assert.equal(signal(job('장비 상태 확인해서 연락드리겠습니다.',true),now,cfg.roster).p_origin,'promise');
 assert.equal(signal(job('반납 메시지 확인했습니다. 장비 상태를 확인한 뒤 이상이 있으면 연락드리겠습니다.',true),now,cfg.roster),undefined);
 assert.equal(signal(job('잘 부탁드리겠습니다. 견적 보내주세요'),now,cfg.roster).p_origin,'channel');
});
test('예약 회신 약속 뒤 같은 대화에서 직접 확답한 경우만 처리',()=>{
 const first=job('아직 예약이 확정되지 않았습니다. 장비와 일정을 확인한 뒤 확정 여부를 안내드리겠습니다.',true);
 const seq=first.local_context.turn_internal.snapshot.navigation.conversation_evidence.messages;
 seq.unshift({text:'렌탈 요청'},{text:'예약 가능한가요?'});
 const row={id:'a',room:first.room_key,source:'promise:'+signal(first,now,cfg.roster).p_key,origin:'promise',opened:iso(-5),version:1};
 const later=structuredClone(first);later.created_at=iso(-1);
 const messages=later.local_context.turn_internal.snapshot.navigation.conversation_evidence.messages;
 const run=()=>reviewObservations([row],[first,later],new Map());
 messages.push({...seq.at(-1),text:'위 건 잡아드렸습니다'});assert.equal(run()[0].p_reason,'confirmed_reply');
 messages.at(-1).text='아직 확정되지 않았습니다';assert.deepEqual(run(),[]);
 messages.at(-1).text='예약 확정했습니다. 단, 금액은 추후 안내드릴게요';assert.deepEqual(run(),[]);
 messages.at(-1).text='네, 잡아드렸습니다';later.room_key='chat:999999';assert.deepEqual(run(),[]);
});

test('슬랙은 같은 방의 두 업무도 제목별로 바로 열고, DM 밖으로 대화 원문·연락처를 노출하지 않음',async()=>{
  const id='f3d470cf-5f6a-4a00-8a05-f525c32cad2e', second='b6f22c20-91a0-45f7-8b95-b156adcbd115';
  const db=async(table,cols)=> {
    if(table==='trades')return [{trade_id:'261229-123',customer_name:'홍길동'}];
    if(table!=='service_queue')return [];
    assert.ok(cols.split(',').includes('title'));
    return [{...task,id,title:'홍길동 · 스트랩 포함 여부 답변',kind:'reply_needed',detail:'개인 대화 원문'},
      {...task,id:second,title:'입금 확인 · 261229-123',kind:'payment_check',trade_id:'261229-123'}];
  };
  const d=await deskSnapshot(cfg,false,db);
  const [m]=planDesk(cfg,{},shift,now,d,snapshot,{});
  assert.ok(m.text.includes('/follow-ups?task='+id+'|홍길동 · 스트랩 포함 여부 답변>'));
  assert.ok(m.text.includes('/follow-ups?task='+second+'|홍길동 · 입금 확인'));
  assert.doesNotMatch(m.text,/chat:|개인 대화 원문/);
  const [bad]=planDesk(cfg,{},shift,now,{tasks:[{...task,id,title:'김고객 · <@U123> | <!channel> 010-1234-5678 확인'}],issues:[]},snapshot,{});
  assert.doesNotMatch(bad.text,/<@|<!|010-1234|channel>/);
});
test('카톡 자동 생성 건은 같은 방의 표시명과 문의 주제를 쓰며 같은 금액이나 방 이름으로 연결하지 않음',t=>{
  const base=mkdtempSync(join(tmpdir(),'follow-'));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  writeFileSync(join(base,'jobs.ndjson'),[
    {roomKey:task.room,customerName:'박고객'},{roomKey:'chat:543211',customerName:'다른고객'}
  ].map(v=>JSON.stringify(v)).join('\n'));
  const bridgeEnv=join(base,'bridge.json');writeFileSync(bridgeEnv,JSON.stringify({QUEUE_DIR:base}));
  const id='52f8da97-d365-4789-a88f-216f3a3ebf68';
  const e=signal(job('스트랩이 포함되나요? 010-1111-2222'),now,cfg.roster);
  assert.equal(e.p_title,'고객 답변 확인');
  const d={tasks:[{...task,id,title:e.p_title,detail:e.p_detail,kind:'reply_needed',origin:'channel'}],issues:[]};
  const [m]=planDesk({...cfg,bridgeEnv},{},shift,now,d,snapshot,{});
  assert.match(m.text,/박고객 · 스트랩 포함 여부 답변/);
  assert.doesNotMatch(m.text,/다른고객|010-|포함되나요/);
});
test('마감 때도 한 건마다 별도 링크, 대표 판단과 고장도 정확한 대상만 사용',()=>{
  const id='6a7a59e7-68c9-4820-a097-681211af5265', issue='cf447c30-9094-4756-91c7-63a35967ab14';
  const d={tasks:[{...task,id,title:'이고객 · 계산서 이메일 확인'}],issues:[{issue_id:issue,trade_id:'261230-002',stage:'고장 접수',due_date:'2026-12-30'}]};
  const st={},sent={}; const [m]=planDesk(cfg,st,shift,now,d,snapshot,sent);sent[m.id]=now;
  assert.ok(m.text.includes('?repair='+issue+'|'));
  const [last]=planDesk(cfg,st,shift,now+160*MIN,d,snapshot,sent);
  assert.ok(last.text.includes('?task='+id+'|이고객'));
  const [owner]=planDesk(cfg,{},shift,now,{tasks:[{...d.tasks[0],lane:'decision'}],issues:[]},snapshot,{});
  assert.equal(owner.recipient,'owner');assert.ok(owner.text.includes('?task='+id+'|'));
});

test('대량 배정과 마감 알림은 각 업무를 딱 한 번만 포함하고 실패한 묶음만 재시도',()=>{
  const st={shift:{key:shift.key}},sent={};
  const d={tasks:Array.from({length:90},(_,i)=>({...task,id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),
    room:'chat:'+(100000+i),title:'김예시 · 대여 일정 확인 후 답변',deadline:iso(20)})),issues:[]};
  const poll=n=>planDesk(cfg,st,shift,now+n*MIN,d,snapshot,sent);
  const ids=msgs=>msgs.flatMap(m=>Array.from(m.text.matchAll(/\?task=([^|]+)\|/g),m=>m[1])).sort();
  const all=d.tasks.map(t=>t.id).sort();
  const first=poll(0);assert.ok(first.length>1);assert.deepEqual(ids(first),all);
  for(const m of first){assert.ok(m.text.length<3900);sent[m.id]=now;}
  assert.deepEqual(poll(6),[]);
  const finals=poll(160);assert.deepEqual(ids(finals),all);
  for(const m of finals.slice(1))sent[m.id]=now+160*MIN;
  const retry=poll(161);assert.deepEqual(ids(retry),ids([finals[0]]));
  sent[retry[0].id]=now+161*MIN;assert.deepEqual(poll(162),[]);
});
