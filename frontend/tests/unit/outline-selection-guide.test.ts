import { afterEach, expect, test, vi } from "vitest";
import { Outline } from "@indent/shared/domain/model.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { createEditSession } from "../../src/document/editSession.ts";
import { createOperations } from "../../src/features/outline/operations.ts";
import type { OperationState } from "../../types/ui.d.ts";

class FakeEventTarget {
  private listeners = new Map<string, Set<(ev: unknown) => void>>();
  addEventListener(
    type: string,
    fn: (ev: unknown) => void,
    options?: { signal?: AbortSignal },
  ) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
    options?.signal?.addEventListener("abort", () => set?.delete(fn), {
      once: true,
    });
  }
  dispatch(type: string, ev: unknown) {
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
}

function makeFakeRow(index: number) {
  const row = {
    dataset: { index: String(index) } as Record<string, string>,
    closest: (selector: string) => (selector === "article .row" ? row : null),
    scrollIntoView: vi.fn(),
  };
  return row;
}

function setup() {
  const model = new Outline([
    { id: "home", p: null, c: ["n1", "n9"], t: "首页" },
    { id: "n1", p: "home", c: ["n2", "n7"], t: "顶层一" },
    { id: "n2", p: "n1", c: ["n3", "n6"], t: "二级一" },
    { id: "n3", p: "n2", c: ["n4", "n5"], t: "三级一" },
    { id: "n4", p: "n3", c: [], t: "四级一" },
    { id: "n5", p: "n3", c: [], t: "四级二" },
    { id: "n6", p: "n2", c: [], t: "三级二" },
    { id: "n7", p: "n1", c: ["n8"], t: "二级二" },
    { id: "n8", p: "n7", c: [], t: "三级三" },
    { id: "n9", p: "home", c: [], t: "顶层二" },
  ]);
  const session = createEditSession(
    model,
    { commit: vi.fn(async () => {}) },
    {
      bookmark: () => ({ current: "home" }),
      status: vi.fn(),
      committed: vi.fn(),
      failed: vi.fn(),
    },
  );
  const items: { id: string; d: number }[] = [];
  const positions = new Map<string, number>();
  for (const [node, depth] of model.walk("home")) {
    if (!depth) continue;
    positions.set(node.id, items.length);
    items.push({ id: node.id, d: depth - 1 });
  }

  const styleMap = new Map<string, string>();
  const mounted = new Map<number, ReturnType<typeof makeFakeRow>>();
  for (let i = 0; i < items.length; i++) mounted.set(i, makeFakeRow(i));

  const page = new FakeEventTarget();
  const state = {
    current: "home",
    model,
    session,
    positions,
    selection: null,
    drag: null,
    page: Object.assign(page, {
      contains: () => true,
    }) as unknown as HTMLElement,
    list: {
      items,
      mounted,
      mount: (i: number) => mounted.get(i),
      container: {
        style: {
          setProperty: (k: string, v: string) => styleMap.set(k, v),
          removeProperty: (k: string) => styleMap.delete(k),
        },
      },
    },
    search: { clear: vi.fn() },
    get: (id: string) => model.rows.get(id),
    parent: (x: OutlineNode) => model.rows.get(x.p),
    here: () => model.rows.get("home"),
    savePreferences: vi.fn(),
    message: vi.fn(),
    go: vi.fn(),
    focusNode: vi.fn(),
    render: vi.fn(),
    change: (...args: Parameters<typeof session.edit>) => session.edit(...args),
  } as unknown as OperationState;

  const ops = createOperations(state);
  return { state, ops, items, mounted, styleMap, page };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test("聚焦缩进引导线仅沿直属父节点可见子树贯通，顶层与多选时清空", () => {
  const { ops, items, mounted, styleMap } = setup();
  const activeIds = () =>
    items
      .filter((_, i) => "activeGuide" in mounted.get(i).dataset)
      .map((x) => x.id);

  // 顶层节点（depth = 0）无父级引导线
  ops.syncActiveGuide(0);
  expect(styleMap.get("--active-guide-col")).toBeUndefined();
  expect(activeIds()).toEqual([]);

  // 聚焦三级节点 n3（depth = 2，直属父级 n2 位于 col = 1）：贯通 n2 的全部可见后代（n3、n4、n5、n6）
  ops.syncActiveGuide(2);
  expect(styleMap.get("--active-guide-col")).toBe("1");
  expect(activeIds()).toEqual(["n3", "n4", "n5", "n6"]);
  expect(ops.isActiveGuide("n2")).toBe(false);
  expect(ops.isActiveGuide("n4")).toBe(true);
  expect(ops.isActiveGuide("n8")).toBe(false);

  // 聚焦四级节点 n4（depth = 3，直属父级 n3 位于 col = 2）：仅贯通 n3 的后代（n4、n5）
  ops.syncActiveGuide(3);
  expect(styleMap.get("--active-guide-col")).toBe("2");
  expect(activeIds()).toEqual(["n4", "n5"]);

  // 跨层多选生效时自动清除单行聚焦引导线，并保留最浅选区深度
  ops.select(1, 4);
  expect(styleMap.get("--active-guide-col")).toBeUndefined();
  expect(styleMap.get("--pick-depth")).toBe("1");
  expect(activeIds()).toEqual([]);
  expect(ops.isActiveGuide("n4")).toBe(false);
  expect(mounted.get(1).dataset.pick).toBe("start");
  expect(mounted.get(2).dataset.pick).toBe("middle");
  expect(mounted.get(4).dataset.pick).toBe("end");

  // 退出多选并重新同步焦点后恢复直属父级引导线
  ops.select();
  ops.syncActiveGuide(3);
  expect(styleMap.get("--active-guide-col")).toBe("2");
  expect(activeIds()).toEqual(["n4", "n5"]);
});

test("鼠标拖选遵守 6px 纵向防误触阈值，释放或取消后清理拖拽态", () => {
  const { state, ops, mounted } = setup();
  const doc = new FakeEventTarget();
  let hitRow = mounted.get(2);

  class FakeElement {}
  class FakeHTMLElement extends FakeElement {}
  Object.setPrototypeOf(mounted.get(1), FakeHTMLElement.prototype);
  Object.setPrototypeOf(mounted.get(2), FakeHTMLElement.prototype);

  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("HTMLElement", FakeHTMLElement);
  vi.stubGlobal("document", {
    addEventListener: doc.addEventListener.bind(doc),
    elementFromPoint: () => hitRow,
    activeElement: null,
  });

  const controller = new AbortController();
  ops.bindSelectionEvents(controller.signal);

  // 鼠标拖选 6px 纵向防误触阈值，释放或取消后清理拖拽态
  state.drag = { index: 1, x: 100, y: 100, active: false };
  doc.dispatch("pointermove", { buttons: 1, clientX: 160, clientY: 105 });
  expect(state.selection).toBeNull();
  expect(state.drag.active).toBe(false);

  // 纵向位移达到 6px 后立即进入拖选
  doc.dispatch("pointermove", { buttons: 1, clientX: 160, clientY: 106 });
  expect(state.drag.active).toBe(true);
  expect(state.selection).toEqual({ a: 1, b: 2 });

  // 拖回起始行清空选区
  hitRow = mounted.get(1);
  doc.dispatch("pointermove", { buttons: 1, clientX: 160, clientY: 100 });
  expect(state.selection).toBeNull();

  // pointercancel 与 pointerup 均重置 drag 状态
  doc.dispatch("pointercancel", {});
  expect(state.drag).toBeNull();

  state.drag = { index: 1, x: 100, y: 100, active: true };
  doc.dispatch("pointerup", {});
  expect(state.drag).toBeNull();

  controller.abort();
});
