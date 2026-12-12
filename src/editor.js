import { fillGrid, fromTSV, grid } from "../shared/table-data.js";
import { formula } from "./formula.js";
import { highlight } from "../vendor/highlight.js";
import { make } from "../shared/model.js";
import { esc, fence, inline, parse } from "./markdown.js";
import { el, resize } from "./dom.js";

/**
 * @param {ReturnType<typeof import("./state.js").createAppState>} app
 * @param {ReturnType<typeof import("./operations.js").createOperations>} ops
 * @param {ReturnType<typeof import("./blocks.js").createBlocks>} blocks
 */
export function createEditor(app, ops, blocks) {
  function focusNode(x, field = "t", pos = Infinity) {
    if (!x) return;
    const i = app.positions.get(x.id);
    const scope =
      x.id === app.current ? app.page : i != null ? app.list.mount(i) : null;
    if (field !== "note" && (x.kind === "table" || x.kind === "divider")) {
      const container =
        x.id === app.current
          ? app.page.querySelector(":scope > .sheet, :scope > .rule")
          : scope;
      const target =
        x.kind === "divider"
          ? container?.matches(".rule")
            ? container
            : container?.querySelector(".rule")
          : container?.querySelector('[data-field="' + field + '"]') ||
            container?.querySelector(".cell");
      if (target instanceof HTMLElement) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    const e =
      x.id === app.current
        ? app.page.querySelector(
            'article > div:not(.virtual) textarea[data-field="' + field + '"]',
          )
        : scope?.querySelector('textarea[data-field="' + field + '"]');
    if (!(e instanceof HTMLTextAreaElement)) return;
    e.focus({ preventScroll: true });
    const p = Math.min(pos, e.value.length);
    e.setSelectionRange(p, p);
    e.scrollIntoView({ block: "nearest" });
    return e;
  }

  function adjacent(e, d) {
    const id = e.dataset.node,
      field = e.dataset.field;
    const i = app.positions.get(id) ?? -1;
    if (d === 1 && field === "t" && app.get(id).note !== undefined)
      return [app.get(id), "note"];
    if (d === -1 && field === "note") return [app.get(id), "t"];
    const x = i + d === -1 ? app.here() : app.get(app.list.items[i + d]?.id);
    return [x, d === -1 && x?.note !== undefined ? "note" : "t"];
  }

  function keyDown(ev, e, x, field, title, code) {
    const key = ev.key,
      mod = ev.ctrlKey || ev.metaKey,
      note = field === "note",
      id = x.id;
    const start = e.selectionStart,
      end = e.selectionEnd;
    const stop = () => ev.preventDefault();
    const replace = (value, a = start, b = end) => {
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
      stop();
      const i = app.positions.get(id);
      ops.select(
        app.selection?.a ?? i,
        (app.selection?.b ?? i) + (key === "ArrowUp" ? -1 : 1),
      );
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
      if (!x.t && !x.c.length && x.p !== app.current) {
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
      app.q = "";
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

  function editor(body, x, field = "t", title = false) {
    const id = x.id,
      note = field === "note",
      code = !note && x.lang != null;
    if (!note && blocks.richBlock(body, x)) return;
    const kind = note ? null : x.kind;
    const wrap = el(
      body,
      "div",
      note ? "note" : code ? "code" : title ? "title" : x.bold ? "strong" : "",
    );
    if (kind) {
      wrap.classList.add("special", kind);
      wrap.classList.remove("title");
    }
    if (code) {
      const tools = el(wrap, "div", "tools");
      const lang = el(tools, "input");
      lang.placeholder = "语言";
      lang.value = x.lang;
      lang.maxLength = 30;
      lang.onchange = () => {
        app.change("代码语言", ({ patch }) =>
          patch(id, { lang: lang.value.replace(/[^\w+#.-]/g, "") }),
        );
        paint();
      };
      el(tools, "button", "", "复制", async () => {
        try {
          await navigator.clipboard.writeText(app.get(id).t);
          app.message("代码已复制");
        } catch {
          app.message("无法访问剪贴板");
        }
      });
    }
    const area = el(wrap, "div", "area"),
      preview = el(area, "div", "preview"),
      e = el(area, "textarea", "edit");
    e.dataset.node = id;
    e.dataset.field = field;
    e.rows = 1;
    e.spellcheck = false;
    e.value = x[field] || "";
    e.setAttribute(
      "aria-label",
      note ? "备注" : code ? "代码" : title ? "页面标题" : "节点",
    );
    const paint = () => {
      if (kind === "math") {
        preview.innerHTML = e.value
          ? formula(e.value, true)
          : "点击输入 LaTeX 公式";
        return;
      }
      if (kind === "image" && !e.value) {
        preview.textContent = "添加图片说明";
        return;
      }
      preview.innerHTML = code
        ? (highlight(e.value, app.get(id)?.lang) ?? esc(e.value))
        : !app.md
          ? esc(e.value)
          : inline(e.value);
      if (!e.value && note) preview.textContent = "添加备注";
      if (e.value.endsWith("\n")) preview.append("\u200b");
    };
    paint();
    preview.onmousedown = (ev) => {
      if (ev.target instanceof HTMLElement && ev.target.matches(".tag")) {
        scrollTo(0, 0);
        ev.preventDefault();
        app.q = ev.target.textContent;
        app.searching = true;
        app.render();
      }
    };
    e.onfocus = () => {
      resize(e);
      app.lastEdit = 0;
    };
    e.onblur = () => {
      paint();
      app.lastEdit = 0;
      if (title) {
        document.title = e.value + " · WorkFlowy";
        const last = document.querySelector("#crumb button:last-child");
        if (last) last.textContent = e.value || "未命名";
      }
    };
    let composing = false;
    function update() {
      const value = e.value;
      if (!app.get(id) || app.get(id)[field] === value) return;
      app.change(
        note ? "备注" : "输入",
        ({ patch }) => patch(id, { [field]: value }),
        id + ":" + field,
      );
      for (const label of app.side.querySelectorAll("[data-label]"))
        if (label instanceof HTMLElement && label.dataset.label === id && !note)
          label.textContent = value || "未命名";
    }
    e.addEventListener("compositionstart", () => {
      composing = true;
      app.lastEdit = 0;
    });
    e.addEventListener("compositionend", () => {
      composing = false;
      update();
      if (!kind && !title && !note && !code) blocks.slash(e);
      resize(e);
    });
    e.oninput = (ev) => {
      resize(e);
      if (composing || ev.isComposing) return;
      update();
      if (kind) return;
      if (!title && !note && !code) {
        blocks.slash(e);
        if (app.md && e.value === "> ") {
          blocks.block(id, { kind: "quote" }, true);
          return;
        }
      }
      const marker =
        !title &&
        !note &&
        !code &&
        !app.get(id).task &&
        app.md &&
        e.value.match(/^(?:- )?\[([ xX]?)\] /);
      if (marker) {
        app.change("待办", ({ patch }) =>
          patch(id, {
            task: true,
            done: /x/i.test(marker[1]),
            t: e.value.slice(marker[0].length),
          }),
        );
        app.render();
        focusNode(
          app.get(id),
          "t",
          Math.max(0, e.selectionStart - marker[0].length),
        );
      }
    };
    e.onkeydown = (ev) => {
      if (!composing && !ev.isComposing && ev.keyCode !== 229)
        if (!blocks.slashKey(ev, e))
          keyDown(ev, e, app.get(id), field, title, code);
    };
    e.onpaste = (ev) => {
      if (composing || (!app.selection && (note || code || kind))) return;
      const image = Array.from(ev.clipboardData.files).find((f) =>
        f.type.startsWith("image/"),
      );
      if (image) {
        ev.preventDefault();
        blocks.imageFile(id, image);
        return;
      }
      if (title) return;
      const text = ev.clipboardData.getData("text/plain");
      if (
        text.includes("\t") &&
        (ev.clipboardData.getData("text/html").includes("<table") ||
          (!/^\t/m.test(text) &&
            text
              .trimEnd()
              .split(/\r?\n/)
              .every((s) => s.includes("\t"))))
      ) {
        ev.preventDefault();
        blocks.block(id, {
          kind: "table",
          t: "表格",
          table: fillGrid(grid(1, 1), 0, 0, fromTSV(text)),
        });
        return;
      }
      if (
        !text ||
        (!app.selection &&
          !/[\r\n]/.test(text) &&
          !ev.clipboardData.types.includes("application/x-outline-md"))
      )
        return;
      ev.preventDefault();
      ops.paste(e, parse(text));
    };
    if (!title && !note)
      e.onpointerdown = (ev) => {
        if (ev.button !== 0 || ev.pointerType === "touch") return;
        const i = app.positions.get(id),
          activeEl =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null,
          active = app.positions.get(activeEl?.dataset.node);
        if (ev.shiftKey && active != null && active !== i) {
          ev.preventDefault();
          ops.select(app.selection?.a ?? active, i);
          return;
        }
        app.drag = i;
      };
  }

  return { editor, focusNode };
}
