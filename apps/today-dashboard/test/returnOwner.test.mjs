import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(file, mocks, globals={}) {
  const code = ts.transpileModule(fs.readFileSync(new URL("../"+file, import.meta.url),"utf8"), {
    compilerOptions:{module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
  }).outputText;
  const module = {exports:{}};
  vm.runInNewContext(code, { module, exports:module.exports, require:key=>mocks[key]??require(key), ...globals });
  return module.exports;
}
function render(me,manager=false,owner="one") {
  const card={me,manager,staff:{one:"첫직원",two:"다음직원",chief:"대표"},choices:["one","two"],
    events:owner?[{revision:2,previous_staff:"two",assigned_staff:owner,changed_by:"chief",
      changed_at:"2026-12-29T01:00:00Z",reason:"배터리 확인"}]:[]};
  let i=0;
  const {ReturnOwner}=load("components/ReturnOwner.tsx",{
    react:{...React,useState:v=>[i++===0?card:v,()=>{}]},
    "@/lib/supabase/client":{isSupabase:true},"./AuthGate":{},
  });
  return renderToStaticMarkup(React.createElement(ReturnOwner,{tradeId:"260101-001",expanded:true}));
}
test("반납 카드에 담당자·로그인 계정·인계 사유와 변경자가 함께 표시된다",()=>{
  const out=render("one");
  for(const word of ["반납 담당","첫직원","다음직원","로그인","인수인계","배터리 확인","대표"]) assert.ok(out.includes(word),word);
});
test("다른 직원은 인계할 수 없고 대표는 인계할 수 있다",()=>{
  assert.doesNotMatch(render("two"),/인수인계/);
  assert.match(render("chief",true),/인수인계/);
  assert.match(render("one",false,null),/내가 담당/);
});
test("직원 화면은 확인 대기·미등록·장애 중 가려지고, 고객용 경로는 열려 있다",()=>{
  function renderGate(path, state) {
    const {AuthGate}=load("components/AuthGate.tsx",{
      react:{...React,useState:initial=>[
        initial===null?{user:{id:"fixture"}}:initial===true?false:initial==="loading"?state:initial,
        ()=>{}
      ]},
      "next/navigation":{usePathname:()=>path},
      "@/lib/supabase/client":{isSupabase:true,supabase:{}},
    });
    return renderToStaticMarkup(React.createElement(AuthGate,{},"업무화면"));
  }
  for (const state of ["loading","denied","error"]) assert.doesNotMatch(renderGate("/",state),/업무화면/);
  assert.match(renderGate("/","denied"),/계정 변경/);
  assert.match(renderGate("/","error"),/다시 확인/);
  assert.match(renderGate("/","allowed"),/업무화면/);
  for (const path of ["/my","/guides","/guides/example"]) assert.match(renderGate(path,"denied"),/업무화면/);
  assert.doesNotMatch(renderGate("/my-staff","denied"),/업무화면/);
});
test("공용 기기에서 다른 계정으로 전환하면 캐시를 비우고 미전송 검수는 계정별로 구분한다",()=>{
  const storage=new Map([["count","pending"]]);let reloads=0;
  function tab(id){
    let fire;
    const module=load("lib/supabase/client.ts",{"@supabase/supabase-js":{
      createClient:()=>({auth:{onAuthStateChange:fn=>{fire=fn;}}})}},{
      process:{env:{NEXT_PUBLIC_SUPABASE_URL:"test",NEXT_PUBLIC_SUPABASE_ANON_KEY:"test"}},
      window:{location:{reload:()=>reloads++},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}}});
    fire("INITIAL_SESSION",{user:{id},access_token:"session"});
    return {...module,fire};
  }
  const first=tab("one");
  assert.equal(first.employeeStorageKey("count"),"count");
  assert.equal(first.employeeStorageKey("complete"),"complete:one");
  first.fire("SIGNED_IN",{user:{id:"two"},access_token:"other"});
  assert.equal(reloads,1);assert.equal(first.getCachedAccessToken(),null);
  const second=tab("two");
  assert.equal(second.employeeStorageKey("count"),"count:two");
  assert.equal(second.employeeStorageKey("complete"),"complete:two");
});
