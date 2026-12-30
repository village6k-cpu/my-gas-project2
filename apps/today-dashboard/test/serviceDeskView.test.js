const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

function load(file, mocks) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, "..", file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, require: id => mocks[id] ?? require(id) });
  return module.exports;
}
const incident = load("components/IncidentView.tsx", {
  "@/components/ViewHeader":{}, "@/components/icons":{}, "@/lib/data/authFetch":{},
});
const { groupCards, DeskList, deskRows } = load("components/ServiceDesk.tsx", {
  "./IncidentView":incident, "./ViewHeader": {}, "./FieldQuality": {FieldQuality:()=>React.createElement("button",null,"고장 기록")}, "./BookingPicker": {}, "./BankCheck": {BankCheck:()=>null}, "./icons": { ChevronRight: () => null }, "@/lib/data/authFetch": {},
});

function job(id, props = {}) {
  return { id, title: "업무 " + id, phase: "ready", kind: "schedule_check", origin: "work",
    due: "2026-12-29T09:00:00+09:00", detail: "첫 화면에서 숨길 처리 내역", ...props };
}
const list = [
  {room: "operations:1", steps: [job(1, {priority:"p0"})]},
  {room: "chat:222222", steps: [job(2,{old:true}), job(3,{priority:"urgent", title:"견적서 전송"})]},
  {room: "chat:333333", steps: [job(4,{old:true,kind:"tax_invoice"})]},
  {room: "accessory-photo:123", steps: [job(5,{old:true})]},
  {room: "chat:444444", steps: [job(6,{old:true,at:"2026-12-29T08:00:00+09:00"})]},
  {room: "manual:7", steps: [job(7,{origin:"manual"})]},
];
test("근무 화면은 최근 고객 요청을 먼저 보여 주고 같은 방의 원본과 업무 수를 보존한다", () => {
  const {main, checks} = groupCards(list,true);
  assert.equal(main[0].steps[0].id, 3);
  assert.equal(main[0].steps[1].id, 2);
  assert.equal(main.length, 4);
  assert.equal(checks.length, 2);
  assert.deepEqual([...main, ...checks].flatMap(c=>[...c.steps].map(t=>t.id)).sort(),[1,2,3,4,5,6,7]);
  assert.equal(list[1].steps[0].id, 2);
  assert.equal(groupCards(list,false).main, list);
});
test("직원 목록은 대화별 한 줄, 내부 확인은 접고 검색과 대표 화면에서는 모두 표시", () => {
  const html = (view,search="") => renderToStaticMarkup(React.createElement(DeskList, {
    d:{ view, cards:list, repairs:[], now:"2026-12-29T09:10:00+09:00" },search,open:()=>{},
  }));
  const display = html("staff");
  assert.equal(display.match(/<article/g).length, 6);
  assert.match(display, /견적서 전송/);
  assert.match(display, /\+1/);
  assert.match(display, /<details><summary[^>]*>내부 확인 2개/);
  assert.doesNotMatch(display, /처리 내역|chat:|원본|업무 2|처리 완료|대화방 번호/);
  for (const result of [html("decision"),html("staff","업무"),html("waiting"),html("closed")])
    assert.doesNotMatch(result,/내부 확인/);
});
test("고객 업무가 두 번째 페이지에 있어도 첫 화면에 포함하며 페이지 사이 데이터가 바뀌면 재조회", async () => {
  let duplicate = false;
  const pages = [];
  const rpc = async (_,args) => {
    pages.push(args.p_page);
    assert.equal(args.p_actor,"staffKey");
    const cards = args.p_page === 0 ?
      Array.from({length:18},(_,i)=>({room:"operations:"+i,steps:[job(i)]})) :
      [{room:duplicate ? "operations:2" : "chat:999999", steps:[job(99)]}];
    return {data:{who:"staff",view:"staff",total:19,cards}};
  };
  const {GET} = load("app/api/follow-ups/desk/route.ts", {
    "next/server":{NextResponse:Response},
    "@/lib/server/inventoryAuditAuth":{isInventoryOwner:()=>false},
    "@/lib/server/authCache":{getAuthedUser:async()=>({id:"staffKey"})},
    "@/lib/server/inventoryAuditDb":{getInventoryAuditServiceClient:()=>({rpc})},
  });
  const read = () => GET({nextUrl:new URL("https://unit.test/?view=home&group=shift")});
  const data = await (await read()).json();
  assert.deepEqual(pages,[0,1]);
  assert.equal(data.canReview,false);
  assert.equal(data.cards.length,19);
  assert.equal(groupCards(data.cards,true).main[0].steps[0].id,99);
  duplicate = true;
  assert.equal((await read()).status,409);
});

const now="2026-12-30T12:00:00+09:00";
const tid="261230-001";
const sample={case_key:tid,trade_id:tid,evidence_hash:"v1",occurred_at:now,
  next_at:"2026-12-31T12:00:00+09:00",next_item:"렌즈",evidence:[{source:"반납 검수",item:"렌즈",body:"파손 1"}]};
const inbox={view:"staff",now,canReview:true,cards:[...list,{room:"chat:123456",steps:[job(8,{tid}),job(9,{tid})]}],
  repairs:[1,2].map(issue_id=>({trade_id:tid,stage:"교체 장비 준비",issue_id,due_date:"2026-12-31"}))};
const cases=incident.indexIncidents({cases:[sample],reviews:[]});
test("동일 거래의 검수·고장·고객 업무를 한 카드로 보여도 별도 처리 이력을 유지한다",()=>{
  const {visible}=deskRows(inbox,"",cases);
  assert.equal(visible[0].card.room,"chat:123456");
  assert.equal(visible[0].alerts.length,1);
  assert.equal(visible[0].alerts[0].repairs.length,2);
  assert.equal(visible[0].card.steps.length,2);
  const render=d=>renderToStaticMarkup(React.createElement(DeskList,{d,incidents:cases,search:"",open:()=>{}}));
  const html=render(inbox);
  assert.equal(html.match(/고장 기록/g).length,1);
  assert.match(html.split("<\/article>")[0],/같은 품목 다음 반출.*렌즈 · 파손 1.*업무 8/);
  assert.doesNotMatch(render({...inbox,canReview:false,manager:true}),/파손 1|같은 품목/);
  assert.doesNotMatch(render({...inbox,view:"closed"}),/파손 1|고장 기록/);
  assert.equal(deskRows({...inbox,cards:[]},"",cases).visible.length,1);
});
test("새 근거가 들어오면 다시 표시하고 사건만 해결해도 고장·고객 업무는 남는다",()=>{
  for(const state of ["해결","제외"]) {
    const reviews=[{case_key:tid,revision:1,state,evidence_hash:"v1"}];
    const old=incident.indexIncidents({cases:[sample],reviews});
    const updated=incident.indexIncidents({cases:[{...sample,evidence_hash:"v2"}],reviews});
    const row=deskRows(inbox,"",old).visible[0];
    assert.equal(row.alerts[0].incident,undefined);
    assert.equal(row.alerts[0].repairs.length,2);
    assert.equal(row.card.steps.length,2);
    assert.equal(deskRows(inbox,"",updated).visible[0].alerts[0].incident.status,"새 근거 확인");
  }
});
test("미연결 스레드와 과거 동명 품목은 접고 검색하거나 이력을 펼칠 때 각각 표시한다",()=>{
  const d={...inbox,cards:[],repairs:[]};
  const items=incident.indexIncidents({cases:[
    ...["a","b"].map(k=>({...sample,case_key:"slack:"+k,trade_id:null,next_at:null})),
    {...sample,occurred_at:"2026-01-02"},
  ],reviews:[]});
  assert.equal(deskRows(d,"",items).unlinked.length,2);
  assert.equal(deskRows(d,"",items).older.length,1);
  assert.equal(deskRows(d,"",items).visible.length,0);
  assert.equal(deskRows(d,"렌즈",items).visible.length,3);
  assert.equal(deskRows(d,"마이크",items).visible.length,0);
  assert.equal(deskRows(d,"",items,1).unlinked.length,0);
});
test("사건 조회·처리 권한이 없으면 원본 DB에 접근하지 않는다",async()=>{
  const api=load("app/api/incidents/route.ts",{
    "next/server":{NextResponse:Response},
    "@/lib/server/inventoryAuditAuth":{requireInventoryOwner:async()=>null},
    "@/lib/server/inventoryAuditDb":{getInventoryAuditServiceClient:()=>assert.fail("권한 없음")},
  });
  const req={nextUrl:new URL("https://unit.test/api/incidents")};
  assert.equal((await api.GET(req)).status,403);
  assert.equal((await api.POST(req)).status,403);
  req.nextUrl.searchParams.set("access","only");
  assert.deepEqual(await (await api.GET(req)).json(),{canReview:false});
});
