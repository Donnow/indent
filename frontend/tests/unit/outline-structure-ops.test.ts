import { expect, test, vi } from "vitest";
import { Outline } from "@indent/shared/domain/model.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { createEditSession } from "../../src/document/editSession.ts";
import { createOperations } from "../../src/features/outline/operations.ts";
import type { OperationState } from "../../types/ui.d.ts";

function setup(hiddenIds: string[] = []) {
  const model = new Outline([
    { id: "home", p: null, c: ["a", "b", "c"], t: "首页" },
    { id: "a", p: "home", c: ["a1"], t: "甲" },
    { id: "a1", p: "a", c: [], t: "甲子" },
    { id: "b", p: "home", c: [], t: "乙", done: hiddenIds.includes("b") },
    { id: "c", p: "home", c: [], t: "丙" },
  ]);
  const commit = vi.fn(async () => {});
  const session = createEditSession(
    model,
    { commit },
    {
      bookmark: () => ({ current: "home" }),
      status: vi.fn(),
      committed: vi.fn(),
      failed: vi.fn(),
    },
  );
  const hidden = new Set(hiddenIds);
  const positions = new Map<string, number>();
  const syncPositions = () => {
    positions.clear();
    let i = 0;
    for (const [node] of model.walk("home")) {
      if (node.id === "home" || hidden.has(node.id)) continue;
      positions.set(node.id, i++);
    }
  };
  syncPositions();

  const focusNode = vi.fn();
  const state = {
    current: "home",
    model,
    session,
    positions,
    selection: null,
    drag: null,
    page: {} as HTMLElement,
    list: { items: [], mounted: new Map(), container: { style: {} } },
    search: { clear: vi.fn() },
    get: (id: string) => model.rows.get(id),
    parent: (x: OutlineNode) => model.rows.get(x.p),
    here: () => model.rows.get("home"),
    savePreferences: vi.fn(),
    message: vi.fn(),
    go: vi.fn(),
    focusNode,
    render: syncPositions,
    change: (...args: Parameters<typeof session.edit>) => session.edit(...args),
  } as unknown as OperationState;

  const ops = createOperations(state);
  return { model, session, ops, focusNode };
}

test("缩进、反缩进与同级上下移动遵守边界并更新撤销/重做状态", async () => {
  const { model, session, ops, focusNode } = setup();
  expect(session.canUndo()).toBe(false);
  expect(session.canRedo()).toBe(false);

  expect(ops.canIndent(model.rows.get("a"))).toBe(false);
  expect(ops.canOutdent(model.rows.get("a"))).toBe(false);
  expect(ops.canMoveSibling(model.rows.get("a"), -1)).toBe(false);
  expect(ops.canMoveSibling(model.rows.get("a"), 1)).toBe(true);

  expect(ops.canIndent(model.rows.get("b"))).toBe(true);
  expect(ops.canOutdent(model.rows.get("a1"))).toBe(true);
  expect(ops.canMoveSibling(model.rows.get("c"), 1)).toBe(false);

  // 缩进 b 到 a 下方，并在非编辑态菜单模式下不强行聚焦
  expect(ops.indent(model.rows.get("b"), false, false)).toBe(true);
  expect(model.rows.get("a").c).toEqual(["a1", "b"]);
  expect(focusNode).not.toHaveBeenCalled();
  expect(session.canUndo()).toBe(true);
  expect(session.canRedo()).toBe(false);

  // 在 a 下方将 b 上移到 a1 前
  expect(ops.moveSibling(model.rows.get("b"), -1, false)).toBe(true);
  expect(model.rows.get("a").c).toEqual(["b", "a1"]);

  // 反缩进 b 回到 home 下（位于 a 之后）
  expect(ops.indent(model.rows.get("b"), true, false)).toBe(true);
  expect(model.rows.get("home").c).toEqual(["a", "b", "c"]);

  // 撤销与重做状态联动
  const undone = session.restore(false);
  expect(undone).toBeDefined();
  await undone.saved;
  expect(model.rows.get("a").c).toEqual(["b", "a1"]);
  expect(session.canRedo()).toBe(true);

  const redone = session.restore(true);
  expect(redone).toBeDefined();
  await redone.saved;
  expect(model.rows.get("home").c).toEqual(["a", "b", "c"]);
  expect(session.canRedo()).toBe(false);
});

test("存在隐藏已完成兄弟时，上下移动直接越过不可见兄弟", () => {
  const { model, ops } = setup(["b"]);
  expect(ops.canMoveSibling(model.rows.get("c"), -1)).toBe(true);
  expect(ops.moveSibling(model.rows.get("c"), -1, false)).toBe(true);
  expect(model.rows.get("home").c).toEqual(["c", "a", "b"]);

  expect(ops.canMoveSibling(model.rows.get("c"), 1)).toBe(true);
  expect(ops.moveSibling(model.rows.get("c"), 1, false)).toBe(true);
  expect(model.rows.get("home").c).toEqual(["a", "c", "b"]);
});
