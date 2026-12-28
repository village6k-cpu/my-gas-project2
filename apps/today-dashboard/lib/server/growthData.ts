import "server-only";
import { unstable_cache } from "next/cache";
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

async function readGear(ids: string[]) {
  const db = getInventoryAuditServiceClient();
  const gear: NonNullable<Inputs["gear"]> = [];
  // 한 번에 너무 긴 쿼리 문자열을 보내거나 PostgREST의 행 제한에서 잘리는 것을 방지한다.
  const batches = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, (i + 1) * 100));
  for (let i = 0; i < batches.length; i += 4) {
    await Promise.all(
      batches.slice(i, i + 4).map(async (batch) => {
        for (let from = 0; ; from += 500) {
          const { error, data } = await db
            .from("schedule_items")
            .select("trade_id,qty")
            .in("trade_id", batch)
            .eq("is_component", false)
            .eq("onsite", false)
            .is("removed_at", null)
            .order("schedule_id")
            .range(from, from + 499)
            .abortSignal(AbortSignal.timeout(12000));
          if (error || !data) throw new Error("스케줄 조회 실패");
          gear.push(...data);
          if (data.length < 500) break;
        }
      }),
    );
  }
  return gear;
}

// 직원에게는 기간별 집계만 전달한다. 식별자와 연락처는 서버 계산을 벗어나지 않는다.
async function loadGrowth(today: string) {
  const [book, referrals] = await Promise.all([contracts(), readLedger().catch(() => null)]);
  const ids = selectedIds(book, today);
  const [bills, gear] = await Promise.all([readBills(ids).catch(() => null), readGear(ids).catch(() => null)]);
  return buildGrowth({ contracts: book, referrals, bills, gear }, today, new Date().toISOString());
}
export const GROWTH_TAG = "operations-growth-v1";
export const growthReport = unstable_cache(loadGrowth, [GROWTH_TAG], { revalidate: 600, tags: [GROWTH_TAG] });
