import test from "node:test";
import assert from "node:assert/strict";
import "./helpers/tsResolve.mjs";

const { buildCurrentCheckouts } = await import("../lib/inventory-audit/currentCheckouts.ts");
const checkedAt = "2026-12-01T09:00:00.000Z";
const returnAt = "2026-12-02T01:00:00.000Z";
const ledger = [
  { equipment_id: "CAM-1", name: "Sony FX3", aliases: ["FX3", "공용 별칭"] },
  { equipment_id: "CAM-2", name: "Sony FX6", aliases: ["FX6", "공용 별칭"] },
  { equipment_id: "CBL-1", name: "SDI 연선" },
];

function item(scheduleId, options = {}) {
  return { scheduleId, name: "FX3", qty: 1, checkoutState: "taken", ...options };
}

function trade(tradeId, equipments, options = {}) {
  return { tradeId, equipments, contractStatus: "예약", setupDone: false, returnDone: false, returnAt, ...options };
}

test("counts confirmed dispatch and partial pickup, with item-level partial returns and return date shifts", () => {
  const rows = [
    trade("current", [
      item("body", { qty: 4, takenQty: 3, endShiftDays: 1 }),
      item("loss", { qty: 1, takenQty: 1, actualName: "FX6" }),
      item("skip", { qty: 3, checkoutState: "excluded" }),
      item("external", { offCatalog: true }),
      item("onsite", { onsite: true }),
    ], { setupDone: true, returnCounts: { body: { good: 1, damaged: 1 }, loss: { lost: 1 } } }),
    trade("partial", [item("picked", { takenQty: 1 }), item("only-reserved")]),
    trade("only-reserved", [item("prechecked")]),
    trade("returned", [item("closed", { takenQty: 1 })], { returnDone: true }),
    trade("cancelled", [item("closed", { takenQty: 1 })], { contractStatus: "취소" }),
  ];
  const result = buildCurrentCheckouts(ledger, rows, checkedAt);
  assert.equal(result.items["CAM-1"].quantity, 3);
  assert.deepEqual(result.items["CAM-1"].rentals, [
    { tradeId: "current", quantity: 1, returnAt },
    { tradeId: "partial", quantity: 1, returnAt },
    { tradeId: "current", quantity: 1, returnAt: "2026-12-03T01:00:00.000Z" },
  ]);
  assert.equal(result.items["CAM-2"].quantity, 0);
  assert.equal(result.items["CAM-2"].lost, 1);
  assert.deepEqual(result.exceptions, []);
});

test("uses real device headers and counts a dispatched packing group once, net of kit returns", () => {
  const packing = {
    phase: "sealed",
    sources: [{ id: "source", name: "SDI 연선" }],
    entries: [{ id: "kit", sourceId: "source", partId: "kit-cable", name: "SDI 연선", qty: 3, checked: true }],
    counts: { "kit-cable": { good: 2 } },
  };
  const rows = [trade("packed", [
    item("device", { name: "FX6", setName: "FX6", isSetHeader: true }),
    item("source", { name: "SDI 연선", setName: "FX6", isComponent: true, qty: 3 }),
  ], { packing, packingDispatchedAt: checkedAt })];
  const result = buildCurrentCheckouts(ledger, rows, checkedAt);
  assert.equal(result.items["CAM-2"].quantity, 1);
  assert.equal(result.items["CBL-1"].quantity, 1);
  assert.deepEqual(result.exceptions, []);
});

test("leaves prepared but undispatched kits out and surfaces ambiguous and inconsistent rows", () => {
  const packing = {
    phase: "sealed",
    sources: [],
    entries: [{ id: "prepared", partId: "kit-cable", name: "SDI 연선", qty: 2, checked: true }],
    counts: {},
  };
  const result = buildCurrentCheckouts(ledger, [
    trade("draft", [item("prepared")], { packing }),
    trade("uncertain", [
      item("ambiguous", { name: "공용 별칭", takenQty: 1 }),
      item("return-count-conflict", { name: "FX6", takenQty: 1 }),
    ], { returnCounts: { "return-count-conflict": { good: 2 } } }),
  ], checkedAt);
  assert.equal(result.items["CBL-1"], undefined);
  assert.deepEqual(result.exceptions.map(({ reason }) => reason).sort(), ["name", "quantity"]);
  assert.equal(result.items["CAM-1"].needsReview, true);
  assert.equal(result.items["CAM-2"].needsReview, true);
});

test("keeps older unclosed records and unknown items visible without inflating current checkout totals", () => {
  const result = buildCurrentCheckouts(ledger, [
    trade("recent-overdue", [item("body")], { setupDone: true, returnAt: "2026-11-25T09:00:00.000Z" }),
    trade("older", [item("body", { qty: 3 }), item("unknown", { name: "이전 품목명" })], {
      setupDone: true,
      returnAt: "2026-11-24T09:00:00.000Z",
      returnCounts: { body: { good: 1, lost: 1 } },
    }),
  ], checkedAt);
  assert.equal(result.items["CAM-1"].quantity, 1);
  assert.equal(result.items["CAM-1"].lost, 0);
  assert.deepEqual(result.items["CAM-1"].olderRentals, [
    { tradeId: "older", quantity: 1, lost: 1, returnAt: "2026-11-24T09:00:00.000Z" },
  ]);
  assert.deepEqual(result.exceptions, []);
  assert.equal(result.olderExceptions[0].tradeId, "older");
});
