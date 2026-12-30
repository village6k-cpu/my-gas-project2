import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { addDays, buildGrowth, selectedIds } from "../lib/domain/growth.ts";

const today = "2027-01-05";
const early = "261227-001",
  launch = "261228-001",
  a = "261229-001",
  b = "261229-002";
const c = "270101-001",
  current = "270105-001",
  voided = "270105-002",
  next = "270106-001";
const bill = (trade_id, billed_amount) => ({ trade_id, billed_amount, contract_status: "예약" });
const line = (trade_id, name, qty) => ({ trade_id, name, qty });
const account = (id, amount, paid_amount) => ({ ...bill(id, amount), paid_amount, review_required: false });
function sources() {
  return {
    contracts: [early, launch, a, b, c, current, voided, next].map((id) => ({
      id,
      status: id === voided ? "취소" : "예약",
      phone: "01012345678",
      name: "예약자이름",
    })),
    bills: [bill(early, 100), bill(launch, 300), bill(a, 200), bill(b, 0), bill(current, 500), bill(voided, 700)],
    payments: [account(early, 100, 0), account(a, 200, 150), account(b, 0, 0), account(c, 250, 250)],
    gear: [
      line(early, "정식 이름", 2),
      line(early, "이전 장비", 1),
      line(launch, "이전 장비", 5),
      line(a, "별칭", 1),
      line(a, "정식이름", 2),
      line(b, "별칭", 4),
      line(c, "신규", 1),
      line(c, "거래메모", 5),
      line(c, "중복", 1),
      { ...line(c, "신규", 1), off_catalog: true },
      line(current, "신규", 9),
      line(voided, "신규", 7),
      line(next, "신규", 2),
    ],
    catalog: [
      { id: 1, name: "정식 이름", alias: "별칭" },
      { id: 2, name: "이전 장비", alias: "중복" },
      { id: 3, name: "신규", alias: "중 복" },
    ],
    referrals: [],
  };
}

test("오늘 등록분은 진행 중인 실적에만 포함하고 마감된 모든 기간은 빈 날까지 대조한다", () => {
  const input = sources();
  const data = buildGrowth(input, today, "stamp");
  assert.deepEqual(selectedIds(input.contracts, today), [early, launch, a, b, c]);
  assert.deepEqual(selectedIds(input.contracts, today, true), [early, launch, a, b, c, current]);
  assert.deepEqual(data.live, { day: today, orders: 1, priced: 1, revenue: 500 });
  for (const { before, after, days } of [...data.launch, ...data.recent]) {
    for (const s of [before, after]) {
      assert.equal(s.daily.length, days);
      assert.deepEqual(
        s.daily.map((d) => d.day),
        Array.from({ length: days }, (_, i) => addDays(s.from, i)),
      );
      for (const k of ["orders", "priced", "revenue"])
        assert.equal(
          s.daily.reduce((sum, d) => sum + (d[k] ?? 0), 0),
          s[k] ?? 0,
        );
      assert.ok(s.daily.every((d) => d.day < today));
    }
  }
  const week = data.launch[0];
  assert.equal(week.before.revenue, 100);
  assert.equal(data.recent[0].before.revenue, 400);
  assert.deepEqual(week.after.daily[0], { day: "2026-12-29", orders: 2, priced: 2, revenue: 200 });
  assert.deepEqual(week.after.daily[1], { day: "2026-12-30", orders: 0, priced: 0, revenue: 0 });
  assert.deepEqual(week.after.daily[3], { day: "2027-01-01", orders: 1, priced: 0, revenue: null });
  assert.equal(buildGrowth(input, "2026-12-29", "").launch[0].equipment, null);
});

test("공개 장비명만 표시하고 건수와 수량을 분리하며 양쪽 기간에만 있는 장비도 포함한다", () => {
  const data = buildGrowth(sources(), today, "stamp");
  const { before, after, equipment } = data.launch[0];
  assert.deepEqual(equipment, [
    { name: "정식 이름", productId: 1, orders: 2, units: 7, priorOrders: 1, priorUnits: 2 },
    { name: "신규", productId: 3, orders: 1, units: 1, priorOrders: 0, priorUnits: 0 },
    { name: "이전 장비", productId: 2, orders: 0, units: 0, priorOrders: 1, priorUnits: 1 },
  ]);
  assert.equal(before.catalogUnits, 3);
  assert.equal(after.catalogUnits, 8);
  assert.equal(after.units, 15);
  assert.doesNotMatch(
    JSON.stringify(data),
    /01012345678|예약자이름|거래메모|별칭|중복|261229-001|trade_id|paid_amount/,
  );
  const invalid = sources();
  invalid.gear.push(line(a, "별칭", null), line(a, "정식이름", 1));
  const corrected = buildGrowth(invalid, today, "stamp").launch[0];
  assert.equal(corrected.after.quotes, 2);
  assert.equal(corrected.after.catalogUnits, 5);
  assert.equal(corrected.equipment[0].orders, 1);
});

test("수납원장은 청구액이 일치하는 확인된 거래만 반영하고 부분수납과 0원을 유지한다", () => {
  const input = sources();
  const { before, after } = buildGrowth(input, today, "stamp").launch[0];
  assert.equal(before.received, 0);
  assert.equal(before.matched, 1);
  assert.equal(after.received, 150);
  assert.equal(after.matched, 2);
  for (const overrides of [
    { billed_amount: 201 },
    { paid_amount: null },
    { paid_amount: -1 },
    { paid_amount: 1.5 },
    { contract_status: "취소" },
    { contract_status: "계약누락" },
    { contract_status: "" },
    { review_required: true },
    { review_required: null },
  ]) {
    const payments = [{ ...account(a, 200, 200), ...overrides }];
    const s = buildGrowth({ ...input, payments }, today, "stamp").launch[0].after;
    assert.equal(s.received, null);
    assert.equal(s.matched, 0);
    assert.equal(s.revenue, 200);
  }
  const payments = [account(a, 200, 200), account(a, 200, 200)];
  assert.equal(buildGrowth({ ...input, payments }, today, "").launch[0].after.received, null);
});

test("개별 조회 실패를 실제 0원으로 표시하지 않고 나머지 지표는 유지한다", () => {
  const input = sources();
  const partial = buildGrowth({ ...input, catalog: null, payments: null }, today, "stamp").recent[0];
  assert.equal(partial.equipment, null);
  assert.equal(partial.after.catalogUnits, null);
  assert.equal(partial.after.received, null);
  assert.equal(partial.after.revenue, 200);
  assert.equal(partial.after.perQuote, 5);
  const missing = buildGrowth({ ...input, gear: null, bills: null }, today, "stamp");
  assert.equal(missing.live.revenue, null);
  assert.equal(missing.recent[0].equipment, null);
  assert.equal(missing.recent[0].after.received, null);
  assert.ok(missing.recent[0].after.daily.every((d) => d.revenue === null));
  const source = readFileSync(new URL("../lib/server/growthData.ts", import.meta.url), "utf8");
  assert.match(
    source,
    /\.from\("payment_account_balances"\)\s*\.select\("trade_id,billed_amount,paid_amount,contract_status,review_required"\)/,
  );
  assert.doesNotMatch(source, /\.rpc\(|refreshPaymentAccounts|projectPaymentBalances|memo_checkout|memo_checkin/);
});

test("함께 대여한 빈도는 수량과 중복 행을 빼고 선택 구간의 서로 다른 예약 두 건부터 노출한다", () => {
  const input = sources();
  input.gear.push(line(a, "신규", 4), line(a, "신규", 1), line(early, "신규", 1), line(current, "별칭", 1));
  assert.deepEqual(buildGrowth(input, today, "").launch[0].together, {});
  input.gear.push(line(b, "신규", 1));
  const r = buildGrowth(input, today, "").launch[0];
  assert.deepEqual(r.together, { 1: [{ id: 3, count: 2 }], 3: [{ id: 1, count: 2 }] });
  assert.equal(r.equipment.find((i) => i.productId === 3).orders, 3);
});
