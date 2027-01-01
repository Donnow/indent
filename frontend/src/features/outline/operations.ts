import type { OperationState } from "../../../types/ui.d.ts";
import type { Transaction } from "@indent/shared/domain/model.ts";
import { expandTables, asText } from "@indent/shared/domain/node-table.ts";
import { make } from "@indent/shared/domain/model.ts";
import {
  INDENT_CLIPBOARD_MIME,
  serializeClipboardNodes,
} from "../../rendering/clipboard.ts";
import { formatCjkSpacing } from "../../rendering/typography.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";

const DRAG_SELECT_THRESHOLD_PX = 6;

export function createOperations(app: OperationState) {
  let activeGuide: { parentId: string; col: number } | null = null;
  function edit(x: OutlineNode, props: Partial<OutlineNode>) {
    app.change("修改节点", ({ patch }) => patch(x.id, props));
    app.render();
  }

  function star(x: OutlineNode) {
    edit(x, { star: !x.star });
  }

  function taskChange(
    x: OutlineNode,
    label: string,
    fn: (tx: Transaction) => void,
    range?: { a: number; b: number },
  ) {
    const e = document.activeElement;
    const editing = e instanceof HTMLTextAreaElement && e.dataset.node === x.id;
    const pos = editing ? e.selectionStart : x.t.length,
      end = editing ? e.selectionEnd : pos,
      dir = editing ? e.selectionDirection : undefined;
    app.change(label, fn);
    app.render();
    const next = app.focusNode(
      app.get(x.id),
      editing ? e.dataset.field : "t",
      pos,
    );
    if (next && editing) next.setSelectionRange(pos, end, dir);
    if (range && next) select(range.a, range.b);
  }

  function toggleTask(x: OutlineNode, range?: { a: number; b: number }) {
    const nodes = range
      ? app.list.items
          .slice(Math.min(range.a, range.b), Math.max(range.a, range.b) + 1)
          .map((item) => app.get(item.id))
      : [x];
    const task = nodes.some((y) => !y.task);
    taskChange(
      x,
      task ? "转为待办事项" : "转为普通条目",
      ({ patch }) => {
        for (const y of nodes)
          if (!!y.task !== task) patch(y.id, { task, done: task && !!y.done });
      },
      range,
    );
  }

  function complete(x: OutlineNode) {
    taskChange(x, x.done ? "标为未完成" : "标为已完成", ({ patch }) =>
      patch(x.id, { done: !x.done }),
    );
  }

  function fold(x: OutlineNode, value: boolean, deep: boolean) {
    app.change(value ? "折叠" : "展开", ({ patch }) => {
      for (const [y] of app.model.walk(
        x.id,
        () => true,
        () => deep,
      ))
        if ((y.c.length || y.view?.mode === "table") && !!y.fold !== value)
          patch(y.id, { fold: value });
    });
    app.render();
  }

  function openNote(x: OutlineNode) {
    if (x.id !== app.current && !app.positions.has(x.id)) app.go(app.parent(x));
    if (x.note === undefined) edit(x, { note: "" });
    app.focusNode(x, "note");
  }

  function add(p: OutlineNode, i = p.c.length) {
    const x = make();
    app.change("新增", ({ insert }) => insert(p.id, i, [x]));
    app.search.clear();
    app.render();
    app.focusNode(x);
  }

  function removeNodes(ids: string[], selectionStart?: number) {
    const result = app.session.deleteSubtrees(ids);
    if (!result) return;
    const { parentId } = result;
    const batch = selectionStart !== undefined;
    if (!app.get(app.current)) {
      app.current = parentId;
      app.savePreferences();
    }
    app.render();
    if (batch)
      app.focusNode(
        app.get(app.list.items[Math.max(0, selectionStart - 1)]?.id) ||
          app.here(),
      );
  }

  function move(
    ids: string[],
    parentId: string,
    beforeId?: string,
    options?: { label?: string; focus?: boolean },
  ) {
    const active =
      typeof document !== "undefined" ? document.activeElement : null;
    const editing =
      typeof HTMLTextAreaElement !== "undefined" &&
      active instanceof HTMLTextAreaElement &&
      active.dataset.node === ids[0];
    const field = editing ? active.dataset.field : "t";
    const start = editing ? active.selectionStart : null;
    const end = editing ? active.selectionEnd : null;
    const dir = editing ? active.selectionDirection : undefined;
    const label = options?.label ?? (ids.length === 1 ? "移动" : "批量缩进");
    const result = app.change(label, (tx) => tx.move(ids, parentId, beforeId));
    if (!result) return false;
    app.render();
    if (options?.focus === false && !editing) return true;
    const next = app.focusNode(app.get(ids[0]), field, start ?? Infinity);
    if (next && editing && start != null && end != null)
      next.setSelectionRange(start, end, dir);
    return true;
  }

  function findAdjacentSibling(x: OutlineNode, delta: -1 | 1): number {
    if (!x?.p || x.id === app.current) return -1;
    const p = app.parent(x);
    if (!p) return -1;
    const i = p.c.indexOf(x.id);
    if (i < 0) return -1;
    for (let j = i + delta; j >= 0 && j < p.c.length; j += delta) {
      if (app.positions.has(p.c[j])) return j;
    }
    return -1;
  }

  function canIndent(x?: OutlineNode): boolean {
    if (!x?.p || x.id === app.current) return false;
    const p = app.parent(x);
    if (!p) return false;
    const i = p.c.indexOf(x.id);
    return i > 0 && app.positions.has(p.c[i - 1]);
  }

  function canOutdent(x?: OutlineNode): boolean {
    if (!x?.p || x.id === app.current) return false;
    const p = app.parent(x);
    return !!p && p.id !== app.current && !!p.p;
  }

  function canMoveSibling(x: OutlineNode | undefined, delta: -1 | 1): boolean {
    return !!x && findAdjacentSibling(x, delta) >= 0;
  }

  function indent(x: OutlineNode, out: boolean, focus = true) {
    if (out) {
      if (!canOutdent(x)) return false;
      const p = app.parent(x);
      const gp = app.parent(p);
      return move([x.id], p.p, gp.c[gp.c.indexOf(p.id) + 1], { focus });
    }
    if (!canIndent(x)) return false;
    const p = app.parent(x);
    const i = p.c.indexOf(x.id);
    return move([x.id], p.c[i - 1], undefined, { focus });
  }

  function moveSibling(x: OutlineNode, delta: -1 | 1, focus = true) {
    const targetIdx = findAdjacentSibling(x, delta);
    if (targetIdx < 0) return false;
    const p = app.parent(x);
    const beforeId = delta < 0 ? p.c[targetIdx] : p.c[targetIdx + 1];
    return move([x.id], p.id, beforeId, {
      label: delta < 0 ? "上移" : "下移",
      focus,
    });
  }

  function merge(x: OutlineNode) {
    const p = app.parent(x),
      i = p.c.indexOf(x.id),
      prev = app.get(p.c[i - 1]);
    if (!x.t && !x.c.length && !x.note) {
      removeNodes([x.id]);
      app.focusNode(prev || p);
      return;
    }
    if (!prev) {
      indent(x, true);
      return;
    }
    if (
      !app.positions.has(prev.id) ||
      prev.lang != null ||
      prev.kind ||
      prev.property ||
      x.property ||
      prev.view ||
      x.view ||
      x.kind ||
      prev.c.length
    ) {
      app.focusNode(app.get(app.list.items[app.positions.get(x.id) - 1]?.id));
      return;
    }
    app.change("合并", ({ move: moveChildren, patch, put }) => {
      patch(prev.id, {
        t: prev.t + x.t,
        note: [prev.note, x.note].filter(Boolean).join("\n") || undefined,
      });
      if (x.c.length) moveChildren(x.c.slice(), prev.id);
      put(x.id);
    });
    app.render();
    app.focusNode(app.get(prev.id), "t", prev.t.length);
  }

  function duplicate(x: OutlineNode) {
    const ids = new Map();
    for (const [y] of app.model.walk(x.id)) ids.set(y.id, make().id);
    const rows = Array.from(app.model.walk(x.id), ([y]) => ({
      ...y,
      id: ids.get(y.id),
      p: ids.get(y.p),
      c: y.c.map((id) => ids.get(id)),
      ...(y.id === x.id && x.property
        ? { t: asText(x), property: undefined }
        : {}),
      star: false,
    }));
    app.change("创建副本", ({ insert }) =>
      insert(x.p, app.parent(x).c.indexOf(x.id) + 1, rows),
    );
    app.render();
  }

  // Virtual rows can mount out of order, so derive corners from logical indices.
  function selectionPart(i: number) {
    if (!app.selection) return;
    const { a, b } = app.selection;
    const start = Math.min(a, b),
      end = Math.max(a, b);
    if (i < start || i > end) return;
    if (start === end) return "only";
    if (i === start) return "start";
    if (i === end) return "end";
    return "middle";
  }

  // In preorder the shallowest selected depth is on the last row's
  // ancestor chain. Skip entire sibling subtrees, including unmounted rows.
  function selectionDepth(a: number, b: number) {
    const start = Math.min(a, b);
    let item = app.list.items[Math.max(a, b)];
    while (item.d > 0) {
      const parent = app.positions.get(app.get(item.id).p);
      if (parent == null || parent < start) break;
      item = app.list.items[parent];
    }
    return item.d;
  }

  function isDescendantOf(nodeId: string, ancestorId: string): boolean {
    let cur = app.get(nodeId);
    while (cur?.p) {
      if (cur.p === ancestorId) return true;
      if (cur.p === app.current) return false;
      cur = app.get(cur.p);
    }
    return false;
  }

  function isActiveGuide(id: string): boolean {
    return (
      !!activeGuide &&
      !app.selection &&
      isDescendantOf(id, activeGuide.parentId)
    );
  }

  function focusedRowIndex(): number | null {
    if (typeof document === "undefined") return null;
    const activeEl = document.activeElement;
    if (!(activeEl instanceof Element) || !app.page?.contains?.(activeEl))
      return null;
    const row = activeEl.closest("article .row");
    if (!(row instanceof HTMLElement) || row.dataset.index == null) return null;
    return +row.dataset.index;
  }

  function computeActiveGuide(index: number | null) {
    if (index == null || app.selection) return null;
    const item = app.list.items[index];
    if (!item || item.d <= 0) return null;
    const node = app.get(item.id);
    if (!node?.p || node.p === app.current) return null;
    return { parentId: node.p, col: item.d - 1 };
  }

  function syncActiveGuide(index: number | null = focusedRowIndex()) {
    const next = computeActiveGuide(index);
    if (
      next?.parentId === activeGuide?.parentId &&
      next?.col === activeGuide?.col
    )
      return;
    activeGuide = next;
    const style = app.list.container?.style;
    if (style) {
      if (next) style.setProperty("--active-guide-col", String(next.col));
      else style.removeProperty("--active-guide-col");
    }
    for (const [i, row] of app.list.mounted) {
      const item = app.list.items[i];
      const active = !!item && isActiveGuide(item.id);
      if (active) row.dataset.activeGuide = "";
      else delete row.dataset.activeGuide;
    }
  }

  function select(a?: number, b?: number) {
    const next =
      a == null
        ? null
        : { a, b: Math.max(0, Math.min(b, app.list.items.length - 1)) };
    if (next?.a === app.selection?.a && next?.b === app.selection?.b) return;
    app.selection = next;
    const style = app.list.container.style;
    if (next)
      style.setProperty("--pick-depth", String(selectionDepth(next.a, next.b)));
    else style.removeProperty("--pick-depth");
    for (const [i, row] of app.list.mounted) {
      const part = selectionPart(i);
      if (row.dataset.pick === part) continue;
      if (part) row.dataset.pick = part;
      else delete row.dataset.pick;
    }
    syncActiveGuide(next ? null : focusedRowIndex());
    if (app.selection) {
      const row = app.list.mount(app.selection.b);
      row.scrollIntoView({ block: "nearest" });
      const e = typeof document !== "undefined" ? document.activeElement : null;
      if (
        typeof HTMLTextAreaElement !== "undefined" &&
        e instanceof HTMLTextAreaElement
      )
        e.setSelectionRange(e.selectionStart, e.selectionStart);
    }
  }

  function roots() {
    const result = [],
      seen = new Set();
    for (
      let i = Math.min(app.selection.a, app.selection.b);
      i <= Math.max(app.selection.a, app.selection.b);
      i++
    ) {
      const x = app.get(app.list.items[i].id);
      if (!seen.has(x.p)) result.push(x);
      seen.add(x.id);
    }
    return result;
  }

  function deleteSelected() {
    const targets = roots();
    if (targets.length)
      removeNodes(
        targets.map((node) => node.id),
        app.positions.get(targets[0].id),
      );
  }

  function batchIndent(out: boolean) {
    const xs = roots(),
      p = app.parent(xs[0]),
      ids = xs.map((x) => x.id),
      i = p.c.indexOf(ids[0]);
    if (xs.some((x, k) => p.c[i + k] !== x.id))
      return app.message("请选中连续的同级节点");
    const dest = out ? app.parent(p) : app.get(p.c[i - 1]);
    if (!dest || (out && p.id === app.current)) return;
    move(ids, dest.id, out ? dest.c[dest.c.indexOf(p.id) + 1] : undefined);
  }

  function paste(e: HTMLTextAreaElement, rows: OutlineNode[]) {
    if (!rows.length) return;
    rows = expandTables(rows);
    const xs = app.selection ? roots() : [],
      x = xs[0] || app.get(e.dataset.node),
      p = app.parent(x),
      i = p.c.indexOf(x.id);
    let target = rows[0],
      pos = target.t.length;
    app.change("粘贴", (tx) => {
      if (xs.length) {
        tx.removeSubtrees(xs.map((node) => node.id));
        tx.insert(p.id, i, rows);
        return;
      }
      const left = x.t.slice(0, e.selectionStart),
        right = x.t.slice(e.selectionEnd);
      if (!x.t && !x.c.length && !x.note && !x.star && !x.task && !x.bold) {
        tx.removeSubtrees([x.id]);
        tx.insert(p.id, i, rows);
        return;
      }
      if (
        target.lang != null ||
        target.kind ||
        target.view ||
        target.property
      ) {
        tx.patch(x.id, { t: left });
        if (right) rows.push(make(right));
        tx.insert(p.id, i + 1, rows);
        return;
      }
      const first = rows.shift();
      const firstSubtreeIds = new Set<string>([first.id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const y of rows) {
          if (y.p && firstSubtreeIds.has(y.p) && !firstSubtreeIds.has(y.id)) {
            firstSubtreeIds.add(y.id);
            grew = true;
          }
        }
      }
      const firstSubtree = rows
        .filter((y) => firstSubtreeIds.has(y.id))
        .map((y) => (y.p === first.id ? { ...y, p: null } : y));
      const siblingRows = rows.filter((y) => !firstSubtreeIds.has(y.id));
      target = siblingRows.at(-1) || x;
      pos = siblingRows.length ? target.t.length : left.length + first.t.length;
      if (siblingRows.length && right) {
        if (target.lang != null || target.kind) siblingRows.push(make(right));
        else target.t += right;
      }
      tx.patch(x.id, {
        t: left + first.t + (siblingRows.length ? "" : right),
        fold: false,
        ...(first.task ? { task: true, done: first.done } : {}),
        note: [x.note, first.note].filter(Boolean).join("\n") || undefined,
      });
      if (firstSubtree.length) tx.insert(x.id, 0, firstSubtree);
      if (siblingRows.length) tx.insert(p.id, i + 1, siblingRows);
    });
    app.search.clear();
    app.render();
    app.focusNode(app.get(target.id), "t", pos);
  }

  function bindSelectionEvents(signal: AbortSignal) {
    app.page.addEventListener(
      "focusin",
      (ev) => {
        const row =
          ev.target instanceof Element
            ? ev.target.closest("article .row")
            : null;
        syncActiveGuide(
          row instanceof HTMLElement && row.dataset.index != null
            ? +row.dataset.index
            : null,
        );
      },
      { signal },
    );
    app.page.addEventListener(
      "focusout",
      (ev) => {
        const next = ev.relatedTarget;
        if (
          !(next instanceof Element) ||
          !app.page.contains(next) ||
          !next.closest("article .row")
        )
          syncActiveGuide(null);
      },
      { signal },
    );
    document.addEventListener(
      "pointerdown",
      (ev) => {
        if (!ev.shiftKey) select();
      },
      { capture: true, signal },
    );
    document.addEventListener(
      "pointermove",
      (ev) => {
        if (!app.drag || !ev.buttons) return;
        if (!app.drag.active) {
          if (Math.abs(ev.clientY - app.drag.y) < DRAG_SELECT_THRESHOLD_PX)
            return;
          app.drag.active = true;
        }
        const target = document
          .elementFromPoint(ev.clientX, ev.clientY)
          ?.closest("article .row");
        const i =
          target instanceof HTMLElement ? target.dataset.index : undefined;
        if (i != null) {
          if (+i !== app.drag.index) select(app.drag.index, +i);
          else if (app.selection) select();
        }
      },
      { signal },
    );
    for (const name of ["pointerup", "pointercancel"] as const)
      document.addEventListener(
        name,
        () => {
          app.drag = null;
        },
        { signal },
      );
    for (const name of ["copy", "cut"] as const)
      document.addEventListener(
        name,
        (ev) => {
          if (!app.selection || !app.page.contains(document.activeElement))
            return;
          const payload = serializeClipboardNodes(roots(), app.model);
          ev.preventDefault();
          ev.clipboardData?.setData("text/plain", payload.plain);
          ev.clipboardData?.setData("text/html", payload.html);
          ev.clipboardData?.setData("application/x-outline-md", payload.plain);
          ev.clipboardData?.setData(INDENT_CLIPBOARD_MIME, payload.indentJson);
          if (name === "cut") deleteSelected();
        },
        { signal },
      );
  }

  function formatSpacing(root: OutlineNode) {
    let changed = 0;
    app.change("规范中英文空格", ({ patch }) => {
      for (const [node] of app.model.walk(root.id)) {
        if (
          node.lang != null ||
          node.kind === "math" ||
          node.kind === "divider"
        )
          continue;
        const nextT = formatCjkSpacing(node.t);
        const nextNote =
          node.note !== undefined ? formatCjkSpacing(node.note) : undefined;
        if (nextT !== node.t || nextNote !== node.note) {
          patch(node.id, {
            t: nextT,
            ...(node.note !== undefined ? { note: nextNote } : {}),
          });
          changed++;
        }
      }
    });
    if (changed) {
      app.render();
      app.message(`已规范 ${changed} 处中英文空格`);
    } else {
      app.message("当前页面无需调整");
    }
  }

  return {
    edit,
    star,
    toggleTask,
    complete,
    fold,
    openNote,
    add,
    removeNodes,
    move,
    canIndent,
    canOutdent,
    canMoveSibling,
    indent,
    moveSibling,
    merge,
    duplicate,
    selectionPart,
    isActiveGuide,
    syncActiveGuide,
    select,
    deleteSelected,
    batchIndent,
    paste,
    bindSelectionEvents,
    formatSpacing,
  };
}
