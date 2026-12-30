import "server-only";
import { unstable_cache } from "next/cache";
import { isSetComponentRow } from "@/lib/data/mappers";
import { buildGrowth, selectedIds, type Inputs } from "@/lib/domain/growth";
import { contracts, readLedger } from "./referralSource";
import { getInventoryAuditServiceClient } from "./inventoryAuditDb";
import { gasPost } from "./gasPublic";

type Bills = NonNullable<Inputs["bills"]>;
async function readBills(ids: string[]) {
  const bills: Bills = [];
  for (let i = 0; i < ids.length; i += 5000) {
    const response = (await gasPost({ action: "paymentLedgerSnapshot", tids: ids.slice(i, i + 5000) })) as {
      success?: boolean;
      accounts?: Bills;
    };
    if (!response?.success || !Array.isArray(response.accounts)) throw new Error("거래내역 조회 실패");
    bills.push(...response.accounts);
  }
  return bills;
}

// 한꺼번에 보내는 거래 수와 동시 요청 수를 제한한다.
async function readBatches(ids: string[], load: (batch: string[]) => Promise<void>) {
  for (let i = 0; i < ids.length; i += 400) {
    const jobs = [];
    for (let j = i; j < i + 400 && j < ids.length; j += 100) jobs.push(load(ids.slice(j, j + 100)));
    await Promise.all(jobs);
  }
}

async function readPayments(ids: string[]) {
  const db = getInventoryAuditServiceClient();
  const payments: NonNullable<Inputs["payments"]> = [];
  const signal = AbortSignal.timeout(8000);
  await readBatches(ids, async (batch) => {
    // 수납계정은 거래당 한 행. 갱신이나 장부 반영 없이 현재 조회된 값만 사용한다.
    const { data, error } = await db
      .from("payment_account_balances")
      .select("trade_id,billed_amount,paid_amount,contract_status,review_required")
      .in("trade_id", batch)
      .abortSignal(signal);
    if (error || !data) throw new Error("수납 내역 조회 실패");
    payments.push(...data);
  });
  return payments;
}

async function readCatalog() {
  const response = await fetch("https://www.village6k.co.kr/rental-catalog.json", {
    cache: "no-store",
    signal: AbortSignal.timeout(3500),
  });
  if (!response.ok) return null;
  return (await response.json()) as Inputs["catalog"];
}

async function readGear(ids: string[]) {
  const db = getInventoryAuditServiceClient();
  const gear: NonNullable<Inputs["gear"]> = [];
  await readBatches(ids, async (batch) => {
    for (let from = 0; ; from += 500) {
      const { error, data } = await db
        .from("schedule_items")
        .select("trade_id,qty,name,set_name,off_catalog")
        .in("trade_id", batch)
        .eq("is_component", false)
        .eq("onsite", false)
        .is("removed_at", null)
        .order("schedule_id")
        .range(from, from + 499)
        .abortSignal(AbortSignal.timeout(12000));
      if (error || !data) throw new Error("스케줄 조회 실패");
      // 과거 동기화에서 구성품 플래그가 누락된 행도 앱과 같은 세트 판정으로 제외한다.
      gear.push(...data.filter((row) => !isSetComponentRow(row.set_name, row.name)));
      if (data.length < 500) break;
    }
  });
  return gear;
}

// 직원에게는 기간별 집계만 전달한다. 식별자와 연락처는 서버 계산을 벗어나지 않는다.
async function loadGrowth(today: string) {
  const pendingCatalog = readCatalog().catch(() => null);
  const pendingReferrals = readLedger().catch(() => null);
  const book = await contracts();
  const ids = selectedIds(book, today);
  const [bills, gear, payments, catalog, referrals] = await Promise.all([
    readBills(selectedIds(book, today, true)).catch(() => null),
    readGear(ids).catch(() => null),
    readPayments(ids).catch(() => null),
    pendingCatalog,
    pendingReferrals,
  ]);
  return buildGrowth(
    { contracts: book, referrals, bills, gear, payments, catalog },
    today,
    new Date().toISOString(),
  );
}
export const GROWTH_TAG = "operations-growth-v2";
export const growthReport = unstable_cache(loadGrowth, [GROWTH_TAG], { revalidate: 600, tags: [GROWTH_TAG] });
