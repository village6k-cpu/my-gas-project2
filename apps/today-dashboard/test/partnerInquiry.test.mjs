import test from "node:test";
import assert from "node:assert/strict";
import { inquiryPlan, inquiryText, durationText, currentInventory } from "../lib/domain/partnerInquiry.ts";

const at = s => "2027-01-03T" + s + ":00+09:00";
const row = (customer, qty, to, from = "11:00") =>
  ({ tid: "trade-" + customer, customer, qty, from: at(from), to: at(to), name: "내부 표기" });
const camera = {
  kind: "shortage", severity: "conflict", equipment: "소니 A7M5 바디(케이지)",
  stock: 2, booked: 3, overBy: 1, start: "2027-01-03T02:00:00.000Z", end: "2027-01-03T11:00:00.000Z",
  bookings: [row("장시간", 2, "23:00"), row("단시간", 1, "20:00")],
};
const lens = { ...camera, equipment: "소니 GM 24-70mm", end: at("23:00"), bookings:[row("장시간",3,"23:00")] };
const text = p => inquiryText(p.lines);

test("같은 시간대 부족 1대만 가장 짧은 실제 예약에 배정하고 내부 정보는 복사하지 않는다", () => {
  const p = inquiryPlan(camera);
  assert.equal(p.lines[0].customer, "단시간");
  assert.equal(durationText(p.lines[0].until - p.lines[0].from), "9시간");
  assert.equal(durationText(p.saved), "3시간");
  assert.equal(text(p), "[예약] 1월 3일 11시 - 20시 소니 A7M5 바디(케이지) 1대\n가능할까요?");
  const longer = inquiryPlan(camera, p.options[1].id);
  assert.equal(text(longer), "[예약] 1월 3일 11시 - 23시 소니 A7M5 바디(케이지) 1대\n가능할까요?");
  assert.equal(text(inquiryPlan(lens)), "[예약] 1월 3일 11시 - 23시 소니 GM 24-70mm 1개\n가능할까요?");
});

test("함께 문의해도 서로 다른 반납시간은 분리하고 일치하는 일정만 묶는다", () => {
  const p = inquiryPlan(camera);
  const other = inquiryPlan(lens).lines;
  assert.equal(inquiryText([...p.lines, ...other]), "[예약] 1월 3일 11시 - 20시 소니 A7M5 바디(케이지) 1대\n1월 3일 11시 - 23시 소니 GM 24-70mm 1개\n가능할까요?");
  const longer = inquiryPlan(camera, p.options[1].id);
  assert.equal(inquiryText([...longer.lines, ...other]), "[예약] 1월 3일 11시 - 23시 소니 A7M5 바디(케이지) 1대, 소니 GM 24-70mm 1개\n가능할까요?");
});

test("교집합으로 잘라내지 않고 전체 대여 시간 기준으로 여러 예약에서 필요한 수량만 고른다", () => {
  const p = inquiryPlan({...camera, stock:1, booked:4, overBy:3, bookings:[
    row("오전",1,"20:00","09:00"),row("단시간",1,"20:30"),row("긴예약",2,"23:00")
  ]});
  assert.deepEqual(p.lines.map(x=>[x.customer,x.qty]),[["단시간",1],["오전",1],["긴예약",1]]);
  assert.match(text(p),/1월 3일 9시 - 20시/);
  assert.match(text(p),/20시 30분/);
  assert.equal(durationText(30*60000),"30분");
});

test("다일, 월말, 연말의 한국시간과 자정을 명시한다", () => {
  for(const [start,end,expected] of [
    ["2027-01-08T14:00:00Z","2027-01-11T18:00:00Z","1월 8일 23시 - 12일 3시"],
    ["2027-01-31T14:30:00Z","2027-01-31T15:00:00Z","1월 31일 23시 30분 - 2월 1일 0시"],
    ["2027-12-31T14:00:00Z","2027-12-31T16:00:00Z","2027년 12월 31일 23시 - 2028년 1월 1일 1시"]
  ]) {
    const p=inquiryPlan({...camera,equipment:"어퓨쳐 라이트돔 90",start,end,bookings:[{...camera.bookings[0],qty:3,from:start,to:end}]});
    assert.equal(text(p),"[예약] "+expected+" 어퓨쳐 라이트돔 90 1개\n가능할까요?");
  }
});

test("단순 위험, 불완전한 수량과 기간, 출처 불명은 자동 문의하지 않는다", () => {
  for(const patch of [{kind:"turnaround"},{severity:"risk"},{bookings:[]},{bookings:[camera.bookings[0]]},
    {booked:5},{overBy:2},{overBy:0},{equipment:""},{equipment:"장비\n고객"},
    {start:""},{end:at("23:10")},{end:at("10:00")},{bookings:[row("미확인",3,"99:99")]}])
    assert.equal(inquiryPlan({...camera,...patch}),null);
  const now=Date.parse(at("09:00"));
  assert.equal(currentInventory(at("08:58"),now),true);
  for(const date of [undefined, "invalid", at("08:55"),at("10:00")])assert.equal(currentInventory(date,now),false);
});

// 컴포넌트가 실제로 표시한 본문과 클립보드에 넘긴 문자열을 비교한다.
test("복사 버튼은 미리보기와 동일한 문구만 쓰고, 오래된 재고와 권한 거부를 성공으로 표시하지 않는다", async () => {
  const { createRequire } = await import("node:module");
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  const require = createRequire(import.meta.url);
  const ts = require("typescript"), react = require("react"), jsx = require("react/jsx-runtime");
  const { renderToStaticMarkup } = require("react-dom/server");
  const domain = await import("../lib/domain/partnerInquiry.ts");
  let clock = Date.parse(at("09:00")), button, status, denied = false;
  const clipboard = { writes: [], async writeText(text) {
    if (denied) throw new Error("권한 없음");
    this.writes.push(text);
  }};
  const deps = {
    react: { ...react, useState(init) { return [init, value => {status = value;}]; } },
    "react/jsx-runtime": { ...jsx, jsxs(type, props, ...rest) {
      if (type === "button" && props.type === "button") button = props.onClick;
      return jsx.jsxs(type, props, ...rest);
    }},
    "@/lib/domain/partnerInquiry": { ...domain, currentInventory: gen => currentInventory(gen, clock) },
    "./icons": { Clipboard: () => null },
  };
  const source = readFileSync(new URL("../components/PartnerInquiry.tsx",import.meta.url),"utf8");
  const code = ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const exports = {};
  runInNewContext(code, {exports, require: id => deps[id] ?? require(id), Date:{ now:()=>clock }, navigator:{ clipboard }});
  const render = extra => renderToStaticMarkup(react.createElement(exports.PartnerInquiry,{
    alert:camera, plans:[inquiryPlan(camera),inquiryPlan(lens)], generatedAt:at("09:00"), ...extra
  }));
  const html=render({});
  assert.match(html,/외부 협력 추천/);
  assert.match(html,/카톡 문구 복사/);
  assert.match(html,/다른 장비 함께 문의/);
  assert.doesNotMatch(render({sourceIssue:true}),/카톡 문구 복사/);
  await button();
  assert.equal(status,"copied");
  assert.deepEqual(clipboard.writes,[text(inquiryPlan(camera))]);
  assert.ok(html.includes(clipboard.writes[0]));
  denied=true;
  await button();
  assert.equal(status,"manual");
  clock+=181000;
  denied=false;
  await button();
  assert.equal(status,"expired");
  assert.equal(clipboard.writes.length,1);
  assert.doesNotMatch(render({}),/카톡 문구 복사/);
});
