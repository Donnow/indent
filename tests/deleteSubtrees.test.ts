import { expect, test } from "vitest";
import { Outline } from "../shared/domain/model.ts";
import { createHistory } from "../src/document/history.ts";

function fixture() {
  const model = new Outline([
    { id: "home", p: null, c: ["a", "b"], t: "首页" },
    { id: "a", p: "home", c: ["child"], t: "甲" },
    { id: "child", p: "a", c: ["hidden"], fold: true, t: "折叠" },
    { id: "hidden", p: "child", c: [], t: "隐藏", star: true },
    { id: "b", p: "home", c: [], t: "乙" },
  ]);
  return model;
}
test("祖先和后代乱序重复选中，隐藏后代和索引一起删除，单次撤销还原", () => {
  const model = fixture(),
    history = createHistory();
  const changes = model.change((tx) =>
    expect(tx.removeSubtrees(["child", "a", "a"])).toBe("home"),
  );
  expect(changes).toHaveLength(4);
  history.record({ changes, current: "home", group: "", label: "批量删除" });
  expect(model.rows.get("home").c).toEqual(["b"]);
  expect(model.search("隐藏").size).toBe(0);
  expect(model.stars.size).toBe(0);
  history.restore(model);
  expect(model.rows.get("home").c).toEqual(["a", "b"]);
  expect(model.rows.get("child").fold).toBe(true);
  expect(model.stars.has("hidden")).toBe(true);
  expect(model.search("隐藏").has("a")).toBe(true);
  expect(history.restore(model)).toBeUndefined();
});
test("根节点或过期选择使整次操作无效，不产生部分删除", () => {
  for (const ids of [["a", "home"], ["b", "gone"], []]) {
    const model = fixture();
    expect(model.change((tx) => tx.removeSubtrees(ids))).toEqual([]);
    expect(model.rows.size).toBe(5);
    expect(model.rows.get("home").c).toEqual(["a", "b"]);
  }
});
test("同时删除不同父节点的孩子，保留父节点与兄弟顺序", () => {
  const model = fixture();
  model.change((tx) => tx.removeSubtrees(["child", "b"]));
  expect(model.rows.get("home").c).toEqual(["a"]);
  expect(model.rows.get("a").c).toEqual([]);
  expect(model.rows.size).toBe(2);
});
