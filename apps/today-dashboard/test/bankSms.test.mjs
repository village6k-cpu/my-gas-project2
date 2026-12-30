import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

function setup() {
  const source=readFileSync(new URL('../components/BankSms.tsx', import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{
    compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}
  });
  const require=createRequire(import.meta.url), timers=new Map(), pending=[], exports={};
  const document={
    hidden:false,
    addEventListener(key, listener){this[key]=listener;},
    removeEventListener(key){delete this[key];}
  };
  const authFetch=(url, options)=>new Promise(resolve=>pending.push({url,options,resolve}));
  Function('exports','require','document','setTimeout','clearTimeout',compiled.outputText)(
    exports, name=>name==='@/lib/data/authFetch'?{authFetch}:require(name), document,
    (fn,delay)=>{timers.set(fn,delay);return fn;}, fn=>timers.delete(fn)
  );
  function fire(delay) {
    const timer=[...timers].find(([,ms])=>ms===delay);
    assert(timer); timers.delete(timer[0]);timer[0]();
  }
  return {...exports,pending,timers,document,fire};
}

test('문자 조회는 첫 화면부터 시작하고 연속 폴링은 겹치지 않으며 백그라운드·닫기·오류 시 이전 내역을 지운다',async()=>{
  const {watchBankSms,pending,document,timers,fire}=setup(), seen=[];
  const trade='270110-001', flush=()=>new Promise(resolve=>setImmediate(resolve));
  const stop=watchBankSms(trade,'',data=>seen.push(data));
  assert.equal(pending.length,1);
  assert.deepEqual(JSON.parse(pending[0].options.body),{action:'sms',trade,sender:''});
  assert.deepEqual([...timers.values()],[8000]);
  const good={ok:true,json:async()=>({trade,rows:[{amount:12000}]})};
  pending[0].resolve(good);await flush();
  assert.equal(seen.at(-1).snapshot.rows.length,1);
  fire(3000);
  document.hidden=true;document.visibilitychange();
  assert(pending[1].options.signal.aborted);
  pending[1].resolve(good);await flush();
  assert.deepEqual(seen.at(-1),{});assert.equal(timers.size,0);
  document.hidden=false;document.visibilitychange();
  pending[2].resolve({ok:false,status:503,json:async()=>({error:'연결 실패'})});await flush();
  assert.deepEqual(seen.at(-1),{error:'연결 실패'});
  fire(3000);
  stop(); assert(pending[3].options.signal.aborted);
  pending[3].resolve(good);await flush();
  assert(!document.visibilitychange);assert.equal(timers.size,0);
  assert.deepEqual(seen.at(-1),{error:'연결 실패'});
});

test('문자는 현장 참고용이며 다른 거래에 연결되거나 중복된 입금은 일치로 안내하지 않는다',()=>{
  const {SmsEvidence}=setup(), at='2026-12-30T04:20:00Z';
  const row={sender:'예약고객',amount:12000,at,received:at,named:true,stage:'sms',overlap:false};
  const show=rows=>renderToStaticMarkup(React.createElement(SmsEvidence,
    {data:{name:'예약고객',trade:'261230-001',balance:12000,checked:at,review:false,rows}}));
  const html=show([row]);
  assert.match(html,/13:20 입금/);assert.match(html,/12,000원/);assert.match(html,/이름·금액 일치/);
  assert.doesNotMatch(html,/완납|<button|반출 완료/);
  for(const variant of [{stage:'other'},{overlap:true},{named:false},{amount:10000}]){
    assert.doesNotMatch(show([{...row,...variant}]),/이름·금액 일치/);
  }
  assert.match(show([row,row]),/여러 건/);
  assert.match(show([]),/미입금을 판단하지 마세요/);
});

test('공급가액 마감은 실입금액과 잔액을 구분하고 미확정이면 재청구를 막는다',()=>{
  const {SmsEvidence}=setup();
  const data={name:'테스트고객',trade:'261230-001',balance:0,checked:'2026-12-30T04:20:00Z',review:false,rows:[],paidAmount:332000};
  const show=changes=>renderToStaticMarkup(React.createElement(SmsEvidence,{data:{...data,...changes}}));
  const invoice=show({supplyAdjustment:33200,vatRequested:true});
  assert.match(invoice,/부가세 33,200원/);assert.doesNotMatch(invoice,/정산 완료/);
  const vat=show({vatReceived:true,paidAmount:365200});
  assert.match(vat,/부가세 포함 365,200원 입금 확인/);
  const paid=show({supplyAdjustment:33200});
  for(const label of ['공급가액 정산 완료','원청구액 365,200원','실입금 332,000원','남은 금액 0원'])assert(paid.includes(label));
  assert(!paid.includes('일치하는 입금 문자가 없습니다'));
  const pending=show({supplyPending:true,balance:33200});
  assert.match(pending,/차액을 청구하지 마세요/);
  assert.doesNotMatch(pending,/정산 완료/);
  const early=show({balance:365200,paidAmount:0,rows:[{at:data.checked,received:data.checked,sender:data.name,amount:332000,named:true,stage:'sms',overlap:false}]});
  assert.match(early,/공급가액과 일치/);assert.doesNotMatch(early,/정산 완료/);
});
