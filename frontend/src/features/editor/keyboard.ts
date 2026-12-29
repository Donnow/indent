import type {
  EditorState,
  AppState,
  Operations,
  Blocks,
} from "../../../types/ui.d.ts";
import { make } from "@indent/shared/domain/model.ts";
import { propertyInput } from "@indent/shared/domain/node-table.ts";
import { fence } from "../../rendering/markdown.js";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";

export function createKeyHandler(
  app: EditorState,
  ops: Operations,
  blocks: Blocks,
  focusNode: AppState["focusNode"],
) {
  function adjacent(
    e: HTMLTextAreaElement,
    d: number,
  ): [OutlineNode, "note" | "t"] {
    const id = e.dataset.node,
      field = e.dataset.field;
    const i = app.positions.get(id) ?? -1;
    if (d === 1 && field === "t" && app.get(id).note !== undefined)
      return [app.get(id), "note"];
    if (d === -1 && field === "note") return [app.get(id), "t"];
    const x = i + d === -1 ? app.here() : app.get(app.list.items[i + d]?.id);
    return [x, d === -1 && x?.note !== undefined ? "note" : "t"];
  }

  function keyDown(
    ev: KeyboardEvent,
    e: HTMLTextAreaElement,
    x: OutlineNode,
    field: string,
    title: boolean,
    code: boolean,
  ) {
    const key = ev.key,
      mod = ev.ctrlKey || ev.metaKey,
      note = field === "note",
      id = x.id;
    const start = e.selectionStart,
      end = e.selectionEnd;
    const stop = () => ev.preventDefault();
    const replace = (value: string, a = start, b = end) => {
      e.setRangeText(value, a, b, "end");
      e.dispatchEvent(new Event("input"));
    };
    if (!note && !code && !app.selection) {
      if (
        mod &&
        ev.altKey &&
        (ev.code === "KeyT" || key.toLowerCase() === "t")
      ) {
        stop();
        blocks.pickGrid(id);
        return;
      }
      if (!x.kind && !title && !mod && !ev.shiftKey && !ev.altKey) {
        if (x.property && key === "Backspace" && !start && !end) {
          stop();
          blocks.restoreProperty(x);
          return;
        }
        if (!x.property && key === "Enter" && app.parent(x)?.p) {
          const prop = propertyInput(x.t);
          if (prop) {
            stop();
            blocks.assign(app.parent(x), prop.name, prop.value, x);
            return;
          }
        }
      }
      if (x.kind) {
        if (key === "Enter") {
          stop();
          if (x.kind === "math" && !mod && ev.shiftKey) replace("\n");
          else blocks.exitBlock(id);
          return;
        }
        if (key === "Backspace" && !start && !end && !mod && !title) {
          stop();
          if (x.kind === "image") {
            e.blur();
            return;
          }
          blocks.block(id, { t: x.t }, true);
          focusNode(app.get(id), "t", 0);
          return;
        }
      } else if (!title && app.md && key === "Enter") {
        if (x.t === "---" || x.t === "$$" || /^\$\$.*\$\$$/.test(x.t)) {
          stop();
          blocks.block(
            id,
            x.t === "---"
              ? { kind: "divider" }
              : { kind: "math", t: x.t.slice(2, -2) },
            true,
          );
          return;
        }
      }
    }
    if (
      !title &&
      mod &&
      ev.shiftKey &&
      !ev.altKey &&
      key.toLowerCase() === "l"
    ) {
      stop();
      ops.toggleTask(x, app.selection);
      return;
    }
    if (app.selection) {
      if (key === "Escape") {
        stop();
        ops.select();
        return;
      }
      if (key === "Backspace" || key === "Delete") {
        stop();
        ops.deleteSelected();
        return;
      }
      if (key === "Tab") {
        stop();
        ops.batchIndent(ev.shiftKey);
        return;
      }
      if (!ev.shiftKey && !mod && !["Control", "Meta"].includes(key))
        ops.select();
    }
    if (
      ev.shiftKey &&
      ["ArrowUp", "ArrowDown"].includes(key) &&
      !title &&
      !note &&
      !code
    ) {
      const i = app.positions.get(id);
      const anchor = app.selection?.a ?? i;
      const target = (app.selection?.b ?? i) + (key === "ArrowUp" ? -1 : 1);
      if (!app.selection && (target < 0 || target >= app.list.items.length))
        return;
      stop();
      if (app.selection && target === anchor) ops.select();
      else ops.select(anchor, target);
      return;
    }
    if (key === "Escape") {
      e.blur();
      return;
    }
    if (mod && ["b", "i"].includes(key.toLowerCase()) && !code) {
      stop();
      const mark = key.toLowerCase() === "b" ? "**" : "*";
      if (start === end && !note && mark === "**") {
        ops.edit(x, { bold: !x.bold });
        focusNode(app.get(id), field, start);
        return;
      }
      replace(mark + e.value.slice(start, end) + mark);
      e.setSelectionRange(start + mark.length, end + mark.length);
      return;
    }
    if (code && (key === "Tab" || key === "Enter")) {
      stop();
      if (mod && key === "Enter") {
        if (title) ops.add(x, 0);
        else ops.add(app.parent(x), app.parent(x).c.indexOf(id) + 1);
        return;
      }
      if (key === "Tab" && ev.shiftKey) {
        const i = e.value.lastIndexOf("\n", start - 1) + 1;
        if (e.value.startsWith("  ", i)) {
          replace("", i, i + 2);
          e.setSelectionRange(Math.max(i, start - 2), Math.max(i, end - 2));
        }
      } else
        replace(
          key === "Tab"
            ? "  "
            : "\n" +
                e.value.slice(0, start).split("\n").at(-1).match(/^\s*/)[0],
        );
      return;
    }
    if (key === "Enter") {
      stop();
      if (note) {
        focusNode(x);
        return;
      }
      if (mod && !title) {
        ops.complete(x);
        return;
      }
      if (ev.shiftKey) {
        ops.openNote(x);
        return;
      }
      if (title) {
        ops.add(x, 0);
        return;
      }
      const match = app.md && x.t.match(fence);
      if (match) {
        ops.edit(x, { lang: match[2], t: "" });
        focusNode(app.get(id));
        return;
      }
      if (!x.t && !x.property && !x.c.length && x.p !== app.current) {
        ops.indent(x, true);
        return;
      }
      const y = make(x.t.slice(end), { task: x.task }),
        down = x.c.length && !x.fold;
      app.change("拆分", ({ patch, insert }) => {
        patch(id, { t: x.t.slice(0, start) });
        insert(down ? id : x.p, down ? 0 : app.parent(x).c.indexOf(id) + 1, [
          y,
        ]);
      });
      app.search.clear();
      app.render();
      focusNode(y, "t", 0);
      return;
    }
    if (key === "Tab" && !title) {
      stop();
      ops.indent(x, ev.shiftKey);
      return;
    }
    if (start !== end || ev.shiftKey || mod) return;
    if (!note && !title && !code && key === "Backspace" && !start) {
      stop();
      if (x.task) ops.toggleTask(x);
      else ops.merge(x);
      return;
    }
    if (!note && !title && !code && key === "Delete" && end === x.t.length) {
      const p = app.parent(x),
        y = app.get(p.c[p.c.indexOf(id) + 1]);
      if (
        y &&
        !x.c.length &&
        app.positions.has(y.id) &&
        y.lang == null &&
        !y.kind &&
        !x.kind
      ) {
        stop();
        ops.merge(y);
      }
      return;
    }
    const d = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
    if (
      (key === "ArrowLeft" && !start) ||
      (key === "ArrowRight" && end === e.value.length)
    ) {
      const [y, f] = adjacent(e, d);
      if (y) {
        stop();
        focusNode(y, f, d === 1 ? 0 : Infinity);
      }
    } else if (["ArrowUp", "ArrowDown"].includes(key)) {
      // Let native caret navigation handle wrapped lines first.
      const before = e.selectionStart;
      if (e.scrollHeight <= parseFloat(getComputedStyle(e).lineHeight) + 2) {
        const [y, f] = adjacent(e, d);
        if (y) {
          stop();
          focusNode(
            y,
            f,
            d === 1 ? before : (y[f] || "").lastIndexOf("\n") + 1 + before,
          );
        }
        return;
      }
      requestAnimationFrame(() => {
        if (
          document.activeElement !== e ||
          (e.selectionStart !== before &&
            e.scrollHeight > parseFloat(getComputedStyle(e).lineHeight) + 2)
        )
          return;
        const [y, f] = adjacent(e, d);
        if (y)
          focusNode(
            y,
            f,
            d === 1 ? before : (y[f] || "").lastIndexOf("\n") + 1 + before,
          );
      });
    }
  }

  return keyDown;
}
