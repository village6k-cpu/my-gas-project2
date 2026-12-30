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
const { groupCards, DeskList } = load("components/ServiceDesk.tsx", {
  "./ViewHeader": {}, "./FieldQuality": {}, "./BankCheck": {BankCheck:()=>null}, "./icons": { ChevronRight: () => null }, "@/lib/data/authFetch": {},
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
test("거래번호가 없는 계산서 카드도 펼쳐서 원문 링크와 처리 버튼을 볼 수 있다", () => {
  const room = "chat:123456";
  const { BankCheck } = load("components/BankCheck.tsx", {
    "./BankSms": {}, "@/lib/data/authFetch": {},
  });
  // Simulate the room selection set by the conversation button; render the real detail and bank UI.
  const { DeskList: ExpandedDeskList } = load("components/ServiceDesk.tsx", {
    react: { ...React, useState: initial => React.useState(initial === "" ? room : initial) },
    "./ViewHeader": {}, "./FieldQuality": {}, "./BankCheck": { BankCheck },
    "./icons": { ChevronRight: () => null }, "@/lib/data/authFetch": {},
  });
  for (const tid of [null, "261230-001"]) {
    const html = renderToStaticMarkup(React.createElement(ExpandedDeskList, {
      d: {
        view: "staff", who: "staff", manager: false, names: { staff: "담당자" }, repairs: [],
        now: "2026-12-29T09:10:00+09:00",
        shift: { staff: "staff", begins: "2026-12-29T09:00:00+09:00", ends: "2026-12-29T10:00:00+09:00" },
        cards: [{ room, steps: [job(1, { kind: "tax_invoice", tid, actor: "staff" })] }],
      }, search: "", open: () => {},
    }));
    assert.match(html, /aria-expanded="true"/);
    assert.match(html, /카톡 열기/);
    assert.match(html, /계산서 처리/);
    assert.match(html, /입금 확인/);
    assert.equal(html.includes("/?tid=261230-001"), tid !== null);
  }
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
    "@/lib/server/authCache":{getAuthedUser:async()=>({id:"staffKey"})},
    "@/lib/server/inventoryAuditDb":{getInventoryAuditServiceClient:()=>({rpc})},
  });
  const read = () => GET({nextUrl:new URL("https://unit.test/?view=home&group=shift")});
  const data = await (await read()).json();
  assert.deepEqual(pages,[0,1]);
  assert.equal(data.cards.length,19);
  assert.equal(groupCards(data.cards,true).main[0].steps[0].id,99);
  duplicate = true;
  assert.equal((await read()).status,409);
});
