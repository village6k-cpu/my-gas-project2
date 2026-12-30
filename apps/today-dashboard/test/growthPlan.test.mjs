import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rankModels, sharedKit, targetGap } from "../lib/domain/growthPlan.ts";

const items = [
  { productId: 21, name: "소니 AX-700 캠코더", orders: 5, priorOrders: 8, units: 8 },
  { productId: 106, name: "소니 24-70 GM II", orders: 7, priorOrders: 6, units: 8 },
  { productId: 99, name: "삼각대", orders: 7, priorOrders: 2, units: 13 },
];
test("검색과 예약 증감 정렬은 등록 건 기준이며 원본 순서를 보존한다", () => {
  assert.deepEqual(rankModels(items, "volume", "ax700"), [items[0]]);
  assert.deepEqual(rankModels(items, "rising", ""), [items[2], items[1]]);
  assert.deepEqual(rankModels(items, "falling", ""), [items[0]]);
  assert.deepEqual(rankModels(items, "rising", "AX"), []);
  assert.equal(items[0].productId, 21);
});
test("홈페이지 팀 공유 규격과 일치하며 수량 오류와 누락된 품목은 조용히 버리지 않는다", () => {
  assert.equal(sharedKit({ 106: 1, 21: 2 }, items), "https://www.village6k.co.kr/rebook?view=team#v1=21x2,106x1");
  for (const invalid of [{}, { 21: 0 }, { 21: 1.5 }, { 99: 1000 }, { 21: 2, 19: 1 }, { phone: 1 }])
    assert.equal(sharedKit(invalid, items), null);
});
test("동일 기간 청구액 목표와 추가 필요 건수를 실제 평균으로 올림하고 미집계를 구별한다", () => {
  const facts = { revenue: 1000, priced: 3, ticket: 1000 / 3 };
  assert.equal(targetGap(facts, 2000).needed, 3);
  assert.equal(targetGap(facts, 2001).needed, 4);
  assert.equal(targetGap(facts, 750).gap, 0);
  assert.equal(targetGap({ ...facts, revenue: null }, 2000), null);
  assert.equal(targetGap({ revenue: 0, ticket: null, priced: 0 }, 2500).needed, null);
  assert.equal(targetGap(facts, 0), null);
});
test("운영판의 구형 허브 제거, 현장 기능과 권한 확인 유지", () => {
  const ops = readFileSync(new URL("../components/OperationsView.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(ops, /ToolsHub|도구 & 성장|\/(autopilot|profit|radar|dojang)/);
  for (const required of [
    "GrowthPanel",
    "ReferralPanel",
    "InventoryRiskPanel",
    "canReview",
    "/follow-ups?section=repeats",
    "/confirm",
    "장비 수요",
    "예약·재고",
  ])
    assert.ok(ops.includes(required));
});
test("폐기된 작업 화면의 기존 북마크는 운영판에서 열린다", () => {
  for (const route of ["profit", "radar", "autopilot", "dojang"]) {
    const file = readFileSync(new URL("../app/" + route + "/page.tsx", import.meta.url), "utf8");
    assert.match(file, /redirect\("\/operations"\)/);
  }
});
