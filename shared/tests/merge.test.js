import { test } from "vitest";
import assert from "node:assert/strict";
import { mergeNode, reconcile } from "@indent/shared/domain/merge.js";
import { grid } from "@indent/shared/domain/table-data.js";
const b = { id: "home", p: null, c: [], t: "学习 Go" };
test("合并首尾不同编辑，拒绝同位置重写", () => {
  const m = mergeNode(
    b,
    { ...b, t: "今天学习 Go" },
    { ...b, t: "学习 Go 语言", star: true },
  );
  assert.equal(m.value.t, "今天学习 Go 语言");
  assert.equal(m.value.star, true);
  assert.deepEqual(mergeNode(b, { ...b, t: "甲" }, { ...b, t: "乙" }).fields, [
    "t",
  ]);
});
test("表格单元格与并发新增子节点", () => {
  const base = { ...b, kind: "table", table: grid() };
  const l = structuredClone(base),
    r = structuredClone(base);
  l.table.cells[0][0] = "左";
  r.table.cells[1][1] = "右";
  l.c = ["l"];
  r.c = ["r"];
  const { value } = mergeNode(base, l, r);
  assert.deepEqual(value.c, ["r", "l"]);
  assert.equal(value.table.cells[0][0], "左");
  assert.equal(value.table.cells[1][1], "右");
});
test("删除与离线编辑冲突不自动复活", () => {
  const x = { id: "x", p: "home", c: [], t: "甲" };
  const out = reconcile(
    new Map([
      ["home", { ...b, c: ["x"] }],
      ["x", { ...x, t: "乙" }],
    ]),
    new Map([["x", x]]),
    new Map([
      ["home", b],
      ["x", null],
    ]),
  );
  assert.ok(out.structural);
  assert.equal(out.conflicts.length, 1);
});
test("两端重排同一组子节点时明确提示结构冲突", () => {
  const root = { ...b, c: ["a", "b", "c"] };
  const local = new Map(
    root.c.map((id) => [id, { id, p: "home", c: [], t: id }]),
  );
  local.set("home", { ...root, c: ["b", "a", "c"] });
  const plan = reconcile(
    local,
    new Map([["home", root]]),
    new Map([["home", { ...root, c: ["a", "c", "b"] }]]),
  );
  assert.deepEqual(plan.conflicts[0].fields, ["c"]);
  assert.ok(plan.structural);
});
test("代码语言与备注独立合并，语言冲突仅影响 lang", () => {
  const base = { ...b, lang: "js", note: "旧" };
  const l = { ...base, lang: "go" },
    r = { ...base, note: "新" };
  for (const [left, right] of [
    [l, r],
    [r, l],
  ])
    assert.deepEqual(mergeNode(base, left, right), {
      value: { ...l, note: "新" },
      fields: [],
    });
  assert.deepEqual(mergeNode(base, l, { ...r, lang: "ts" }).fields, ["lang"]);
});
test("表格重排与并发编辑不能按原坐标拼接", () => {
  const base = {
    ...b,
    kind: "table",
    table: {
      ...grid(3, 2),
      cells: [
        ["姓名", "分数"],
        ["甲", "0"],
        ["乙", "0"],
      ],
    },
  };
  const r = structuredClone(base);
  r.table.cells[1][1] = "100";
  for (const op of ["row", "column", "layout"]) {
    const l = structuredClone(base);
    if (op === "row")
      [l.table.cells[1], l.table.cells[2]] = [
        l.table.cells[2],
        l.table.cells[1],
      ];
    if (op === "column") l.table.cells.forEach((row) => row.reverse());
    if (op === "layout") l.table.layout = "changed";
    for (const [left, right] of [
      [l, r],
      [r, l],
    ]) {
      assert.deepEqual(mergeNode(base, left, right).fields, ["table"]);
      assert.deepEqual(
        mergeNode(base, left, right, "remote").value.table,
        right.table,
      );
    }
  }
});
