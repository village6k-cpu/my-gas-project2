import type { GrowthData, Summary } from "./growth";

export type Comparison = GrowthData["recent"][number];
export type Model = NonNullable<Comparison["equipment"]>[number];
export type Sort = "volume" | "rising" | "falling";
export const delta = (item: Model) => item.orders - item.priorOrders;

export function rankModels(items: Model[], sort: Sort, query: string) {
  const key = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s-]/g, "");
  const target = key(query);
  return items
    .filter(
      (item) =>
        key(item.name).includes(target) &&
        (sort === "volume" || (sort === "rising" ? delta(item) > 0 : delta(item) < 0)),
    )
    .sort(
      (a, b) =>
        (sort === "volume" ? 0 : sort === "rising" ? delta(b) - delta(a) : delta(a) - delta(b)) ||
        b.orders - a.orders ||
        b.units - a.units ||
        a.productId - b.productId,
    );
}

// 홈페이지 kitLink와 같은 규격. 현재 공개 목록에서 빠진 품목을 조용히 빼지 않는다.
export function sharedKit(selected: Record<number, number>, items: Model[]) {
  const ids = new Set(items.map((item) => item.productId));
  const rows = Object.entries(selected);
  if (
    !rows.length ||
    rows.length > 100 ||
    rows.some(
      ([id, n]) => !/^[1-9]\d{0,3}$/.test(id) || !ids.has(Number(id)) || !Number.isInteger(n) || n < 1 || n > 999,
    )
  )
    return null;
  return "https://www.village6k.co.kr/rebook?view=team#v1=" + rows.map(([id, n]) => id + "x" + n).join(",");
}

// 동일 길이의 기간을 가정한다. 목표는 실적과 섞지 않고 미확인 금액도 추정하지 않는다.
export function targetGap(s: Pick<Summary, "ticket" | "revenue" | "priced">, target: number) {
  if (!Number.isSafeInteger(target) || target <= 0 || s.revenue === null) return null;
  const gap = Math.max(0, target - s.revenue);
  return {
    gap,
    needed: gap === 0 ? 0 : !s.ticket ? null : Math.ceil((gap * s.priced) / s.revenue),
    progress: (s.revenue / target) * 100,
  };
}
