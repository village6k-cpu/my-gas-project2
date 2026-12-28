export type PriorItem = { name: string; setName: string; isSetHeader: boolean; qty: number };
export type CatalogItem = { id: number; name: string; alias?: string };
const normalize = (s: string) => s.normalize("NFKC").replace(/[\s\u200b]/g, "").toLowerCase();

// 현재 스케줄은 C=D인 행, 과거 일부 거래는 D가 빈 행을 세트 대표로 쓴다.
export function priorLines(items: PriorItem[]) {
  const header = (x: PriorItem) => x.isSetHeader || (!!x.setName && x.name === x.setName);
  const sets = new Set(items.filter(header).map(x => x.setName));
  const orphan = items.some(x => x.setName && !sets.has(x.setName));
  const lines = items.filter(x => !x.setName || header(x) || !sets.has(x.setName))
    .map(x => ({name: (header(x) ? x.setName : x.name).trim(), qty: x.qty}));
  return { lines, orphan };
}

export function repeatSelection(items: PriorItem[], catalog: CatalogItem[]) {
  const { lines, orphan } = priorLines(items);
  if (orphan || !lines.length) return null;
  const ids = new Map<string, number>();
  for (const p of catalog) {
    if (!Number.isInteger(p.id) || p.id < 1 || p.id > 9999) continue;
    for (const value of [p.name,p.alias]) {
      if (!value) continue;
      const key = normalize(value);
      ids.set(key, ids.has(key) && ids.get(key) !== p.id ? 0 : p.id);
    }
  }
  const totals = new Map<number, number>();
  for (const line of lines) {
    const id = ids.get(normalize(line.name));
    if (!id || !Number.isInteger(line.qty) || line.qty < 1) return null;
    const count = (totals.get(id) || 0) + line.qty;
    if (count > 999) return null;
    totals.set(id,count);
  }
  if (totals.size > 100) return null;
  return Array.from(totals, ([id,qty]) => id + "x" + qty).join(",");
}
