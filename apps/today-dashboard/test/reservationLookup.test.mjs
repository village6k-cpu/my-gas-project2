import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';

const source=readFileSync(new URL('../app/api/follow-ups/reservations/route.ts',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const trade={trade_id:'261230-001',customer_name:'모의고객',customer_phone:'010-0000-1234',amount:22000,checkout_at:'2026-12-30T05:00:00Z'};
function lookup({actor=true,onDuty=true,manager=false,legacy=false,fail=false,issued=false}={}){
  const calls=[];
  const data={
    trades:[{...trade,issue_status:issued?'발행완료':''}],
    service_tasks:[{room:'chat:10001',trade_id:trade.trade_id,kind:'tax_invoice',phase:'working'},
      {room:'chat:10001',trade_id:trade.trade_id},{room:'chat:10002',trade_id:trade.trade_id},{room:'manual:internal'}],
    ai_follow_up_items:[{room_key:'chat:10001',customer_name:trade.customer_name},{room_key:'chat:10003',customer_name:trade.customer_name}],
    service_policy:[{settlement_cutover:'2026-12-29T00:00:00Z'}],service_legacy_settlements:legacy?[trade]:[],
  };
  const db={schema(){return db;},from(table){
    const chain={then(resolve){return resolve({data:data[table],error:fail?{message:'private'}:null});}};
    for(const method of ['select','not','neq','eq','in','ilike','order','like','gt','lte','or','limit']){
      chain[method]=(...args)=>{calls.push({method,table,args});return chain;};
    }
    return chain;
  }};
  const exports={};
  const modules={'next/server':{NextResponse:{json:(body,opts)=>({body,...opts})}},
    '@/lib/server/authCache':{getAuthedUser:async()=>actor?{id:'me'}:null},
    '@/lib/server/serviceAccess':{serviceAccess:async()=>({manager,onDuty})},
    '@/lib/server/inventoryAuditDb':{getInventoryAuditServiceClient:()=>db}};
  Function('exports','require',code)(exports,k=>modules[k]);
  return {calls,post:(mode,q='',id=trade.trade_id)=>exports.POST({json:async()=>({mode,q,trade:id})})};
}
test('예약 검색은 로그인과 근무 권한을 먼저 확인하고 다른 고객 정보를 반환하지 않는다',async()=>{
  for(const [args,status] of [[{actor:false},401],[{onDuty:false},403]]) {
    const api=lookup(args);
    for(const mode of ['bank','invoice','create','rooms']) assert.equal((await api.post(mode)).status,status);
    assert.equal(api.calls.length,0);
  }
  const result=await lookup({onDuty:false,manager:true}).post('invoice');
  assert.equal(result.body.bookings[0].last4,'1234');
  assert(!JSON.stringify(result).includes(trade.customer_phone));
  assert.equal(result.headers['Cache-Control'],'private, no-store');
});
test('예약 선택은 금액과 전화 끝자리, 이름을 검색하며 취소·이전 미정산 보호를 유지한다',async()=>{
  for(const [q,field] of [['22,000원','amount.eq.22000'],['1234','customer_phone.like.*1234'],['모의','customer_name.ilike.*모의*']]){
    const api=lookup();
    assert.equal((await api.post('bank',q)).body.bookings[0].id,trade.trade_id);
    assert(api.calls.some(c=>c.method==='or'&&c.args[0].includes(field)));
    assert(api.calls.some(c=>c.method==='not'&&c.args[2].includes('취소')));
    assert(api.calls.some(c=>c.method==='gt'&&c.args[0]==='return_at'));
  }
  assert.deepEqual((await lookup({legacy:true}).post('bank')).body.bookings,[]);
  assert.equal((await lookup().post('bank','%%*')).status,400);
});
test('연결된 카톡을 우선하고 중복·내부 주소를 제거하며 기존 요청과 발급 표시를 제공한다',async()=>{
  const api=lookup({issued:true});
  const {body}=await api.post('rooms');
  assert.deepEqual(body.rooms.map(r=>r.room),['chat:10001','chat:10002','chat:10003']);
  assert.equal(body.rooms[0].source,'trade');
  assert(body.registered && body.issued);
  assert.equal((await api.post('rooms','','bad')).status,400);
  const failed=await lookup({fail:true}).post('rooms');
  assert.equal(failed.status,503);assert(!JSON.stringify(failed).includes('private"'));
});
