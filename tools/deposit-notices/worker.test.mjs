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

import {notifySMS,enableSMS,ledgerProof} from './worker.mjs';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const first=row({ending:'872333111'});
function incoming(receipt=first,change={}) {
  const at=Math.floor(Date.parse(receipt.occurred_at)/60000)*60000;
  return {at,received:at+8000,amount:receipt.amount,sender:receipt.sender,proof:ledgerProof(receipt),...change};
}
function live(){
  const f=setup();
  enableSMS(f.db,seed);
  f.env.rows=async()=>[first];
  f.client.verify=async()=>{};
  f.send=(list=[incoming()])=>notifySMS(f.env,{suffix:account.slice(-6),deposits:list});
  return f;
}

test('맥 문자 직후 은행 원장을 기다리지 않고 전송, 원장 수집·문자 재수집시 한 번만 표시',async()=>{
  const f=live();
  assert.equal(ledgerProof(first),createHash('sha256').update('12/30 12:34|4321|872333111').digest('hex'));
  const bank=f.env.rows;
  f.env.rows=()=>assert.fail('must not wait for ledger');
  assert.equal((await f.send()).confirmed,1);
  const text=f.chat[0].text;
  assert.match(text,/입금 4,321원 — 가상고객/);
  assert.match(text,/입금 문자/);
  assert.doesNotMatch(JSON.stringify(f.chat),/872333111|0000000000001/);
  f.env.rows=bank;
  await run(f.env);await run(f.env);await f.send();
  assert.equal(f.chat.length,1);
  assert.equal(f.db.prepare('select count(*) n from notice_links where receipt_id=?').get(first.id).n,1);
  assert.doesNotMatch(JSON.stringify(f.db.prepare('select * from notice_links').all()),/가상고객|872333111/);
});

test('원장 먼저 도착하고 나중에 다른 표기의 맥 문자가 오더라도 한 번',async()=>{
  const f=live();
  await run(f.env);await f.send([incoming(first,{sender:'다른표기'})]);
  assert.equal(f.chat.length,1);assert.match(f.chat[0].text,/사업자 계좌/);
});

test('같은 분에 같은 금액을 두 번 송금한 경우, 수집 순서가 뒤집혀도 두 건만 전송',async()=>{
  const f=live();
  const next={...first,id:uuid.slice(0,-1)+'3',ending:'872337432',occurred_at:new Date(now-599000).toISOString()};
  await f.send([incoming(next),incoming(),incoming()]);
  f.env.rows=async()=>[first,next];await run(f.env);await f.send([incoming(next)]);
  assert.equal(f.chat.length,2);
  assert.equal(new Set(f.chat.map(m=>m.blocks[0].block_id)).size,2);
});

test('맥 전송 응답이 유실되고 프로세스가 다시 시작되어도 원장 경로에서 기존 메시지를 찾는다',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'slack-proof-')),file=join(dir,'test.sqlite');
  const f=live();
  f.db.close();
  try {
    f.env.db=journal(file,seed);enableSMS(f.env.db,seed);
    const post=f.client.post.bind(f.client);
    f.client.post=async(...args)=>{await post(...args);throw Error('timeout')};
    await assert.rejects(f.send([incoming(first,{sender:'잘린이름'})]));
    f.env.db.close();f.env.db=journal(file,now);
    assert.equal(enableSMS(f.env.db,now),seed);
    assert.equal((await run(f.env)).confirmed,1);
    await f.send();
    assert.equal(f.chat.length,1);
  } finally {f.env.db.close();rmSync(dir,{recursive:true,force:true});}
});

test('맥과 원장 실행이 동시에 같은 입금을 잡아도 발송권은 하나',async()=>{
  const f=live();
  await Promise.allSettled([run(f.env),f.send(),f.send()]);
  await run(f.env);await f.send();assert.equal(f.chat.length,1);
});

test('아이폰 속보가 먼저 게시된 경우 맥·원장 모두 건너뜀',async()=>{
  const f=live();
  f.chat.push({bot_id:'B0BA5HTH7U4',text:'💰 *입금 4,321원* — 가상고객\nSMS속보',ts:String((now-598000)/1000)});
  assert.equal((await f.send()).sms,1);await run(f.env);assert.equal(f.chat.length,1);
});

test('이전 문자 소급 통지 및 다른 계좌·잘못된 입력은 차단',async()=>{
  const f=live();
  await assert.rejects(notifySMS(f.env,{suffix:'011111',deposits:[incoming()]}));
  await f.send([{...incoming(),amount:0},{...incoming(),received:now+1},{...incoming(),proof:'invalid'},
    {...incoming(),at:seed-60000,received:seed-1}]);
  const g=setup();enableSMS(g.db,now-1000);
  await notifySMS(g.env,{suffix:account.slice(-6),deposits:[incoming()]});
  assert.equal(f.chat.length+g.chat.length,0);
});

test('정산 채널의 기존 수신 기록으로 설치 시 대상 검증, 다른 봇은 전송 전 차단',async()=>{
  const {bindChannel}=await import('./worker.mjs');
  const f=live(), checks=[];
  await run(f.env);
  f.client.verify=async p=>checks.push(p);
  await bindChannel(f.db,f.client,now);
  assert.deepEqual(checks,[{checkName:false}]);
  f.client.user='different';
  await assert.rejects(f.send([incoming({...first,ending:'11333'})]),/channel/);
  assert.equal(f.chat.length,1);
});
test('슬랙에서 명시적으로 거절된 문자 알림을 은행 원장이 대신 전송한다',async()=>{
  const f=live(),post=f.client.post;
  f.client.post=async()=>{throw Object.assign(Error('rejected'),{rejected:true})};
  await assert.rejects(f.send());
  f.client.post=post;
  await run(f.env);await f.send();
  assert.equal(f.chat.length,1);
  assert.match(f.chat[0].text,/사업자 계좌/);
});
