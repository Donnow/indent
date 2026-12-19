import { test } from "vitest";
import assert from "node:assert/strict";
import { Outline, migrate, validate } from "@indent/shared/domain/model.ts";
import { parse, markdown, inline } from "../../src/rendering/markdown.js";
import { Heights } from "../../src/ui/window.ts";
const seed = () =>
  migrate({
    id: "home",
    t: "首页",
    c: [{ id: "a", t: "摘录", c: [{ id: "b", t: "中文搜索", c: [] }] }],
  });
test("迁移，搜索，批量删除，撤销和重做", () => {
  const m = new Outline(seed());
  assert.deepEqual([...m.search("文搜")], ["b", "a", "home"]);
  const diff = m.change((tx) => tx.removeSubtrees(["a"]));
  assert.equal(m.search("中文").size, 0);
  m.apply(diff, 1);
  assert.deepEqual([...m.rows.values()], seed());
  m.apply(diff, 2);
  assert.equal(m.rows.size, 1);
});
test("拒绝断链及循环", () => {
  const rows = seed();
  rows[1].c = [];
  assert.throws(() => validate(rows));
  rows[1].c = ["a"];
  assert.throws(() => validate(rows));
});
test("Markdown 嵌套任务、备注和代码围栏", () => {
  const text =
    "- [x] 任务\n  > 说明\n  - ```js\n    const i=1\n      foo()\n    ```\n- 末尾";
  const rows = parse(text);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].p, rows[0].id);
  assert.equal(markdown(rows.map((x) => [x, x.p ? 1 : 0])), text);
  assert.ok(!inline("[链接](javascript:alert(1)) <img>").includes("<img"));
});
test("可变行高定位", () => {
  const heights = new Heights([29, 50, 38]);
  heights.add(1, 10);
  assert.equal(heights.top(2), 89);
  assert.equal(heights.at(88), 1);
  assert.equal(heights.at(89), 2);
});
test("非法图片和表格在本地写入时回滚整个编辑及搜索索引", () => {
  const model = new Outline(seed());
  for (const props of [
    { kind: "image", image: "data:image/png;base64," },
    { kind: "table", table: {} },
  ]) {
    assert.throws(
      () =>
        model.change(({ patch }) => {
          patch("a", { t: "临时改动" });
          patch("b", props);
        }),
      /节点格式/,
    );
    assert.deepEqual([...model.rows.values()], seed());
    assert.equal(model.search("临时").size, 0);
    assert.ok(model.search("摘录").has("a"));
  }
});

test("移动规则拒绝成环和失效锚点，合法移动可以撤销", () => {
  const tree = new Outline(seed());
  for (const args of [
    ["a", "b"],
    ["b", "b"],
    ["b", "home", "gone"],
    ["a", "home", "a"],
    ["home", "b"],
  ]) {
    assert.deepEqual(
      tree.change((tx) => tx.move([args[0]], args[1], args[2])),
      [],
    );
    assert.deepEqual([...tree.rows.values()], seed());
  }
  const changes = tree.change((tx) => tx.move(["b"], "home", "a"));
  assert.deepEqual(tree.rows.get("home").c, ["b", "a"]);
  assert.deepEqual(tree.rows.get("a").c, []);
  assert.equal(tree.rows.get("b").p, "home");
  tree.apply(changes, 1);
  assert.deepEqual([...tree.rows.values()], seed());
});
