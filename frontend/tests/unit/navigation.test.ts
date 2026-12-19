import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { expect, test } from "vitest";
import { Outline } from "@indent/shared/domain/model.ts";
import { visit } from "../../src/shell/navigation.ts";
import { createSearch } from "../../src/shell/search.ts";
import { visibleNodes } from "../../src/features/outline/visibleNodes.ts";

const root: OutlineNode = { id: "home", p: null, c: ["a", "c"], t: "首页" };
const parent = { id: "a", p: "home", c: ["b"], t: "目录", fold: true };
const model = new Outline([
  root,
  parent,
  { id: "b", p: "a", c: [], t: "正文" },
  { id: "c", p: "home", c: [], t: "完成", done: true, task: true },
]);

test("搜索穿透折叠，清除关键词恢复折叠并保留搜索框", () => {
  const search = createSearch();
  search.open("正文");
  expect([...visibleNodes(model, root, search.query, false).positions]).toEqual(
    [
      ["a", 0],
      ["b", 1],
    ],
  );
  search.clear();
  expect(search.active).toBe(true);
  expect([
    ...visibleNodes(model, root, search.query, false).positions.keys(),
  ]).toEqual(["a"]);
  expect([
    ...visibleNodes(model, root, search.query, true).positions.keys(),
  ]).toEqual(["a", "c"]);
});

test("进入节点退出搜索，历史跳转不再压栈，最近访问去重", () => {
  const state = {
    search: createSearch(),
    current: "home",
    recent: ["c", "a"],
    back: [] as string[],
    forward: ["c"],
  };
  state.search.open("正文");
  visit(state, parent);
  expect(state.search.active).toBe(false);
  expect(state.search.query).toBe("");
  expect(state.recent).toEqual(["a", "c"]);
  expect(state.forward).toEqual([]);
  visit(state, root, false);
  expect(state.back).toEqual(["home"]);
});
