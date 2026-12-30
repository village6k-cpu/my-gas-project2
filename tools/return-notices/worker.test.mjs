import assert from 'node:assert/strict';
import test from 'node:test';
import {mobile,processNotice} from './worker.mjs';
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
  const env={now,domain,mapper,code,
    async db(path,body,method) {
      if (path==='rpc/return_notice_snapshot') return seen;
      if (path==='rpc/claim_return_notice_variant') {
        assert.deepEqual(body.p_seen,seen);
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
      calls.push(req);
      return req.op==='send'?{receipt:'receipt'}:{result:'delivered'};
    }};
  return {row,job,seen,env,calls,run:()=>processNotice({...job},env)};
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
    broken.env.confirmedBalance=amount;
    await assert.rejects(broken.run(),/claim/);
    assert.equal(broken.calls.length,0);
  }
});
