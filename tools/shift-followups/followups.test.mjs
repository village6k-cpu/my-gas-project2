import test from 'node:test';
import assert from 'node:assert/strict';
import {DAY,MIN,shiftAt,local,nextShift,parseNote,evaluate,plan} from './policy.mjs';
import {store,dispatch,needsRefresh} from './run.mjs';
import {snapshot} from './sources.mjs';

const cfg={roster:[
  {days:[1,2,3],start:7,end:10,person:'jang'},
  {days:[1,2,3],start:18,end:21,person:'jang'},
  {days:[5,6,0],start:7,end:12,person:'lee'}],
  dashboard:'https://example.invalid',people:{jang:{name:'직원가',actor:'aa'},lee:{name:'직원나',actor:'bb'},owner:{name:'대표'}},approved:{}};
const T=s=>Date.parse('2026-12-'+s+':00+09:00');
const start=T('29T07:00'), end=T('29T10:00');
const trade=(n=1,delta=DAY)=>({trade_id:'261201-'+String(n).padStart(3,'0'),contract_status:'예약',return_at:new Date(start-delta).toISOString(),return_done:false,deposit_status:'입금완료',amount:10000});
const source=(...trades)=>({trades,money:new Map(),actors:new Map(),blocked:new Set(),reviewed:new Set()});
const empty=()=>({cases:{},cutoff:start-7*DAY});
function harness(...trades) {
  const state=empty(),snap=source(...trades),sent={};
  const poll=(at,ack=true)=>{
    const out=plan(state,snap,cfg,at,sent);
    if (ack) for (const m of out) sent[m.id]=at;
    return out;
  };
  return {state,snap,sent,poll,kinds:at=>poll(at).map(v=>v.kind)};
}
test('세 근무 구간의 모든 요일과 경계, 목요일 공백, 한국 시각',()=>{
  for (let day=21;day<=27;day++) {
    for(let i=0;i<1440;i++) {
      const ms=T(day+'T00:00')+i*MIN;
      const expected=day<=23 && (i>=420&&i<600||i>=1080&&i<1260)?'jang':day>=25&&i>=420&&i<720?'lee':null;
      assert.equal(shiftAt(ms,cfg.roster)?.person??null,expected);
    }
  }
  assert.equal(local(nextShift(T('23T21:00'),cfg.roster).from),'2026-12-25 07:00');
  assert.equal(shiftAt(end,cfg.roster,15*MIN).person,'jang');
});
test('기존 메모 보존, 다음 해, 과거·불가능한 날짜·무기한 연기 거부',()=>{
  assert.equal(parseNote('메모\n후속 12/30 7:05 부재 재통화',start).at,T('30T07:05'));
  assert.equal(local(parseNote('후속 1/1 11:20 약속 확인',start).at),'2027-01-01 11:20');
  for(const n of ['후속 12/29 07:00 과거','후속 12/32 00:00 부재','후속 01/31 12:00 누락','후속 12/30 24:00 입금','후속 12/30 11:00'])
    assert.ok(parseNote(n,start).invalid);
  assert.equal(parseNote('확인 완료',start).at,undefined);
});
test('신규 우선, 기존 미마감 3건만, 불완전한 기록을 고객 미반납으로 단정하지 않음',()=>{
  const h=harness(...Array.from({length:9},(_,i)=>trade(i+2,(10+i)*DAY)),trade());
  const [m]=h.poll(start);
  assert.equal(m.ids.length,4);
  assert.deepEqual(h.state.shift.old,['261201-002','261201-003','261201-004']);
  assert.ok(m.text.includes('반출·반납 기록 대조') && m.text.includes('고객 연락 금지'));
  assert.equal(Object.keys(h.state.cases).length,4);
  assert.deepEqual(h.kinds(start+5*MIN),[]);
  h.snap.trades[0].return_done=true;
  assert.equal(h.poll(start+30*MIN)[0].ids.length,3);
  assert.equal(h.poll(T('29T18:00'))[0].ids.length,4);
});
test('출근, 30분 후, 퇴근 30분 전, 종료 보고 한 번씩만',()=>{
  const h=harness(trade());
  assert.deepEqual(h.kinds(start),['start']);
  assert.deepEqual(h.kinds(start+29*MIN),[]);
  assert.deepEqual(h.kinds(start+30*MIN),['reminder']);
  assert.deepEqual(h.kinds(start+31*MIN),[]);
  assert.deepEqual(h.kinds(end-30*MIN),['close']);
  assert.deepEqual(h.kinds(end-29*MIN),[]);
  const [report]=h.poll(end);assert.equal(report.kind,'report');assert.equal(report.recipient,'owner');
  assert.deepEqual(h.kinds(end+MIN),[]);
});
test('조치 시각 변경, 재배정, 실제 반납 후 자동 해제',()=>{
  const t=trade(),h=harness(t);
  h.poll(start);
  t.note_checkin='후속 12/29 08:30 반납 약속';
  assert.deepEqual(h.kinds(start+30*MIN),[]);
  assert.deepEqual(h.kinds(T('29T08:29')),[]);
  assert.deepEqual(h.kinds(T('29T08:30')),['due']);
  assert.deepEqual(h.kinds(T('29T08:31')),[]);
  t.return_done=true;
  assert.deepEqual(h.kinds(end-30*MIN),[]);
  assert.deepEqual(h.kinds(end),[]);
  assert.equal(Object.keys(h.state.cases).length,0);
});
test('휴무일 기한은 다음 근무자가 대행하고 검수 담당자는 유지',()=>{
  const t=trade(), h=harness(t);h.snap.actors.set(t.trade_id,'jang');
  t.return_at=new Date(T('22T18:00')).toISOString();
  h.poll(T('23T18:00'));
  t.note_checkin='후속 12/24 10:00 약속 확인';
  assert.deepEqual(h.kinds(T('23T20:00')),[]);
  assert.deepEqual(h.kinds(T('24T10:00')),[]);
  const [m]=h.poll(T('25T07:00'));assert.equal(m.recipient,'lee');
  assert.ok(m.text.includes('담당 직원가 / 대행'));
  assert.equal(h.state.cases[t.trade_id].owner,'jang');
});
test('대표 확인 요청만 한 번 보고하고 일반 미조치로 중복 보고하지 않음',()=>{
  const t=trade(),h=harness(t);h.poll(start);
  t.note_checkin='대표확인 배상 금액 판단';
  assert.deepEqual(h.kinds(start+MIN),['help']);
  assert.deepEqual(h.kinds(start+30*MIN),[]);
  assert.deepEqual(h.kinds(end),[]);
  assert.deepEqual(h.kinds(T('29T18:00')),[]);
  t.note_checkin+='\n후속 12/29 19:00 재확인 약속';
  assert.deepEqual(h.kinds(T('29T18:05')),[]);
  assert.deepEqual(h.kinds(T('29T19:00')),['due']);
});
test('부적절한 후속 메모는 실제 처리로 보지 않고 수정 기회 제공',()=>{
  const t=trade(),h=harness(t);h.poll(start);
  t.note_checkin='후속 날짜 미정';
  assert.deepEqual(h.kinds(start+5*MIN),['invalid']);
  assert.deepEqual(h.kinds(start+6*MIN),[]);
  assert.deepEqual(h.kinds(end),['report']);
});
test('퇴근 직전 또는 실패한 최초 DM은 대표 미조치 보고에서 제외',()=>{
  const h=harness(trade());h.poll(start,false);
  assert.deepEqual(h.kinds(start+30*MIN),[]);
  assert.deepEqual(h.kinds(end),[]);
  const late=harness(trade());late.poll(end-10*MIN);assert.deepEqual(late.kinds(end),[]);
});
test('취소, 미래, 연장 및 정상 마감은 제외. 파손과 부분입금은 별개로 유지',()=>{
  const t=trade(),h=harness(t);
  t.contract_status='취소';assert.deepEqual(h.kinds(start),[]);
  t.contract_status='예약';t.return_at=new Date(start+DAY).toISOString();assert.deepEqual(h.kinds(start),[]);
  t.return_at=new Date(start-DAY).toISOString();t.return_done=true;assert.deepEqual(h.kinds(start),[]);
  t.packed={k:{lost:1,damaged:2}};t.deposit_status='부분입금';
  const m=h.poll(start+MIN)[0];assert.match(m.text,/파손 2개.*분실 1개.*정산 대조/);
  h.snap.reviewed.add(t.trade_id);assert.match(h.poll(start+31*MIN)[0].text,/정산 대조/);
  t.deposit_status='입금완료';assert.deepEqual(h.kinds(end),[]);
});
test('검증되지 않은 미수액·불일치·미배분·오래된 원장·정산 완료',()=>{
  const t={...trade(),return_done:true,deposit_status:'부분입금'};
  const a={balance:3500,review_required:false,needs_projection:false,observed_at:new Date(start).toISOString(),status:'부분입금',billed_amount:10000,contract_status:'반납완료'};
  const calc=(v,blocked=false,approved=3500)=>evaluate(t,v,blocked,false,approved,start);
  assert.equal(calc(a).amount,3500);
  for(const v of [{review_required:true},{needs_projection:true},{billed_amount:4000},{status:'미입금'},{observed_at:new Date(start-2*DAY).toISOString()}])
    assert.equal(calc({...a,...v}).amount,null);
  assert.equal(calc(a,true).amount,null);assert.equal(calc(a,false,10000).amount,null);
  assert.equal(calc({...a,balance:0,status:'입금완료'}),null);
});
test('원장 재조회에서 누락·취소되면 과거 대기나 재알림 제거',()=>{
  const t=trade(),h=harness(t);h.poll(start);t.note_checkin='후속 12/30 08:00 통화 대기';h.poll(start+MIN);
  h.snap.trades=[];assert.deepEqual(h.kinds(T('30T08:00')),[]);assert.deepEqual(h.state.cases,{});
});
test('실발송 대신 모의 DM으로 재시작·시간 초과 후 수신함 대조, 중복 재전송 방지',async()=>{
  const log=store(':memory:'),h=harness(trade());let calls=0, text='';
  const events=h.poll(start,false);h.state.to=end;log.save(h.state,events,start);
  const fake={verify:async()=>{},channel:async()=> 'D1',post:async(id,v)=>{calls++;text=v;throw Error('timeout');},
    lookup:async(id,marker)=>text.includes(marker)?'123.45':undefined};
  await assert.rejects(dispatch(log,fake,h.state,start,()=>start),/timeout/);
  await dispatch(log,fake,log.get(),start+MIN,()=>start+MIN);
  await dispatch(log,fake,log.get(),start+2*MIN,()=>start+2*MIN);
  assert.equal(calls,1);assert.equal(log.pending().length,0);
  assert.equal(log.sent()[events[0].id],start);
  const state={...log.get(),lastPoll:start+29*MIN};
  assert.ok(needsRefresh(state,shiftAt(start,cfg.roster),start+30*MIN,log));log.close();
});
test('운영 조회 오류 시 미조치 판정 금지, 조회 실패 전파',async()=>{
  await assert.rejects(snapshot(cfg,empty(),start,async()=>{throw Error('offline');}),/offline/);
});
test('마감이 확인된 건은 발송 거부 후 재시도하지 않음',async()=>{
  const t=trade(),log=store(':memory:'),h=harness(t);
  const m=h.poll(start,false);h.state.to=end;log.save(h.state,m,start);
  let calls=0;
  const slack={channel:async()=>'D1',post:async()=>{calls++;throw Object.assign(Error('rate'),{rejected:true});}};
  await assert.rejects(dispatch(log,slack,h.state,start,()=>start),/rate/);
  t.return_done=true;h.poll(start+MIN);await dispatch(log,slack,h.state,start+MIN,()=>start+MIN);
  assert.equal(calls,1);assert.equal(log.pending().length,0);log.close();
});
test('알림은 근무 중에만 전송하고 빈 목록이나 정상 완료는 보고하지 않음',async()=>{
  assert.deepEqual(harness().kinds(start),[]);
  const t=trade(),log=store(':memory:'),h=harness(t);
  const m=h.poll(start,false);h.state.to=end;log.save(h.state,m,start);
  await dispatch(log,{channel:async()=>'D1',post:async()=>assert.fail()},h.state,end-1,()=>end);
  assert.equal(log.pending().length,0);log.close();
});
test('후속 약속이 마침 퇴근 시각이면 대표에게 누락으로 보고하지 않고 다음 출근에 배정',()=>{
  const t=trade(),h=harness(t);
  h.poll(start);t.note_checkin='후속 12/29 10:00 반납 재확인';
  h.poll(start+MIN);
  assert.deepEqual(h.kinds(end),[]);
  assert.deepEqual(h.kinds(T('29T18:00')),['start']);
});
test('원장 항목이 여러 개여도 동일 거래를 한 번 배정하고 새 근거가 생기면 승인 종결을 재검토',()=>{
  const t=trade(),h=harness(t);
  t.deposit_status='미입금';t.return_counts={a:{reportedMissing:1}};
  assert.deepEqual(h.poll(start)[0].ids,[t.trade_id]);
  h.state.cases[t.trade_id].closed={at:start,reason:'대표 확인'};
  assert.deepEqual(h.kinds(start+30*MIN),[]);
  t.return_counts.a.lost=1;
  assert.deepEqual(h.kinds(T('29T18:00')),['start']);
});
test('대표 판단 대기 건의 직접 언급과 전화번호를 Slack에 그대로 노출하지 않음',()=>{
  const t=trade();t.note_checkin='대표확인 <@U1234> 010-3333-4444 판단';
  const m=harness(t).poll(start)[0];
  assert.equal(m.recipient,'owner');
  assert.doesNotMatch(m.text,/<@U1234>|010-3333-4444/);
});
test('재확인 기한이 잡힌 과거 건은 과거 미마감 3건 제한과 별도로 우선 배정',()=>{
  const h=harness(...Array.from({length:6},(_,i)=>trade(i+1,(10+i)*DAY)));
  h.poll(start);
  h.snap.trades[0].note_checkin='후속 12/29 17:00 내부 대조';
  h.poll(start+MIN);
  const [m]=h.poll(T('29T18:00'));
  assert.equal(m.ids.length,4);assert.equal(m.ids[0],h.snap.trades[0].trade_id);
  assert.equal(h.state.shift.old.length,3);
});
test('근무 도중 기한이 된 건은 기존 대상에게 신규 DM을 중복 발송하지 않음',()=>{
  const h=harness(trade());
  h.poll(start);h.snap.trades.push(trade(2));
  const [second]=h.poll(start+MIN);
  assert.deepEqual(second.ids,['261201-002']);
  assert.deepEqual(h.kinds(start+2*MIN),[]);
});
const paymentCutover=start-60*MIN;
function afterCutover(t, config={}) {
  const localCfg={...cfg,settlements:{after:paymentCutover,ownerTrades:{},...config}};
  const snap=source(t);
  const state=empty();
  return {state,server:snap,run:(at)=>plan(state,snap,localCfg,at,{})};
}
test('기준 시각까지 정산만 남은 거래는 출근·재알림·대표 보고에서 제외',()=>{
  for (const due of [paymentCutover-1,paymentCutover]) {
    const t={...trade(),return_at:new Date(due).toISOString(),return_done:true,deposit_status:'부분입금',payment_warning:true};
    const h=afterCutover(t);
    h.server.money.set(t.trade_id,{balance:3500,status:'부분입금'});
    for (const at of [start,start+30*MIN,end-30*MIN,end]) assert.deepEqual(h.run(at),[]);
    assert.deepEqual(h.state.cases,{});
  }
});
test('기존 미정산과 반납·파손이 겹치면 실물 확인만 배정하고 원장 잔액 변경으로 재개하지 않음',()=>{
  const t={...trade(),deposit_status:'미입금',return_counts:{a:{damaged:1}}};
  const h=afterCutover(t);
  const [m]=h.run(start);
  assert.match(m.text,/반출·반납 기록 대조/);
  assert.match(m.text,/파손 1개/);
  assert.doesNotMatch(m.text,/입금|미수|정산|수납|배상/);
  const c=h.state.cases[t.trade_id];assert.equal(c.check,false);
  h.server.money.set(t.trade_id,{balance:20000});
  h.run(start+MIN);assert.equal(c.signature,h.state.cases[t.trade_id].signature);
  t.return_done=true;t.return_counts={};
  assert.deepEqual(h.run(start+2*MIN),[]);assert.deepEqual(h.state.cases,{});
});
test('기준 이후 처음 반납 기한이 지난 미정산은 배정하고 기존 거래 연장분은 제외',()=>{
  const t={...trade(),return_done:true,deposit_status:'미입금',return_at:new Date(paymentCutover+1).toISOString()};
  assert.match(afterCutover(t).run(start)[0].text,/정산 대조/);
  assert.deepEqual(afterCutover(t,{ownerTrades:{[t.trade_id]:true}}).run(start),[]);
});
test('첫 검수자가 담당, 없으면 첫 배정자가 맡고 검수 이력이 확인되면 갱신',()=>{
  const t=trade(),h=harness(t);h.poll(start);
  assert.equal(h.state.cases[t.trade_id].owner,'jang');
  h.snap.actors.set(t.trade_id,'lee');h.poll(start+MIN);
  assert.equal(h.state.cases[t.trade_id].owner,'lee');
  h.snap.actors.clear();h.poll(start+2*MIN);
  assert.equal(h.state.cases[t.trade_id].owner,'lee');
});
test('Slack은 최초 검수자 대신 확정된 인계 이력의 최신 담당자를 표시한다',async()=>{
  const t=trade();
  const registered={...cfg,settlements:{after:start,ownerTrades:{}}};
  const state=empty();
  const snap=await snapshot(registered,state,start,async (table,columns,order)=>{
    if (table==='trades') return [t];
    if (table==='payment_account_balances') return [{trade_id:t.trade_id,balance:0}];
    if (table==='return_ownership') {
      assert.equal(order,'trade_id,revision.desc');
      return [{trade_id:t.trade_id,revision:2,assigned_staff:'lee'},{trade_id:t.trade_id,revision:1,assigned_staff:'jang'}];
    }
    return [];
  });
  const [m]=plan(state,snap,registered,start,{});
  assert.match(m.text,/담당 직원나 \/ 대행/);
  assert.equal(m.recipient,'jang');
  assert.equal(state.cases[t.trade_id].owner,'lee');
});
