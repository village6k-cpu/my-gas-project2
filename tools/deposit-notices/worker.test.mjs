import test from 'node:test';
import assert from 'node:assert/strict';
import {journal,deliver,formatDeposit,run} from './worker.mjs';

const now=Date.parse('2026-12-30T12:44:00+09:00');
const seed=now-3600000;
const account='0000000000001';
const uuid='b9c0c2c0-a797-4d21-ac27-8877958ac071';
function row(change={}) {
  return {id:uuid,source_id:'0020:'+account+':test',amount:4321,source:'bank',status:'active',
    occurred_at:new Date(now-600000).toISOString(),sender:'가상고객',...change};
}
function setup() {
  const chat=[],db=journal(':memory:',seed);
  const client={user:'test-bot',history:async()=>chat,
    async post(text,block) {
      const ts=(now/1000+chat.length+0.01).toString();
      chat.push({user:this.user,text,ts,blocks:[{block_id:block,text:{text}}]});
      return ts;
    }};
  return {db,client,chat,env:{db,client,account,now,rows:async()=>[row()]}};
}

test('활성화 전 입금, 다른 계좌, 취소, 카드와 출금은 제외하고 계좌·잔액을 노출하지 않는다',async()=>{
  const f=setup();
  for(const patch of [{source:'toss'},{status:'cancelled'},{amount:-4321},{source_id:'0020:0000000000002:t'},
    {occurred_at:new Date(seed-1000).toISOString()}]) {
    f.env.rows=async()=>[row(patch)];
    await run(f.env);
  }
  assert.equal(f.chat.length,0);
  f.env.rows=async()=>[row({balance:'999998889',sender:'가상<@U123> 1234567890'})];
  await run(f.env);
  assert.equal(f.chat.length,1);
  assert.match(f.chat[0].text,/4,321원.*가상/);
  assert.match(f.chat[0].text,/12:34/);
  assert.doesNotMatch(f.chat[0].text,/1234567890|999998889|0000000000001|<@/);
});
test('기존 SMS속보와 중복 방지, 같은 금액의 별개 입금 보존',async()=>{
  const f=setup();
  f.chat.push({bot_id:'B0BA5HTH7U4',text:':moneybag: *입금 4,321원* — 가상고객\n2026-12-30 · SMS속보',ts:String((now-600000)/1000)});
  f.env.rows=async()=>[row(),row({id:uuid.slice(0,-1)+'2',source_id:'0020:'+account+':test2'})];
  await run(f.env); await run(f.env);
  assert.equal(f.chat.length,2);
  assert.match(f.chat[1].text,/계좌/);
});
test('Slack 응답이 유실되어도 이력으로 확인하고 동일 건을 재발송하지 않는다',async()=>{
  const f=setup();
  const original=f.client.post.bind(f.client);
  f.client.post=async(...args)=>{await original(...args);throw Error('timeout')};
  await assert.rejects(run(f.env));
  assert.equal((await run(f.env)).confirmed,1);
  assert.equal(f.chat.length,1);
});
test('채널 수신을 확인하기 전에는 성공 처리하지 않는다',async()=>{
  const f=setup();f.client.history=async()=>[];
  await assert.rejects(run(f.env));
  await assert.rejects(run(f.env));
  assert.equal(f.chat.length,1);
});
test('둘 이상의 실행이 겹쳐도 한 번만 발송한다',async()=>{
  const f=setup();
  await Promise.allSettled([run(f.env),run(f.env)]);
  assert.equal(f.chat.length,1);
  assert.equal(formatDeposit(row()).includes('4321 '),false);
});
test('명시적인 전송 거절은 다음 실행에서 재시도한다',async()=>{
  const f=setup(),post=f.client.post;
  f.client.post=async()=>{throw Object.assign(Error('rejected'),{rejected:true})};
  await assert.rejects(run(f.env));f.client.post=post;
  await run(f.env);
  assert.equal(f.chat.length,1);
});
test('SMS에 앞 7자만 들어온 입금은 같은 금액과 1분 이내일 때만 중복 제외한다',async()=>{
  for(const lag of [15,90]) {
    const f=setup();
    f.env.rows=async()=>[row({sender:'가나다라마바사아자'})];
    f.chat.push({bot_id:'B0BA5HTH7U4',text:':moneybag: *입금 4,321원* — 가나다라마바사\n2026-12-30 · SMS속보',ts:String((now-600000)/1000+lag)});
    const summary=await run(f.env);
    assert.equal(summary.sms,lag===15?1:0);
    assert.equal(f.chat.length,lag===15?1:2);
  }
});

test('수납 재시도는 Slack과 독립적이고 동기화 실패 시 다음 주기에 다시 확인',async()=>{
  const {retryBank}=await import('./worker.mjs');
  const db=journal(':memory:',now);
  try{
    let calls=0;
    const run=async()=>({success:true,enabled:true,matched:0,pending:++calls===1?1:0});
    await assert.rejects(retryBank(db,now,async()=>({success:true,enabled:false})));
    assert.equal((await retryBank(db,now,run)).pending,1);
    assert.equal((await retryBank(db,now+60000,run)).pending,0);
    await retryBank(db,now+120000,run);assert.equal(calls,2);
    await retryBank(db,now+360000,run);assert.equal(calls,3);
  }finally{db.close();}
});
