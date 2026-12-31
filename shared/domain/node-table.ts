import type {
  OutlineNode as N,
  Column,
  NodeView,
  TableGrid,
  NodeChange,
} from "./outline.d.ts";
import type { Transaction } from "./model.ts";
import { rankBetween, ranksBetween } from "./rank.ts";

type Get = (id: string) => N;
export function column(name: string, id: string = crypto.randomUUID()): Column {
  return { name, id, width: 155, align: "left" };
}
export function freshView(): NodeView {
  return { mode: "outline", columns: [column("名称", "title")] };
}
export function validView(v: NodeView) {
  return (
    !!v &&
    (v.mode === "table" || v.mode === "outline") &&
    Array.isArray(v.columns) &&
    v.columns.length > 0 &&
    v.columns[0]?.id === "title" &&
    v.columns.every(
      (c) =>
        c &&
        typeof c.id === "string" &&
        c.id &&
        typeof c.name === "string" &&
        c.name.trim() &&
        Number.isFinite(c.width) &&
        c.width >= 60 &&
        c.width <= 2000 &&
        ["left", "center", "right"].includes(c.align) &&
        (c.original === undefined || typeof c.original === "string"),
    ) &&
    new Set(v.columns.map((c) => c.id)).size === v.columns.length &&
    new Set(v.columns.map((c) => c.name)).size === v.columns.length &&
    (!v.legacy || typeof v.legacy.header === "boolean")
  );
}
export function asText(x: N) {
  return x.property ? x.property.name + "：" + x.t : x.t;
}
export function propertyInput(t: string) {
  const m = /^([^\n]+?)(?:::|：：)([\s\S]*)$/.exec(t);
  return m?.[1].trim() ? { name: m[1].trim(), value: m[2].trim() } : undefined;
}
export function field(row: N, col: Column, get: Get) {
  if (col.id === "title") return row;
  for (const id of row.c) {
    const x = get(id);
    if (x?.property?.id === col.id) return x;
  }
}
export function project(x: N, get: Get): TableGrid {
  const cols = x.view.columns;
  return {
    header: true,
    widths: cols.map((c) => c.width),
    align: cols.map((c) => c.align),
    cells: [
      cols.map((c) => c.name),
      ...x.c.map((id) => {
        const row = get(id),
          values = new Map<string, string>();
        for (const k of row.c) {
          const a = get(k);
          if (a.property) values.set(a.property.id, a.t);
        }
        return cols.map((c, j) => (j ? (values.get(c.id) ?? "") : row.t));
      }),
    ],
  };
}
export function renameColumn(
  tx: Transaction,
  x: N,
  j: number,
  name: string,
  get: Get,
) {
  const cols = x.view.columns,
    c = cols[j];
  if (!name.trim() || cols.some((other, i) => i !== j && other.name === name))
    throw Error("列名不能为空或重复");
  if (j)
    for (const id of x.c) {
      const a = field(get(id), c, get);
      if (a) tx.patch(a.id, { property: { id: c.id, name } });
    }
  const columns = cols.slice();
  columns[j] = { ...c, name };
  tx.patch(x.id, { view: { ...x.view, columns } });
}
export function convertTable(x: N, ids: (suffix: string) => string) {
  const g = x.table,
    used = new Set<string>();
  const columns = g.widths.map((width, j) => {
    const raw = g.header ? g.cells[0][j] : "";
    const base = raw.trim() || (j ? "属性 " + j : "名称");
    let name = base,
      i = 2;
    while (used.has(name)) name = base + " (" + i++ + ")";
    used.add(name);
    return {
      ...column(name, j ? ids("f" + j) : "title"),
      width,
      align: g.align[j],
      ...(g.header && raw !== name ? { original: raw } : {}),
    };
  });
  const parent: N = { ...x, c: [] };
  delete parent.kind;
  delete parent.table;
  const group: N = x.c.length
    ? {
        id: ids("group"),
        p: x.id,
        rank: rankBetween(null, null),
        t: "表格内容",
        c: [],
      }
    : parent;
  const out = [parent];
  if (group !== parent) {
    parent.c = [group.id, ...x.c];
    out.push(group);
  }
  group.view = {
    mode: "table",
    columns,
    legacy: { header: g.header, layout: g.layout },
  };
  const start = g.header ? 1 : 0;
  const rowRanks = ranksBetween(
    null,
    null,
    Math.max(0, g.cells.length - start),
  );
  for (let r = start; r < g.cells.length; r++) {
    const vals = g.cells[r],
      row: N = {
        id: ids("r" + r),
        p: group.id,
        rank: rowRanks[r - start],
        c: [],
        t: vals[0],
      };
    group.c.push(row.id);
    out.push(row);
    const propCols = [];
    for (let j = 1; j < vals.length; j++) if (vals[j] !== "") propCols.push(j);
    const propRanks = ranksBetween(null, null, propCols.length);
    propCols.forEach((j, k) => {
      const { id, name } = columns[j],
        key = ids("r" + r + "c" + j);
      row.c.push(key);
      out.push({
        id: key,
        p: row.id,
        rank: propRanks[k],
        c: [],
        t: vals[j],
        property: { id, name },
      });
    });
  }
  return out;
}
export function expandTables(nodes: N[]) {
  return nodes.flatMap((x) =>
    x.kind === "table" ? convertTable(x, () => crypto.randomUUID()) : [x],
  );
}
export function planTables(rows: N[]): NodeChange[] {
  const map = new Map(rows.map((x) => [x.id, x])),
    changes: NodeChange[] = [];
  for (const x of rows)
    if (x.kind === "table") {
      const g = x.table;
      const batch = convertTable(x, (s) => "grid:" + x.id + ":" + s);
      if (x.c.length) {
        const firstExistingRank = map.get(x.c[0])?.rank || "V";
        batch[1].rank = rankBetween(null, firstExistingRank);
      }
      for (const n of batch) {
        if (n.id.length > 256 || (n !== batch[0] && map.has(n.id)))
          throw Error("表格迁移编号冲突，原库未修改");
        changes.push([n.id, map.get(n.id), n]);
        map.set(n.id, n);
      }
      const group = batch[x.c.length ? 1 : 0],
        v = group.view,
        check = project(group, (id) => map.get(id));
      if (!g.header) check.cells.shift();
      else check.cells[0] = v.columns.map((c) => c.original ?? c.name);
      for (const key of ["cells", "align", "widths"] as const)
        if (JSON.stringify(check[key]) !== JSON.stringify(g[key]))
          throw Error("表格迁移核对失败");
    }
  return changes;
}

// Rebind only touched records on paste, move or indentation. A conflicting
// destination must not silently replace a value or create a hidden property.
export function bindRecord(
  row: N,
  group: N,
  get: Get,
  tx: Pick<Transaction, "patch">,
) {
  if (!row?.c.length) return;
  const names = new Set<string>();
  for (const id of row.c) {
    const child = get(id),
      prop = child?.property;
    if (!prop) continue;
    if (names.has(prop.name)) throw Error("此记录已有同名属性，请先改名");
    names.add(prop.name);
    if (!group) continue;
    const owner = get(group.id),
      view = owner.view ?? freshView();
    let col = view.columns.find((c) => c.name === prop.name);
    if (col?.id === "title") throw Error("属性与标题列同名，请先改名");
    if (!col) {
      col = column(
        prop.name,
        view.columns.some((c) => c.id === prop.id) ? undefined : prop.id,
      );
      tx.patch(owner.id, {
        view: { ...view, columns: [...view.columns, col] },
      });
    }
    if (col.id !== prop.id)
      tx.patch(child.id, { property: { id: col.id, name: col.name } });
  }
}
