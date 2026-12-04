import assert from "node:assert/strict";
import test from "node:test";
import { auditSerialRows, readFieldWorkspace, WORKSPACE_KEY, writeFieldWorkspace } from "../lib/inventory-audit/fieldWorkspace.ts";

const reference = (label, serial, scope = "unit", componentName = "") => ({ label, serial, scope, componentName, note: "" });
const unit = (unitNo, serial, componentName = "", voidReason = "") => ({ unitNo, serial, componentName, voidReason });

test("the overview keeps all six existing lens labels visible and only links exact serials", () => {
  const refs = ["SN100001", "SN100002", "SN100003", "SN100004", "SN100005", "SN100006"]
    .map((serial, index) => reference("ABCDEF"[index], serial));
  const rows = auditSerialRows(refs, [unit(1, ""), unit(2, " sn100002 "), unit(3, "SN100005", "", "발급 취소")]);
  assert.deepEqual(rows.map(row => [row.reference?.label ?? null, row.unit?.unitNo ?? null]), [
    ["A", null], ["B", 2], ["C", null], ["D", null], ["E", null], ["F", null], [null, 1],
  ]);
});

test("a component serial cannot confirm an entire set, and review references stay separate", () => {
  const refs = [
    reference("A", "SET01"),
    reference("B", "SN01", "component", "35mm"),
    reference("C", "SN02", "review"),
  ];
  const rows = auditSerialRows(refs, [unit(1, "sn01"), unit(2, " sN01 ", "35mm"), unit(3, "SN02")]);
  assert.deepEqual(rows.map(row => [row.reference?.label ?? null, row.unit?.unitNo ?? null]), [
    ["A", null], ["B", 2], [null, 1], [null, 3],
  ]);
});

test("an unfinished count and item selection survive a remount for the same employee only", () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const key = WORKSPACE_KEY + ":staff-one";
  const draft = { selectedEquipmentId: "LNS-001", masterSearch: "16–35", expanded: 7, checkDraft: { total: "5" } };
  writeFieldWorkspace(key, draft, storage);
  assert.deepEqual(readFieldWorkspace(key, storage), draft);
  assert.equal(readFieldWorkspace(WORKSPACE_KEY + ":staff-two", storage), null);
  values.set(key, "{");
  assert.equal(readFieldWorkspace(key, storage), null);
});
