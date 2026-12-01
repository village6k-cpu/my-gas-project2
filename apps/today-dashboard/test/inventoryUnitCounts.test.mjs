import assert from "node:assert/strict";
import test from "node:test";

import { countAuditUnits, currentAuditCheck } from "../lib/inventory-audit/unitCounts.ts";

const camera = {
  unitNo: 1, equipmentId: "CAM-001", location: "A-01", condition: "unknown", markedAt: null, voidReason: "",
};

test("one unit registration counts once before and after the same label is attached", () => {
  const before = countAuditUnits([camera]);
  const after = countAuditUnits([{ ...camera, markedAt: "2026-12-01T07:45:00Z" }]);
  assert.equal(before.byEquipment.get("CAM-001").found, 1);
  assert.equal(after.byEquipment.get("CAM-001").found, 1);
  assert.equal(before.marked, 0);
  assert.equal(after.marked, 1);
});

test("audit counts aggregate batches and locations while excluding cancelled units", () => {
  const counts = countAuditUnits([
    { ...camera, unitNo: 7, location: "A-02", condition: "repair" },
    { ...camera, unitNo: 5, equipmentId: null },
    { ...camera, unitNo: 3, voidReason: "중복 발급" },
    camera,
  ]);
  assert.equal(counts.found, 3);
  assert.equal(counts.unassigned, 1);
  const item = counts.byEquipment.get("CAM-001");
  assert.equal(item.found, 2);
  assert.deepEqual(item.unitNumbers, [1, 7]);
  assert.deepEqual([...item.locations], ["A-02", "A-01"]);
  assert.deepEqual(item.conditions, { normal: 0, repair: 1, damaged: 0, unknown: 1 });
});

test("a saved missing-item or checked result expires when the physical unit set changes", () => {
  assert.equal(currentAuditCheck({ unit_numbers: [] }, []), true);
  assert.equal(currentAuditCheck({ unit_numbers: [] }, [2]), false);
  assert.equal(currentAuditCheck({ unit_numbers: [1, 7] }, [1, 7]), true);
  assert.equal(currentAuditCheck({ unit_numbers: [1, 7] }, [1, 9]), false);
});
