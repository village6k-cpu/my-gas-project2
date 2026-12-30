"use client";

import { useState } from "react";
import { rankModels, delta, sharedKit, type Comparison, type Sort } from "@/lib/domain/growthPlan";

export function EquipmentDemand({ row }: { row: Comparison }) {
  const [sort, setSort] = useState<Sort>("volume");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(8);
  const [basket, setBasket] = useState<Record<number, number>>({});
  const [copied, setCopied] = useState("");
  const items = row.equipment;
  const after = row.after;
  if (!after || !items)
    return (
      <p className="py-6 text-sm text-ink-mute">
        {!after
          ? "첫 마감 후 장비 수요를 비교합니다."
          : "장비 내역 또는 홈페이지 목록을 확인하지 못했습니다. 잠시 후 새로고침해 주세요."}
      </p>
    );
  const ranked = rankModels(items, sort, search);
  const url = sharedKit(basket, items);
  const count = Object.keys(basket).length;
  const max = Math.max(1, ...ranked.map((r) => r.orders));
  const picked = items.filter((i) => basket[i.productId]);
  const suggestions = picked
    .flatMap((base) =>
      (row.together[base.productId] ?? []).flatMap(({ id, count }) => {
        const item = items.find((i) => i.productId === id);
        return item && !basket[id] ? [{ item, base, count }] : [];
      }),
    )
    .sort((a, b) => b.count - a.count)
    .filter((s, i, all) => all.findIndex((x) => x.item.productId === s.item.productId) === i)
    .slice(0, 3);

  function change(id: number, qty: number) {
    const next = { ...basket };
    if (qty > 0) next[id] = qty;
    else delete next[id];
    setBasket(next);
    setCopied("");
  }
  return (
    <section className="mt-4">
      <h2 className="text-lg font-extrabold">장비별 예약 수요</h2>
      <p className="mt-1 text-xs leading-relaxed text-ink-mute">
        공개 목록과 일치한 수량 {after.catalogUnits}/{after.units}개 · 이전 {row.before.catalogUnits}/
        {row.before.units}개<br />
        같은 예약에서 한 품목은 수량과 관계없이 1건입니다.
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-4 text-[13px]" role="group" aria-label="장비 정렬">
          {(
            [
              ["volume", "예약 많은 순"],
              ["rising", "증가"],
              ["falling", "감소"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              aria-pressed={sort === v}
              onClick={() => {
                setSort(v);
                setLimit(8);
              }}
              className={
                "py-2 font-bold " + (v === sort ? "text-brand-700 underline underline-offset-4" : "text-ink-mute")
              }
            >
              {label}
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label="장비 검색"
          className="w-full min-w-0 rounded-md border border-line px-3 py-1.5 text-base sm:w-44"
          placeholder="장비명 검색"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(8);
          }}
        />
      </div>
      {!!count && (
        <a
          href="#sales-kit"
          className="mt-2 block rounded-md bg-brand-50 px-3 py-2 text-[13px] font-bold text-brand-700"
        >
          견적 구성 {count}종 · 수량과 함께 대여한 장비 보기 ↓
        </a>
      )}
      <table className="mt-3 w-full table-fixed text-right text-xs tabular-nums">
        <caption className="sr-only">
          장비별 이전 예약 건수와 선택 기간의 예약 건수, 건수 증감과 선택 기간 수량
        </caption>
        <thead className="border-b border-line text-ink-mute">
          <tr>
            <th className="pb-2 text-left font-semibold">장비 ({ranked.length})</th>
            <th className="w-[13%] pb-2">이전</th>
            <th className="w-[13%] pb-2">예약</th>
            <th className="w-[13%] pb-2">증감</th>
            <th className="w-[13%] pb-2">수량</th>
            <th className="w-10 pb-2">담기</th>
          </tr>
        </thead>
        <tbody>
          {ranked.slice(0, limit).map((item) => (
            <tr key={item.productId} className="border-b border-line/70">
              <th scope="row" className="py-2.5 text-left">
                <a
                  href={"https://www.village6k.co.kr/product/" + item.productId}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block break-words text-[13px] font-semibold hover:underline"
                >
                  {item.name}
                </a>
                <div className="mt-1 h-[3px] w-full bg-paper" aria-hidden>
                  <div className="h-full bg-brand-400" style={{ width: (item.orders / max) * 100 + "%" }} />
                </div>
              </th>
              <td className="text-ink-mute">{item.priorOrders}</td>
              <td className="text-sm font-extrabold">{item.orders}</td>
              <td
                className={
                  delta(item) > 0
                    ? "font-bold text-checkin-fg"
                    : delta(item) < 0
                      ? "font-bold text-attention-fg"
                      : "text-ink-mute"
                }
              >
                {delta(item) > 0 ? "+" : ""}
                {delta(item)}
              </td>
              <td>{item.units}</td>
              <td>
                <button
                  type="button"
                  onClick={() => change(item.productId, basket[item.productId] ? 0 : 1)}
                  aria-label={item.name + (basket[item.productId] ? " 구성에서 빼기" : " 구성에 담기")}
                  aria-pressed={!!basket[item.productId]}
                  disabled={count >= 100 && !basket[item.productId]}
                  className={
                    "my-1 inline-flex h-8 w-8 items-center justify-center rounded-md text-base font-bold " +
                    (basket[item.productId] ? "bg-ink text-white" : "bg-paper text-ink")
                  }
                >
                  {basket[item.productId] ? "✓" : "+"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!ranked.length && (
        <p className="py-5 text-center text-sm text-ink-mute">해당 조건에 맞는 장비가 없습니다.</p>
      )}
      {ranked.length > limit && (
        <button
          className="w-full py-3 text-[13px] font-semibold text-ink-mute"
          onClick={() => setLimit((n) => n + 12)}
        >
          장비 더 보기 ({limit}/{ranked.length})
        </button>
      )}
      <div id="sales-kit" className="mt-4 scroll-mt-28 rounded-lg bg-paper p-3 text-[13px]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-extrabold">견적 구성 · {count}종</h3>
          {!!count && (
            <button
              onClick={() => {
                setBasket({});
                setCopied("");
              }}
              className="py-1 text-xs font-semibold underline"
            >
              비우기
            </button>
          )}
        </div>
        {!count && <p className="mt-1 text-ink-mute">표에서 +를 눌러 홈페이지에서 열리는 장비 목록을 만드세요.</p>}
        {picked.map(({ productId: id, name }) => (
          <div className="mt-2 flex items-center justify-between gap-3" key={id}>
            <span>{name}</span>
            <span className="flex shrink-0 items-center gap-1.5">
              <button
                className="h-8 w-8 rounded bg-white"
                aria-label={name + " 수량 줄이기"}
                onClick={() => change(id, basket[id] - 1)}
              >
                −
              </button>
              <b>{basket[id]}</b>
              <button
                className="h-8 w-8 rounded bg-white"
                aria-label={name + " 수량 늘리기"}
                disabled={basket[id] >= 999}
                onClick={() => change(id, basket[id] + 1)}
              >
                +
              </button>
            </span>
          </div>
        ))}
        {!!suggestions.length && url && count < 100 && (
          <div className="mt-3 border-y border-line py-2">
            <h4 className="font-bold">같은 예약에 자주 담긴 장비</h4>
            {suggestions.map(({ item, base, count }) => (
              <button
                type="button"
                key={item.productId}
                onClick={() => change(item.productId, 1)}
                className="flex w-full items-center justify-between gap-2 py-2 text-left"
              >
                <span>
                  <b>{item.name}</b>
                  <span className="block text-xs text-ink-mute">
                    {base.name} 예약 {base.orders}건 중 {count}건
                  </span>
                </span>
                <span className="shrink-0 font-bold text-brand-700">+ 담기</span>
              </button>
            ))}
          </div>
        )}
        {count > 0 && !url && (
          <p role="alert" className="mt-2 text-attention-fg">
            목록에서 빠진 장비가 있습니다. 비우고 다시 담아 주세요.
          </p>
        )}
        {url && (
          <>
            <p className="my-2 text-xs leading-relaxed text-ink-mute">
              품목과 수량만 공유됩니다. 대여 일자별 재고와 최종 금액은 별도로 확인하세요.
            </p>
            <div className="flex gap-2 text-center font-bold">
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 rounded-md border border-line bg-white p-2.5"
              >
                구성 미리보기
              </a>
              <button
                className="flex-1 rounded-md bg-ink p-2.5 text-white"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(url);
                    setCopied(url);
                  } catch {
                    setCopied("manual");
                  }
                }}
              >
                링크 복사
              </button>
            </div>
            {copied === url && (
              <p role="status" className="mt-2">
                구성 링크를 복사했습니다.
              </p>
            )}
            {copied === "manual" && (
              <input
                aria-label="직접 복사할 링크"
                readOnly
                value={url}
                onFocus={(e) => e.currentTarget.select()}
                className="mt-2 w-full rounded border p-2"
              />
            )}
          </>
        )}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-ink-mute">
        예약 건수는 실제 문의 수나 품절로 놓친 수요와 다릅니다. 증설을 검토할 때는{" "}
        <a href="/schedule" className="font-semibold underline">
          장비 일정
        </a>
        에서 겹치는 날짜도 확인하세요.
      </p>
    </section>
  );
}
