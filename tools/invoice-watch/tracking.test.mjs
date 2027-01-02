import test from 'node:test';
import assert from 'node:assert/strict';
import {track,loadTracking,commitTracking,addTrackingAlerts} from './tracking.mjs';
import {plan} from './model.mjs';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const now='2027-01-02T05:15:00.000Z',a='261101-001',b='261102-002';
const req={key:'work',title:'대여',room:'r',first:now,latest:now,signals:[],ids:[a,b],amount:300,reviewed:true,closed:true};
const doc=(id,n=100)=>({key:id,amount:n,approval:'20261101-12345678-0000000'+id,state:304,nts:'SUC001'});
const inv=(r,proofs)=>({...r,verified:true,proofs});
const R=(pending=[],verified=[],excluded=[])=>({pending,verified,excluded,providerChecked:true});
const step=(old,r,c={})=>track(old,r,now,c);
test('memo, closed, held, missing source and restart retain obligations individually',()=>{
 const first=step(null,R([req,{...req,key:'rem',ids:[],signals:['e'],gap:true}]));
 const dir=mkdtempSync(join(tmpdir(),'followup-test-'));
 commitTracking(dir,first);const after=step(loadTracking(dir),R([{...req,ids:[b],ownerHold:true}]));
 assert.deepEqual(after.openIds,[a,b]);assert.equal(after.unlinked,1);
 assert.equal(after.records[b].status,'held');assert.equal(after.records[a].status,'missing');
 assert.equal(after.records[a].first,now);
 writeFileSync(join(dir,'proof-tracking.json'),'{}');assert.throws(()=>loadTracking(dir));
});
test('changed membership, unrelated approval and status only cannot clear an earlier trade',()=>{
 const t=step(null,R([req]));
 for(const p of [[],[{state:304}], [{...doc('1'),state:302}], [{...doc('1'),nts:'ERR'}],[doc('1',90)]]){
  assert.deepEqual(step(t,R([],[inv({...req,ids:[a],amount:100},p)])).openIds,[a,b]);
 }
 const next=step(t,R([],[inv({...req,ids:[a],amount:100},[doc('1')])]));
 assert.deepEqual(next.openIds,[b]);
 const again=step(next,R([{...req,ids:[a]}]));assert.deepEqual(again.openIds,[a,b]);
 assert.equal(again.records[a].lastProof[0],doc('1').approval);
});
test('shared approval requires a verified split and every part present',()=>{
 const p={source:'hometax',state:'verified',key:'hometax:20261231-12345678-11112222',verifiedAt:now,invoiceTotal:300,tradeAmounts:{[a]:100,[b]:200}};
 const parts=[a,b].map(id=>inv({...req,key:id,ids:[id],amount:p.tradeAmounts[id]},[{...p,amount:p.tradeAmounts[id]}]));
 const t=step(null,R([req]));
 assert.deepEqual(step(t,R([],parts)).openIds,[]);
 assert.deepEqual(step(t,R([],parts.slice(0,1))).openIds,[a,b]);
 parts[1].proofs[0].amount=201;
 assert.deepEqual(step(t,R([],parts)).openIds,[a,b]);
});
test('buyer conflict preempts approval, cannot silently dismiss or allow another issue',()=>{
 const r=R([],[inv({...req,ids:[a],amount:100},[doc('1')])]);
 const s=step(null,r,{holds:{[a]:{reason:'등록증 충돌',type:'conflict',amount:100,first:now}}});
 assert.deepEqual(s.openIds,[a]);addTrackingAlerts(r,s);assert.match(plan(r,now).summary,/등록증 충돌/);
 assert.equal(r.verified.length,0);assert.equal(r.pending.length,1);
});
test('one approval cannot clear distinct unsplit trades. explicit withdrawal remains separate',()=>{
 const rows=[a,b].map(id=>inv({...req,key:id,ids:[id],amount:100},[doc('1')]));
 assert.deepEqual(step(null,R([],rows)).openIds,[a,b]);
 const hold=step(null,R([req]));
 const ex=step(hold,R([],[],[{...req,ids:[a],reason:'불명'}]));
 assert.deepEqual(ex.openIds,[a,b]);
});
test('repeated sources count a trade once and negative documents do not silently close cases',()=>{
 const t=step(null,R([req,{...req,key:'copy'}]));assert.equal(t.openIds.length,2);
 assert.deepEqual(step(t,R([],[inv(req,[doc('1',400),doc('2',-100)])])).openIds,[a,b]);
});

import {execFileSync} from 'node:child_process';
import {checkedOriginals,controls,auditFlags} from './tracking.mjs';
test('originals use fresh line, customer and concurrent provider review even under an issue block',()=>{
 const h={tradeId:a,approval:'20261231-10261231-11112222',total:100,buyer:'id',verifiedAt:now,customer:'customer'};
 const c={readbacks:{[a]:h},holds:{[a]:{first:now,type:'manual',buyer:'id',amount:100,reason:'수동 발급'}}};
 const i={tradeId:a,amount:100,customerName:'customer',proofType:'세금계산서',issueStatus:'발행완료',buyer:{corpNum:'id'}};
 const results={_readbacks:{[a]:h.approval}};
 const row={...req,ids:[a],amount:100};
 const check=(lines,res=results)=>step(null,R([row]),{...c,originals:checkedOriginals(c,lines,res)});
 assert.equal(check([i]).confirmed,1);
 assert.equal(check([i],{}).confirmed,0);
 for(const lines of [[],[i,{...i,amount:110}],[{...i,buyer:{corpNum:'other'}}],[{...i,customerName:'changed'}]])
  assert.deepEqual(check(lines).openIds,[a]);
 assert.deepEqual([...auditFlags(null,c,[])].map(x=>x.trade_id),[a]);
});
test('unhyphenated provider number and HomeTax number share one claim',()=>{
 const p=doc('1'),single=inv({...req,ids:[a],amount:100},[{...p,approval:p.approval.replaceAll('-','')}]);
 assert.equal(step(null,R([],[single])).confirmed,1);
 const other=inv({...req,ids:[b],amount:100},[{source:'hometax',state:'verified',key:'hometax:'+p.approval,verifiedAt:now,amount:100}]);
 assert.deepEqual(step(null,R([],[single,other])).openIds,[a,b]);
});
test('missing journal or missing controls cannot silently reset tracking',()=>{
 const dir=mkdtempSync(join(tmpdir(),'tracker-'));
 writeFileSync(join(dir,'tracking-controls.json'),JSON.stringify({version:1,requireTracking:true,holds:{}}));
 assert.throws(()=>loadTracking(dir),/missing/);
 const next=mkdtempSync(join(tmpdir(),'tracker-'));
 commitTracking(next,step(null,R([req]),{requireTracking:true}));
 assert.throws(()=>controls(next),/missing/);
});
test('recipient guard rejects stale master, mismatched representative, held and already issued trades',()=>{
 execFileSync('python3',['-B','-c',`
import json,tempfile
from pathlib import Path
from provider import guard_recipient,Hold
with tempfile.TemporaryDirectory() as d:
 root=Path(d)
 buyer=dict(corpNum='1234567891',corpName='예시상호',email='a@example.org',ceoName='예시')
 record=dict(customer='예시',room='chat:1',evidence='registration',verifiedAt='2027-01-01',**buyer)
 rules=dict(version=1,holds={'261101-001':{}},bindings=[record])
 (root/'tracking-controls.json').write_text(json.dumps(rules))
 journal=dict(version=1,count=1,openIds=[],records={'261101-002':dict(key='261101-002',status='confirmed')})
 (root/'proof-tracking.json').write_text(json.dumps(journal))
 def check(tid='261101-003',who='예시',**changes):
     guard_recipient(root,tid,who,dict(buyer,**changes),'chat:1')
 check()
 for bad in [dict(tid='261101-001'),dict(tid='261101-002'),dict(ceoName='다른대표'),
             dict(corpNum='0000000000'),dict(email='b@example.org'),dict(who='다른고객')]:
     try:check(**bad)
     except Hold:continue
     raise AssertionError(bad)
 rules['blockedBuyerNumbers']=[buyer['corpNum']]
 (root/'tracking-controls.json').write_text(json.dumps(rules))
 try:check()
 except Hold:pass
 else:raise AssertionError('blocked recipient accepted')
`],{cwd:new URL('.',import.meta.url)});
});

test('a correction stays under review until the exact replacement approval is confirmed',()=>{
 const row={...req,key:'ledger:'+a,ids:[a],amount:100,waiting:true,reason:'수정발급 완료 · 국세청 전송 결과 대기'};
 const c={holds:{[a]:{first:now,amount:100,buyer:'after',type:'review',reason:row.reason,
   correction:{replacement:doc('2').approval}}}};
 const wait=step(null,R([row]),c);assert.equal(wait.records[a].status,'review');
 const good=inv({...row,waiting:false},[{...doc('2'),recipient:'after'}]);
 const complete=step(wait,R([],[good]),c);assert.equal(complete.confirmed,1);
 assert.equal(step(complete,R([row]),c).records[a].status,'conflict');
 for(const bad of [inv(row,[{...doc('1'),recipient:'after'}]),inv(row,[{...doc('2'),recipient:'before'}])]){
  assert.equal(step(wait,R([],[bad]),c).records[a].status,'conflict');
 }
 assert.equal(step(wait,R(),c).records[a].status,'conflict');
});
test('all three documents need matching tax, original, buyer, amounts and final NTS status',()=>{
 execFileSync('python3',['-B','-c',`
from provider import check_correction,Hold
from types import SimpleNamespace
svc=SimpleNamespace(seller='s',detail=lambda r:r)
t='261101-001'
rule=dict(before='a',after='b',date='20261101',customer='예시',amount=110,original='orig',reversal='rev',replacement='new')
job=dict(ids=[t],key='ledger:'+t,amount=110,item=dict(customerName='예시',buyer=dict(corpNum='b'),
  issueStatus='발행완료',proofType='세금계산서',amount=110,tradeId=t))
def make(k,b,n):
 return dict(ntsconfirmNum=k,invoiceeCorpNum=b,invoicerCorpNum='s',taxType='과세',purposeType='영수',
    writeDate='20261101',issueDT='20270102000000',ntssendErrCode='SUC001',stateCode=304,
    supplyCostTotal=100*n,taxTotal=10*n,invoicerMgtKey=k,**({} if k=='orig' else dict(modifyCode=1,orgNTSConfirmNum='orig')))
rows=[make('orig','a',1),make('rev','a',-1),make('new','b',1)]
def check(r):return check_correction(svc,job,rule,{t:r},{x['ntsconfirmNum']:x for x in r})
assert check(rows)['proofs'][0]['approval']=='new'
assert check([*rows[:2],dict(rows[2],stateCode=300)])['waiting']
for bad in [rows[1:],rows[:2],rows+[make('extra','a',-1)]]+[[*rows[:2],dict(rows[2],**k)] for k in
   [dict(invoiceeCorpNum='a'),dict(orgNTSConfirmNum='other'),dict(stateCode=305),dict(taxTotal=9,supplyCostTotal=101)]]:
 try:check(bad)
 except Hold:continue
 raise AssertionError('incomplete or altered chain')
`],{cwd:new URL('.',import.meta.url)});
});
