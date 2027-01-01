import assert from 'node:assert/strict';
import test from 'node:test';
import {mobile,processNotice,processRevisit} from './worker.mjs';
import {channelAction} from './channel.mjs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
const require=createRequire(import.meta.url);
const dir=process.env.RETURN_BUILD || resolve(import.meta.dirname,'domain-build');
const domain=require(resolve(dir,'domain/fieldQuality.js'));
const mapper=require(resolve(dir,'data/mappers.js'));
const trade='261230-900', code='026120000001';
const now=Date.parse('2026-12-30T07:30:00+09:00');
const stamp=ms=>new Date(now-ms).toISOString();
function setup() {
  const job={trade_id:trade,revision:2,state:'queued',queued_at:stamp(120000),code};
  const item={schedule_id:'item',name:'삼각대',qty:2,actual_taken_qty:1,checkout_state:'taken'};
  const row={trade_id:trade,customer_name:'예시',customer_phone:'010-0000-4321',contract_status:'반납완료',
    return_done:true,return_done_at:stamp(120000),return_counts:{item:{good:1,lost:0,damaged:0}},
    deposit_status:'미입금',issue_status:'미발행',payment_warning:true};
  const seen={trade:row,items:[item],incident:false,revision:2};
  const calls=[];
  const bank={digest:'a'.repeat(64),count:12,start:'20261203',end:'20261230',checked:stamp(3000)};
  const env={now,domain,mapper,code,
    async db(path,body,method) {
      if (path==='rpc/return_notice_snapshot') return seen;
      if (path==='rpc/return_notice_payment_candidate') {
        assert.equal(body.p_id,trade);
        if(env.lookupFailed) throw Error('ledger');
        return env.candidate??env.confirmedBalance??null;
      }
      if (path==='rpc/claim_return_notice_variant') {
        assert.deepEqual(body.p_seen,seen);
        assert.equal(Boolean(body.p_payment_code),Boolean(body.p_bank));
        env.proof=body.p_bank;
        if(job.request_num) return null;
        Object.assign(job,{state:'sending',attempted_at:stamp(0),request_num:'VR1-'+trade});
        const balance=body.p_payment_code ? env.confirmedBalance??null : null;
        job.notice_balance=balance;
        if(balance!==null) job.code=body.p_payment_code;
        return {request:job.request_num,code:job.code,balance};
      }
      assert.equal(method,'PATCH');assert.match(path,/^return_notices\?/);
      Object.assign(job,body);
      return [job];
    },
    async provider(req) {
      if(req.op==='bank') {
        assert.deepEqual(req,{op:'bank'});
        env.lookups=(env.lookups||0)+1;
        if(env.bankFailed) throw Error('timeout');
        return bank;
      }
      calls.push(req);
      return req.op==='send'?{receipt:'receipt'}:{result:'delivered'};
    }};
  return {row,job,seen,env,bank,calls,run:()=>processNotice({...job},env)};
}
test('미입금·미발행도 실물 검수로 발송. 접수와 도착 구분',async()=>{
  const {run,calls,job}=setup();
  assert.equal(await run(),'accepted');assert(!job.delivered_at);
  assert.equal(await run(),'delivered');
  assert.deepEqual(calls.map(x=>x.op),['send','status']);
  assert.equal(calls[0].phone,'01000004321');
  assert.equal(calls[1].receipt,'receipt');
});
test('반납 취소, 수량 미확인, 파손, 분실, 수신번호 오류, 오래된 건과 미승인 양식은 발송 안 함',async()=>{
  for (const change of [
    f=>f.row.return_done=false,f=>f.row.contract_status='취소',f=>f.seen.incident=true,
    f=>f.row.return_counts={}, f=>f.row.return_counts.item.reportedMissing=1,
    f=>f.row.return_counts.item.damaged=1, f=>f.row.return_counts.item.lost=1,
    f=>f.row.customer_phone='01000000000', f=>f.env.code=null, f=>f.seen.revision=3,
    f=>f.job.queued_at=stamp(121*60000),f=>f.row.packing_manifest={phase:'draft',entries:[],counts:{}},
  ]) {
    const f=setup();change(f);assert.ok(['void','held','expired'].includes(await f.run()));
    assert.equal(f.calls.length,0);
  }
  assert.equal(mobile('010-0000-4321, 010-0000-1111'),'');
});
test('응답 유실 시 같은 요청번호로 조회만 하고 재전송하지 않는다',async()=>{
  const f=setup();
  f.env.provider=async req=>{f.calls.push(req);throw Error('connection');};
  await assert.rejects(f.run());
  assert.equal(await f.run(),'sending');
  assert.equal(f.calls[1].request,f.calls[0].request);
  assert.deepEqual(f.calls.map(x=>x.op),['send','status']);
  f.env.now+=25*3600000;
  assert.equal(await f.run(),'unknown');
});

test('잔액이 확인되면 반납·결제 안내 단 한 건을 보내고 선택한 양식과 금액으로만 대조한다',async()=>{
  for(const balance of [10000,3500,null]) {
    const f=setup();
    f.env.paymentCode='026120000002';
    f.env.confirmedBalance=balance;
    assert.equal(await f.run(),'accepted');
    assert.equal(await f.run(),'delivered');
    assert.deepEqual(f.calls.map(x=>x.op),['send','status']);
    assert.equal(f.job.reason,balance?'결제 안내 포함':null);
    for(const op of f.calls) {
      assert.equal(op.balance,balance);
      assert.equal(op.code,balance?f.env.paymentCode:code);
    }
  }
});
test('결제 양식 심사 중에는 반납만, 잘못된 잔액에는 결제 요청 금지',async()=>{
  const f=setup();
  f.env.confirmedBalance=10000;
  await f.run();
  assert.equal(f.calls[0].code,code);
  assert.equal(f.calls[0].balance,null);
  for(const amount of [0,-1,0.1,'2000']) {
    const broken=setup();
    broken.env.paymentCode='026120000002';
    broken.env.candidate=10000;
    broken.env.confirmedBalance=amount;
    await assert.rejects(broken.run(),/claim/);
    assert.equal(broken.calls.length,0);
  }
});

test('30분 후 최신 계좌 내역만 없으면 결제 안내 포함, 원장 확인 불가 시 반납만',async()=>{
  for (const change of [f=>f.env.lookupFailed=true,f=>f.env.bankFailed=true,f=>f.bank.checked=null,
    f=>f.bank.checked=stamp(180000),f=>f.bank.count=0,f=>f.bank.digest='invalid',
    f=>f.env.candidate=0]) {
    const f=setup();
    f.env.paymentCode='026120000002';
    f.env.confirmedBalance=10000;
    change(f);
    if(!f.env.lookupFailed && f.env.candidate!==0) {
      assert.equal(await f.run(),'queued');
      assert.equal(f.job.request_num,undefined);
      assert.equal(f.calls.length,0);
      f.env.now=now+28*60000;
    }
    assert.equal(await f.run(),'accepted');
    assert.equal(await f.run(),'delivered');
    assert.deepEqual(f.calls.map(c=>c.op),['send','status']);
    const include=!f.env.lookupFailed && f.env.candidate!==0 && f.bank.count>0 && f.bank.digest!=='invalid';
    assert.equal(f.calls[0].code,include ? f.env.paymentCode : code);
    assert.equal(f.calls[0].balance,include ? 10000 : null);
    if(include) assert.equal(f.env.proof.timeout,true);
    assert.ok((f.env.lookups||0)<=2);
  }
});
test('계좌 조회 중 입금·카드 승인이 들어오면 발송 직전 대조 결과를 따른다',async()=>{
  const f=setup();
  f.env.paymentCode='026120000002';
  f.env.candidate=3500;
  f.env.confirmedBalance=null;
  await f.run();
  assert.equal(f.env.lookups,1);
  assert.equal(f.calls[0].code,code);
  assert.equal(f.calls[0].balance,null);
});

test('30분 재조회 중 수납 후보가 생기면 반납만, 시간 경과 시 미결제 잔액 안내',async()=>{
  for(const next of ['입금','카드','미결제','반납취소','기한경과']) {
    const f=setup();
    f.env.paymentCode='026120000002';
    f.env.confirmedBalance=3500;
    f.bank.checked=null;
    assert.equal(await f.run(),'queued');
    assert.equal(f.calls.length,0);
    f.env.now=now+27*60000;
    assert.equal(await f.run(),'queued');
    assert.equal(Date.parse(f.job.next_at),now+28*60000);
    assert.equal(f.calls.length,0);
    f.env.now=now+28*60000;
    if(next==='반납취소') {
      f.row.return_done=false;
      assert.equal(await f.run(),'void');
      assert.equal(f.calls.length,0);
      continue;
    }
    if(['입금','카드'].includes(next)) f.env.candidate=0;
    if(next==='미결제') f.bank.checked=new Date(f.env.now).toISOString();
    if(next==='기한경과') f.env.now+=120000;
    assert.equal(await f.run(),'accepted');
    assert.equal(f.calls[0].balance,['미결제','기한경과'].includes(next)?3500:null);
    assert.equal(await f.run(),'delivered');
    assert.deepEqual(f.calls.map(x=>x.op),['send','status']);
  }
});

test('30분 직전엔 결제 요청을 보류하고 도달 시 재조회한다',async()=>{
  const f=setup();
  f.env.paymentCode='026120000002';
  f.env.confirmedBalance=10000;
  f.env.now=now+27*60000+35000;
  f.bank.checked=null;
  assert.equal(await f.run(),'queued');
  assert.equal(f.calls.length,0);
  assert.equal(Date.parse(f.job.next_at),now+28*60000);
  f.env.now+=60000;
  assert.equal(await f.run(),'accepted');
  assert.equal(f.env.proof.timeout,true);
  assert.equal(f.env.proof.digest,f.bank.digest);
  assert.equal(f.calls[0].balance,10000);
});

test('30분 재조회 후 새 입금이 보이거나 원장이 불명확하면 결제 요청 제외',async()=>{
  for(const state of ['수납','조회오류','완납','후불']) {
    const f=setup();f.env.paymentCode='026120000002';
    f.env.confirmedBalance=10000; f.env.bankFailed=true;
    assert.equal(await f.run(),'queued');
    f.env.now+=28*60000;
    if(state==='수납') {f.env.candidate=10000;f.env.confirmedBalance=null;}
    else if(state==='조회오류') f.env.lookupFailed=true;
    else f.env.candidate=0;
    assert.equal(await f.run(),'accepted');
    assert.equal(f.calls.length,1);
    assert.equal(f.calls[0].balance,null);
  }
});

test('one eligible return has one claimed send and status-only resolution after timeout',async()=>{
 const base={kind:'revisit',trade,code,request:'VO1-'+trade,phone:'01000004321',op:'send',until:'2027-01-31'};
 let next=null;
 const ops=[];
 const env={code,now,checked:now,db:async(path,data,method)=>{
   if(method==='PATCH') {
     assert.match(path,/state=eq.sending&trade_id=eq.261230-900/); return [data];
   }
   assert.equal(path,'rpc/next_return_offer_notice');
   return next;
 },provider:async job=>{ops.push(job.op); if(job.op==='send')throw Error('timeout'); return {result:'delivered'};}};
 assert.equal(await processRevisit(env),null);
 next={...base,request:'VR1-'+trade};
 await assert.rejects(processRevisit(env),/binding/);
 next=base;
 await assert.rejects(processRevisit({...env,code:null}),/binding/);
 await assert.rejects(processRevisit(env),/timeout/);
 next={...base,op:'status'};
 assert.equal(await processRevisit({...env,code:null}),'delivered');
 assert.deepEqual(ops,['send','status']);
});

test('definite failure alone becomes a channel task, blocks and uncertain receipts stay closed',async()=>{
 const job={kind:'revisit',trade,code,request:'VO1-'+trade,phone:'01000004321',op:'status',until:'2027-01-31'};
 for(const [result,want] of [['non_delivery','channel_ready'],['unknown','unknown'],['blocked','blocked'],['delivered','delivered']]) {
   let saved;
   const env={code,now,checked:now,db:async(path,data,method)=>{
     if(method==='PATCH'){saved=data;return [data];}
     return job;
   },provider:async()=>({result})};
   assert.equal(await processRevisit(env),want);
   assert.equal(saved.state,want);
   assert.equal(saved.route_reason,want==='channel_ready'?'delivery_failed':undefined);
 }
});

test('fallback releases the fixed message only after a unique verified room is claimed',async()=>{
 const id='12345678-1234-1234-1234-123456789012', room='chat:1234567';
 let locked=false;
 const row={dispatch_id:id,trade_id:trade,phone:'01000004321',customer_name:'가상대여',route_reason:'template_rejected',expires:'2027-01-31'};
 const db=async(path,data,method)=>{
  if(path==='rpc/claim_return_offer_channel'){
   assert.deepEqual(data,{p_dispatch:id,p_room:room});if(locked)return false;locked=true;return true;
  }
  if(method==='PATCH'){
   assert.ok(path.includes('state=eq.channel_sending&room_key=eq.chat%3A1234567'));
   return [{dispatch_id:id,...data}];
  }
  return locked?[]:[row];
 };
 assert.equal((await channelAction(db,['inspect',id])).body,undefined);
 await assert.rejects(channelAction(db,['claim',id,room]),/review/);
 await assert.rejects(channelAction(db,['claim',id,'preview:bad','verified-customer-chat']),/review/);
 const r=await channelAction(db,['claim',id,room,'verified-customer-chat']);
 assert.equal(r.claimed,true);
 assert.match(r.body,/^\(광고\).*빌리지/);
 assert.match(r.body,/무료 수신거부/);
 assert.match(r.body,/2027-01-31/);
 assert.ok(!r.body.includes(row.phone)&&!r.body.includes(row.customer_name));
 assert.equal((await channelAction(db,['claim',id,room,'verified-customer-chat'])).body,undefined);
 assert.equal((await channelAction(db,['sent',id,room])).state,'channel_delivered');
});
