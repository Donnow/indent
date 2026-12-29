import { make, type Transaction } from "./model.ts";
import { column, field, asText } from "./node-table.ts";
import type { OutlineNode as N, Column } from "./outline.d.ts";
type Get = (id: string) => N;
export function writeCell(
  tx: Transaction,
  row: N,
  col: Column,
  value: string,
  get: Get,
) {
  const a = field(row, col, get);
  if (!a) {
    if (value)
      tx.insert(row.id, row.c.length, [
        make(value, { property: { id: col.id, name: col.name } }),
      ]);
  } else if (a.t !== value) {
    if (
      !value &&
      a.property &&
      !a.c.length &&
      a.note == null &&
      !a.task &&
      !a.star &&
      !a.kind &&
      !a.view &&
      !a.lang &&
      !a.done &&
      !a.bold
    )
      tx.removeSubtrees([a.id]);
    else tx.patch(a.id, { t: value });
  }
}
export function removeColumn(tx: Transaction, p: N, index: number, get: Get) {
  if (!index) return;
  const columns = p.view.columns.slice(),
    [c] = columns.splice(index, 1);
  for (const id of p.c) {
    const a = field(get(id), c, get);
    if (a) tx.patch(a.id, { t: asText(a), property: undefined });
  }
  tx.patch(p.id, { view: { ...p.view, columns } });
}
export function fillCells(
  tx: Transaction,
  p: N,
  top: number,
  left: number,
  values: string[][],
  get: Get,
) {
  const cols = p.view.columns.slice();
  const width = values.reduce(
    (n, row) => Math.max(n, left + row.length),
    cols.length,
  );
  while (cols.length < width) {
    let i = cols.length,
      name = "属性 " + i;
    while (cols.some((c) => c.name === name)) name = "属性 " + ++i;
    cols.push(column(name));
  }
  if (!top) {
    for (const [k, s] of values[0].entries()) {
      const j = left + k;
      cols[j] = { ...cols[j], name: s.trim() || (j ? "属性 " + j : "名称") };
    }
    if (new Set(cols.map((c) => c.name)).size !== cols.length)
      throw Error("列名重复，请修改后重试");
    for (const id of p.c)
      for (const key of get(id).c) {
        const a = get(key);
        if (!a.property) continue;
        const c = cols.find((c) => c.id === a.property.id);
        if (c && c.name !== a.property.name)
          tx.patch(key, { property: { id: c.id, name: c.name } });
      }
  }
  if (!top || cols.length !== p.view.columns.length)
    tx.patch(p.id, { view: { ...p.view, columns: cols } });
  const extra = Array.from(
    { length: Math.max(0, top + values.length - 1 - p.c.length) },
    () => make(),
  );
  if (extra.length) tx.insert(p.id, p.c.length, extra);
  values.forEach((line, i) => {
    const r = top + i - 1;
    if (r < 0) return;
    const id = get(p.id).c[r];
    line.forEach((v, j) => writeCell(tx, get(id), cols[left + j], v, get));
  });
}
