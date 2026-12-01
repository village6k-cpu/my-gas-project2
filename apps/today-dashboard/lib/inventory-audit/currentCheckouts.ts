import { packingDeviceName, packingGroups } from "../domain/packing";
import { checkableItems, rcOf } from "../domain/status";
import type { EquipmentItem, ReturnCount, Trade } from "../domain/types";
import { normalizeRentalName, rentalNameIndex, type RentalLedgerRow } from "./snapshot";

export type CurrentCheckoutRef = { tradeId: string; returnAt: string | null; quantity: number };
type CheckoutException = { name: string; tradeId: string; reason: "name" | "quantity" | "packing" };
export type CurrentCheckoutItem = {
  quantity: number;
  lost: number;
  needsReview: boolean;
  rentals: CurrentCheckoutRef[];
};
export type CurrentCheckouts = {
  checkedAt: string;
  items: Record<string, CurrentCheckoutItem>;
  exceptions: CheckoutException[];
};

const DAY_MS = 86_400_000;

function returnDate(trade: Trade, shift = 0) {
  const end = Date.parse(trade.returnAt) + shift * DAY_MS;
  return Number.isFinite(end) ? new Date(end).toISOString() : null;
}

function takenQty(item: EquipmentItem) {
  return item.actualTakenQty ?? item.takenQty;
}

function hasReturnEvidence(count: ReturnCount) {
  return [count.good, count.damaged, count.lost, count.reportedMissing].some((n) => (n ?? 0) > 0);
}

export function buildCurrentCheckouts(ledger: RentalLedgerRow[], trades: Trade[], checkedAt: string): CurrentCheckouts {
  const names = rentalNameIndex(ledger);
  const items = new Map<string, CurrentCheckoutItem>();
  const exceptions: CheckoutException[] = [];

  function summarize(trade: Trade, name: string, expected: number, count: ReturnCount, due: string | null, packingUncertain = false) {
    const candidates = names.get(normalizeRentalName(name)) ?? [];
    const { good = 0, damaged = 0, lost = 0 } = count;
    const uncertainQuantity = ![expected, good, damaged, lost].every((n) => Number.isSafeInteger(n) && n >= 0)
      || good + damaged + lost > expected;
    const quantity = uncertainQuantity ? 0 : expected - good - damaged - lost;
    if (!packingUncertain && !uncertainQuantity && quantity === 0 && lost === 0) return;

    const ids = [...candidates];
    const reason = packingUncertain ? "packing" : uncertainQuantity ? "quantity" : ids.length !== 1 ? "name" : null;
    if (reason) {
      exceptions.push({ name, tradeId: trade.tradeId, reason });
      for (const id of ids) getItem(id).needsReview = true;
      return;
    }

    const item = getItem(ids[0]);
    item.quantity += quantity;
    item.lost += lost;
    if (quantity > 0) {
      const ref = item.rentals.find((row) => row.tradeId === trade.tradeId && row.returnAt === due);
      if (ref) ref.quantity += quantity;
      else item.rentals.push({ tradeId: trade.tradeId, quantity, returnAt: due });
    }
  }

  function getItem(id: string) {
    const item = items.get(id) ?? { quantity: 0, lost: 0, needsReview: false, rentals: [] };
    items.set(id, item);
    return item;
  }

  for (const trade of trades) {
    if (trade.returnDone || trade.contractStatus === "반납완료" || trade.contractStatus === "취소") continue;
    const dispatched = trade.setupDone || Boolean(trade.packingDispatchedAt) || trade.contractStatus === "반출";
    const eligible = new Map<string, EquipmentItem>();
    for (const item of trade.equipments) {
      if (item.checkoutState === "excluded" || item.offCatalog || takenQty(item) === 0) continue;
      const count = rcOf(trade, item.scheduleId);
      if ((takenQty(item) ?? 0) > 0 || hasReturnEvidence(count) || (dispatched && item.checkoutState === "taken")) {
        eligible.set(item.scheduleId, item);
      }
    }

    // Keep the whole set structure for the same device/header decision as the return checklist.
    for (const item of checkableItems(trade, "checkin")) {
      if (!eligible.has(item.scheduleId)) continue;
      summarize(trade, packingDeviceName(trade, item), takenQty(item) ?? item.qty,
        rcOf(trade, item.scheduleId), returnDate(trade, item.endShiftDays));
    }

    for (const group of packingGroups(trade.packing)) {
      const shipped = group.entries.filter((entry) => {
        if (!entry.checked) return false;
        if (dispatched && trade.packing?.phase === "sealed") return true;
        return [entry.sourceId, entry.ownerId, entry.id].some((id) => {
          const row = id ? eligible.get(id) : undefined;
          return row && takenQty(row) === row.qty;
        });
      });
      const quantity = shipped.reduce((sum, entry) => sum + entry.qty, 0);
      const unresolved = group.entries.some((entry) => !shipped.includes(entry) &&
        (dispatched || [entry.sourceId, entry.ownerId, entry.id].some((id) => id && eligible.has(id))));
      if (quantity || unresolved || hasReturnEvidence(group.count)) {
        summarize(trade, group.name, quantity, group.count, returnDate(trade), unresolved);
      }
    }
  }

  for (const item of items.values()) {
    item.rentals.sort((a, b) => (a.returnAt ?? "9999").localeCompare(b.returnAt ?? "9999") || a.tradeId.localeCompare(b.tradeId));
  }
  return { checkedAt, items: Object.fromEntries(items), exceptions };
}
