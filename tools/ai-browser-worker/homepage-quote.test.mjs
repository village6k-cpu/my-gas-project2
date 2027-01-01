import test from 'node:test';
import assert from 'node:assert/strict';
import {createImmutableKakaoRoomSnapshot, applyPreparedKakaoDecision, executeVillageReadOnlyLookup,
  verifyCartReferral,quoteFailureStage} from './worker.mjs';
import {automaticQuoteRequest} from './verified-pricing.mjs';
const phone='01000000000';
const cart={source:'catalog',customer_name:'테스트',phone,discount_type:'학생',
  start_date:'2030-01-09',start_time:'00:00',end_date:'2030-01-12',end_time:'02:30',
  items:['석자/넉자 플로피','석자/넉자 디퓨젼','석자/넉자 그리드'].map(name=>({name,quantity:2}))};
const decision={customer:{name:'테스트',phone},price_quote:cart};
const job={id:'test',roomKey:'test-chat',roomRevision:1};
async function lookup(quote,second=5000){
 const reads=[];
 const config={gasApiUrl:'https://example.invalid',sheetApiKey:'test',fetchImpl:async u=>{
   const url=new URL(u);
   if(url.pathname.includes('gviz'))return Response.json({status:'ok',table:{rows:[]}});
   const q=url.searchParams.get('query');
   reads.push(q);
   const price=q==='넉자 그리드'?second:5000;
   return Response.json({success:true,results:price===null?[]:[{data:[q,'','','','','',price]}]});
 }};
 const verification=await executeVillageReadOnlyLookup(config,{kind:'quote',quote});
 return {verification,reads};
}
test('homepage options use one live price per SKU and preserve separate quantity lines through PDF request',async()=>{
 const {verification:v,reads}=await lookup(cart);
 assert.equal(v.complete,true);
 assert.equal(reads.filter(n=>n==='넉자 그리드').length,1);
 const req=automaticQuoteRequest({decision,verification:v,job});
 assert.equal(req.expectedTotal,55440);
 assert.deepEqual(req.manualData.items.map(x=>[x.품목,x.수량,x.단가]),cart.items.map(x=>[x.name,2,5000]));
 const combined=await lookup({...cart,items:[{name:'석자/넉자 디퓨젼, 그리드',quantity:2}]});
 assert.equal(combined.verification.totalVatIncluded,18480);
});
test('incomplete, conflicting or differently priced options cannot reach a document',async()=>{
 for(const price of [null,'','5,50',0,6000]){
  const {verification}=await lookup(cart,price);
  assert.equal(verification.complete,false);
  assert.throws(()=>automaticQuoteRequest({decision,verification,job}));
 }
});
test('the previous homepage referral is neither granted nor dropped by a short revision',async()=>{
 const {verification:v}=await lookup(cart);
 const snapshot={navigation:{conversation_evidence:{messages:[
   {text:'[홈페이지 대여 문의] 2030-01-08 23:30 반납 2030-01-12 02:30 소개 5% 연락처 '+phone},
   {text:'[지난 구성 재대여 문의]'},{text:'최종 견적서 부탁드려요'}
 ]}}};
 assert.equal(verifyCartReferral(decision,v,snapshot).complete,false);
 assert.equal(verifyCartReferral({...decision,price_quote:{...cart,phone:'01011112222'}},v,snapshot).complete,true);
 v.calculations[0].payment.referralRate=5;
 assert.equal(verifyCartReferral(decision,v,snapshot).complete,true);
});
const navigation=(message)=>({status:'captured',conversation_evidence:{title:'방',hint_matched:true,capture_integrity:{ok:true},
  messages:message?[{role:'customer',text:message}]:[]}});
async function recheck(reads){
 let attempts=0,sends=0;
 const snapshot=createImmutableKakaoRoomSnapshot({job,navigationContext:navigation('최종 견적서 부탁합니다')});
 const result=await applyPreparedKakaoDecision({config:{openTargetChat:true},job,prepared:{status:'ai_prepared',snapshot,decision},
   dependencies:{openTargetChat:async()=>navigation(reads[attempts++]),closeNavigation:async()=>({}),
   sendReply:async()=>{sends++;return {sent:true}}}});
 return [attempts,sends,result.autoReplyResult.quoteReadback];
}
test('only a transient blank capture gets one more read and a changed message blocks a send',async()=>{
 assert.deepEqual(await recheck(['','최종 견적서 부탁합니다']),[2,1,undefined]);
 assert.deepEqual(await recheck(['','']),[2,0,'capture_incomplete']);
 assert.deepEqual(await recheck(['취소합니다','최종 견적서 부탁합니다']),[1,0,'conversation_changed']);
});
test('retain only safe stage codes in the diagnostic',()=>{
 assert.equal(quoteFailureStage({error:'quote_journal_access'}),'journal');
 assert.equal(quoteFailureStage({stage:'receipt'}),'receipt');
 assert.equal(quoteFailureStage({status:'QUEUED'}),'pending');
 assert.equal(quoteFailureStage({error:'sensitive'}),'unverified');
});
import {quoteIsUnrelatedFollowup} from './worker.mjs';
test('a return message or thanks cannot revive an old quote, explicit requests still qualify',()=>{
 const stale=latest_customer_message_cluster=>quoteIsUnrelatedFollowup({latest_customer_message_cluster,follow_up_items:[{type:'quote_send'}]});
 assert.equal(stale('감사합니다! 1/5에 뵙겠습니다.'),true);
 assert.equal(stale('장비 반납 완료입니다!'),true);
 assert.equal(stale('감사합니다! 견적서 부탁드려요'),false);
 assert.equal(stale('반납했어요. 금액 보내주세요'),false);
});
