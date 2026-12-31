import { test, expect } from "vitest";
import { make, Outline, validate } from "../domain/model.ts";
import {
  planTables,
  project,
  propertyInput,
  renameColumn,
} from "../domain/node-table.ts";
import { fillCells, removeColumn, writeCell } from "../domain/cells.ts";
import { reconcile } from "../domain/merge.js";
import type { NodeChange, OutlineNode as N } from "../domain/outline.d.ts";
function fixture(header = true, children = false) {
  const table = make("行程", {
    id: "trip",
    p: "home",
    kind: "table",
    note: "说明",
    table: {
      header,
      cells: [
        ["地点", "时间", "时间", ""],
        ["京都", "10:00", "**值**\n|", ""],
        ["", "", "", ""],
      ],
      align: ["left", "right", "center", "left"],
      widths: [70, 100, 140, 400],
    },
    c: children ? ["extra"] : [],
  });
  return [
    make("首页", { id: "home", c: ["trip"] }),
    table,
    ...(children ? [make("笔记", { id: "extra", p: "trip" })] : []),
  ];
}
function converted(rows = fixture()) {
  const db = new Outline(rows);
  const changes = planTables(rows);
  db.apply(changes, 2);
  validate([...db.rows.values()]);
  const get = (id: string) => db.rows.get(id);
  return { db, changes, get, group: get("trip") };
}
test("先核对逐格内容，保留旧表、重名列、空行、子树和引用，重复转换为空", () => {
  const old = fixture(true, true),
    before = structuredClone(old);
  const { db, group, get, changes } = converted(old);
  expect(old).toEqual(before);
  expect(group.c[1]).toBe("extra");
  expect(get("extra").p).toBe(group.id);
  const sub = get(group.c[0]),
    g = project(sub, get);
  expect(g.cells[0]).toEqual(["地点", "时间", "时间 (2)", "属性 3"]);
  expect(g.cells.slice(1)).toEqual(old[1].table.cells.slice(1));
  expect(g.widths).toEqual(old[1].table.widths);
  expect(g.align).toEqual(old[1].table.align);
  expect(planTables([...db.rows.values()])).toEqual([]);
  db.apply(changes, 1);
  expect([...db.rows.values()]).toEqual(validate(old));
});
test("无表头首行仍是数据，仅表头不生成假记录，编号冲突中止", () => {
  const rows = fixture(false),
    { get, group } = converted(rows);
  expect(project(group, get).cells.slice(1)).toEqual(rows[1].table.cells);
  const empty = fixture();
  empty[1].table.cells.length = 1;
  expect(converted(empty).group.c).toEqual([]);
  expect(() => planTables([...rows, make("", { id: "grid:trip:r0" })])).toThrow(
    "冲突",
  );
});
test("半角和全角双冒号只拆分一次", () => {
  expect(propertyInput("时间：：09:30")).toEqual({
    name: "时间",
    value: "09:30",
  });
  expect(propertyInput("网址::a::b").value).toBe("a::b");
  expect(propertyInput("时间：09:30")).toBeUndefined();
  expect(propertyInput(" ::x")).toBeUndefined();
});
test("空格按需创建，单格编辑只修改一个节点，删除列可撤销并保留子树", () => {
  const { db, get, group } = converted(),
    r = group.c[1],
    col = group.view.columns[1];
  db.change((tx) => writeCell(tx, get(r), col, "1", get));
  const id = get(r).c[0];
  expect(
    db.change((tx) => writeCell(tx, get(r), col, "2", get)).map((c) => c[0]),
  ).toEqual([id]);
  db.change((tx) => tx.insert(id, 0, [make("说明")]));
  db.change((tx) => renameColumn(tx, group, 1, "时刻", get));
  const del = db.change((tx) => removeColumn(tx, get(group.id), 1, get));
  expect(get(id).t).toBe("时刻：2");
  expect(get(id).property).toBeUndefined();
  expect(get(get(id).c[0]).t).toBe("说明");
  db.apply(del, 1);
  expect(get(id).property.id).toBe(col.id);
  const old = project(get("trip"), get);
  expect(() =>
    db.change((tx) => fillCells(tx, get("trip"), 0, 0, [["一", "一"]], get)),
  ).toThrow();
  expect(project(get("trip"), get)).toEqual(old);
});
test("同一旧库独立升级结果相同，离线编辑不同属性可合并", () => {
  const rows = fixture(),
    a = converted(rows),
    b = converted(structuredClone(rows));
  const base = new Map(rows.map((n) => [n.id, n]));
  const delta = new Map<string, N>();
  for (const [id, , n] of b.changes) {
    delta.set(id, n);
    if (!base.has(id)) base.set(id, null);
  }
  const joined = reconcile(a.db.rows, base, delta, undefined);
  expect(joined.structural).toBe(false);
  expect(joined.conflicts).toEqual([]);
  expect(joined.updates).toEqual([]);
  const record = a.get(a.group.c[0]),
    [first, second] = record.c;
  const original = a.get(first);
  a.db.change((tx) => tx.patch(first, { t: "11:00" }));
  const plan = reconcile(
    a.db.rows,
    new Map([[first, original]]),
    new Map([[second, { ...b.get(second), t: "改动" }]]),
    undefined,
  );
  a.db.apply(plan.updates as NodeChange[], 2);
  expect(project(a.group, a.get).cells[1]).toEqual([
    "京都",
    "11:00",
    "改动",
    "",
  ]);
});

test("多条同名属性同时冲突保留双方不崩溃，并发修改视图记为结构冲突", () => {
  const rows = fixture();
  rows[1].table.cells.push(["奈良", "14:00", "看鹿", ""]);
  const { db, get, group } = converted(rows);
  const [r1, r2] = [get(group.c[0]), get(group.c[2])];
  const p1 = get(r1.c[0]),
    p2 = get(r2.c[0]);
  const base = new Map<string, N>([
    [p1.id, p1],
    [p2.id, p2],
  ]);
  db.change((tx) => {
    tx.patch(p1.id, { t: "09:15" });
    tx.patch(p2.id, { t: "14:15" });
  });
  const delta = new Map<string, N>([
    [p1.id, { ...p1, t: "09:45" }],
    [p2.id, { ...p2, t: "14:45" }],
  ]);
  const both = reconcile(db.rows, base, delta, "both");
  expect(both.structural).toBe(false);
  expect(both.conflicts).toHaveLength(2);
  db.apply(both.updates as NodeChange[], 2);
  validate([...db.rows.values()]);
  const copies = db.rows
    .get("home")
    .c.slice(1)
    .map((id) => db.rows.get(id));
  expect(copies.every((n) => !n.property)).toBe(true);
  expect(copies.map((n) => n.t)).toEqual(["时间：09:45", "时间：14:45"]);

  const viewBase = new Map<string, N>([[group.id, get(group.id)]]);
  db.change((tx) => renameColumn(tx, get(group.id), 0, "城市", get));
  const remoteGroup = {
    ...viewBase.get(group.id),
    view: {
      ...viewBase.get(group.id).view,
      mode: "outline" as const,
    },
  };
  const viewConflict = reconcile(
    db.rows,
    viewBase,
    new Map([[group.id, remoteGroup]]),
    undefined,
  );
  expect(viewConflict.structural).toBe(true);
});

test("跨组移动记录重绑属性列并拒绝标题列或重复属性冲突，大表无损迁移", () => {
  const { db, get, group } = converted();
  const other = make("另一组", { id: "other" });
  db.change((tx) => tx.insert("home", 1, [other]));
  const recordId = group.c[0];
  db.change((tx) => tx.move([recordId], "other"));
  const movedGroup = get("other");
  expect(movedGroup.view.columns.map((c) => c.name)).toEqual([
    "名称",
    "时间",
    "时间 (2)",
  ]);
  validate([...db.rows.values()]);
  db.change((tx) => renameColumn(tx, get("other"), 0, "冲突名", get));
  const incoming = make("冲突记录", { id: "inc", c: ["incp"] });
  const incomingProp = make("值", {
    id: "incp",
    p: "inc",
    property: { id: "f-x", name: "冲突名" },
  });
  expect(() =>
    db.change((tx) => tx.insert("other", 0, [incoming, incomingProp])),
  ).toThrow("标题列同名");

  const bigCells = [
    ["名称", "列1", "列2", "列3", "列4", "列5"],
    ...Array.from({ length: 120 }, (_, i) => [
      `行 ${i}`,
      i % 2 ? `值 ${i}` : "",
      `多行\n${i}`,
      "**粗体**",
      "",
      `末列 ${i}`,
    ]),
  ];
  const bigRows = [
    make("首页", { id: "home", c: ["big"] }),
    make("大表", {
      id: "big",
      p: "home",
      kind: "table",
      table: {
        header: true,
        widths: [120, 120, 140, 110, 90, 130],
        align: ["left", "left", "center", "right", "left", "right"],
        cells: bigCells,
      },
    }),
  ];
  const big = converted(bigRows);
  expect(project(big.get("big"), big.get).cells).toEqual(bigCells);
});
