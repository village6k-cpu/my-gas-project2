import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  periods,
  koreaDay,
  registration,
  buildGrowth,
  selectedIds,
  decompose,
  displayedChange,
  addDays,
} from "../lib/domain/growth.ts";

const book = (id, phone, status = "예약") => ({ id, phone, status });
const bill = (trade_id, billed_amount) => ({ trade_id, billed_amount, contract_status: "예약" });
const line = (trade_id, qty) => ({ trade_id, qty });
const a = "261227-001",
  b = "261229-001",
  c = "261229-002",
  d = "261228-001";
function fixture() {
  return {
    contracts: [
      book("260401-001", "alice"),
      book("261124-001", "bob", "취소"),
      book(a, "alice", "반납완료"),
      book(b, "bob"),
      book(c, "alice", "반출"),
      book(d, "dawn"),
      book("261230-001", "active"),
      book("261229-003", "dan", "취소"),
    ],
    bills: [bill(a, 100), bill(b, 200), bill(c, 300), bill(d, 90000), bill("261229-003", 99999)],
    referrals: [{ first: b, to: "bob", from: "alice" }],
    gear: [line(a, 1), line(b, 3), line(c, 1), line(c, 2), line(d, 34)],
  };
}
test("KST day, launch exclusion, first complete day and year rollover", () => {
  assert.equal(koreaDay(Date.parse("2026-12-29T14:59:59Z")), "2026-12-29");
  assert.equal(koreaDay(Date.parse("2026-12-29T15:00:00Z")), "2026-12-30");
  assert.equal(registration("261231-002"), "2026-12-31");
  assert.equal(registration("260230-003"), "");
  for (const today of ["2026-12-28", "2026-12-29"]) {
    assert.deepEqual(periods(today, "launch", 28), {
      days: 0,
      before: { from: "2026-11-30", until: "2026-12-28" },
      after: null,
    });
  }
  assert.deepEqual(periods("2026-12-30", "launch", 28), {
    days: 1,
    before: { from: "2026-12-27", until: "2026-12-28" },
    after: { from: "2026-12-29", until: "2026-12-30" },
  });
  assert.equal(periods("2027-01-10", "launch", 7).after.until, "2027-01-05");
  assert.equal(periods("2027-02-01", "launch", 28).after.until, "2027-01-26");
  for (let day = 0; day <= 40; day++)
    for (const n of [7, 14, 28])
      for (const mode of ["recent", "launch"]) {
        const today = addDays("2026-12-28", day);
        const p = periods(today, mode, n);
        if (!p.after) continue;
        assert.equal(addDays(p.before.from, p.days), p.before.until);
        assert.equal(addDays(p.after.from, p.days), p.after.until);
        assert.ok(p.after.until <= today && p.before.until <= p.after.from);
      }
});
test("paid and unpaid confirmed bookings are billed once, prior history survives date filtering", () => {
  const data = fixture();
  const result = buildGrowth(data, "2026-12-30", "stamp");
  const { before, after } = result.launch[2];
  assert.equal(before.repeatRate, 100);
  assert.equal(before.revenue, 100);
  assert.equal(after.revenue, 500);
  assert.equal(after.ticket, 250);
  assert.equal(after.orders, 2);
  assert.equal(after.perQuote, 3);
  assert.equal(after.repeatRate, 50);
  assert.equal(after.invited, 1);
  assert.equal(after.inviteRevenue, 200);
  assert.equal(after.repeatRevenue, 300);
  assert.deepEqual(decompose(before, after), { volume: 100, ticket: 300 });
  assert.doesNotMatch(JSON.stringify(result), /alice|bob|261229-00|phone|trade_id/);
  assert.deepEqual(selectedIds(data.contracts, "2026-12-30").sort(), [a, b, c, d].sort());
});
test("incomplete coverage, duplicates, zero amounts and empty periods", () => {
  const data = fixture();
  data.bills.push(bill(c, 10000));
  data.bills[1].billed_amount = 0;
  data.gear.push(line(c, null));
  data.contracts.find((x) => x.id === c).phone = "";
  data.referrals.push({ first: b, to: "bob", from: "dan" });
  const state = buildGrowth(data, "2026-12-30", "").launch[0].after;
  assert.equal(state.priced, 1);
  assert.equal(state.ticket, 0);
  assert.equal(state.known, 1);
  assert.equal(state.invited, 0);
  assert.equal(state.quotes, 1);
  assert.equal(state.perQuote, 3);
  const empty = buildGrowth({ ...data, contracts: [book(a, "alice")] }, "2026-12-30", "").launch[0].after;
  assert.equal(empty.orders, 0);
  assert.equal(empty.revenue, 0);
  assert.equal(empty.repeatRate, null);
  assert.equal(empty.ticket, null);
  assert.equal(empty.perQuote, null);
  assert.throws(() => buildGrowth({ ...data, contracts: [book(a, "alice"), book(a, "alice")] }, "2026-12-30", ""));
});
test("missing sources are unavailable, never misleading zero counts", () => {
  const data = { ...fixture(), bills: null, gear: null, referrals: null };
  const { before, after } = buildGrowth(data, "2026-12-30", "").launch[0];
  assert.equal(after.invited, null);
  assert.equal(after.revenue, null);
  assert.equal(after.perQuote, null);
  assert.equal(after.repeatRate, 50);
  assert.equal(decompose(before, after), null);
  const named = buildGrowth(
    { ...data, referrals: [{ to: "bob", first: b, from: "", approvedName: "사장님" }] },
    "2026-12-30",
    "",
  ).launch[0].after;
  assert.equal(named.invited, 1);
});
test("operations growth is a private read and excludes removed, component and on-site items", () => {
  const api = readFileSync(new URL("../app/api/operations/growth/route.ts", import.meta.url), "utf8");
  assert.match(api, /getAuthedUser\(req\)/);
  assert.match(api, /private, no-store/);
  assert.doesNotMatch(api, /export async function POST/);
  const source = readFileSync(new URL("../lib/server/growthData.ts", import.meta.url), "utf8");
  assert.match(source, /paymentLedgerSnapshot/);
  assert.match(
    source.replace(/\s/g, ""),
    /\.eq\("is_component",false\)\.eq\("onsite",false\)\.is\("removed_at",null\)/,
  );
  assert.doesNotMatch(source, /\.(insert|delete|update|upsert)\(/);
});

test("표시된 두 열과 동일한 단위로 차이를 계산하고 미집계는 유지한다", () => {
  assert.equal(displayedChange(140710.27, 120676.55, 0), -20033);
  assert.equal(displayedChange(443 / 84, 365 / 83, 2), -0.87);
  assert.equal(displayedChange(1.275, 1.62, 1), 0.3);
  assert.equal(displayedChange(0, null, 0), null);
});
