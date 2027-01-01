import { createRecords } from "./records.ts";
import { setPageTitle } from "../../ui/title.ts";
import type { EditorState, Operations, Blocks } from "../../../types/ui.d.ts";
import { fillGrid, fromTSV, grid } from "@indent/shared/domain/table-data.js";
import { formula } from "../../rendering/formula.js";
import { highlight } from "../../rendering/highlight.js";
import { createKeyHandler } from "./keyboard.ts";
import { esc, inline, parse } from "../../rendering/markdown.js";
import {
  INDENT_CLIPBOARD_MIME,
  deserializeClipboardNodes,
} from "../../rendering/clipboard.ts";
import { el, resize } from "../../ui/dom.js";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";

export function createEditor(
  app: EditorState,
  ops: Operations,
  blocks: Blocks,
) {
  function focusNode(
    x: OutlineNode,
    field = "t",
    pos = Infinity,
  ): HTMLTextAreaElement | undefined {
    if (!x) return;
    const parent = app.parent(x);
    if (
      x.property &&
      !app.positions.has(x.id) &&
      parent &&
      app.parent(parent)?.view?.mode === "table"
    ) {
      const index = app
        .parent(parent)
        .view.columns.findIndex((c) => c.id === x.property.id);
      if (index > 0) return focusNode(parent, "value:" + index, pos);
    }
    if (
      field === "t" &&
      x.id !== app.current &&
      parent?.view?.mode === "table" &&
      !x.kind &&
      x.lang == null
    )
      field = "value:0";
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

  const records = createRecords(app, ops, blocks, focusNode);
  const keyDown = createKeyHandler(app, ops, blocks, focusNode);

  function editor(
    body: HTMLElement,
    x: OutlineNode,
    field: "t" | "note" = "t",
    title = false,
  ) {
    const id = x.id,
      note = field === "note",
      code = !note && x.lang != null;
    const parent = app.parent(x);
    const record = !note && !title && parent?.view?.mode === "table";
    if (record) {
      records(body, parent, x);
      if (!x.kind && !code) {
        if (x.view?.mode === "table" && (!x.fold || app.search.query))
          records(body, x);
        return;
      }
    }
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
    if (!note && !record && !code && !x.kind) {
      const group = x.property && parent ? app.parent(parent) : parent;
      const name =
        x.property?.name ?? (!title ? group?.view?.columns[0].name : undefined);
      if (name && (x.property || name !== "名称")) {
        wrap.classList.add("with-key");
        const prefix = el(wrap, "button", "property-key", name + "：", () => {
          const now = group && app.get(group.id);
          const j = x.property
            ? now?.view?.columns.findIndex((c) => c.id === x.property.id)
            : 0;
          if (now && j >= 0) blocks.editColumn(now, j);
        });
        prefix.title = x.property ? "重命名属性" : "设置标题列名";
      }
    }
    const area = el(wrap, "div", "area"),
      preview = el(area, "div", "preview"),
      e = el(area, "textarea", "edit");
    if (
      !note &&
      x.view?.mode === "table" &&
      (title || !x.fold || app.search.query)
    )
      records(body, x);
    e.dataset.node = id;
    e.dataset.field = field;
    e.rows = 1;
    e.spellcheck = false;
    e.value = x[field] || "";
    e.setAttribute(
      "aria-label",
      note ? "备注" : code ? "代码" : title ? "页面标题" : "节点",
    );
    if (title) e.placeholder = "未命名";
    const paint = () => {
      preview.classList.toggle("placeholder", !e.value && (title || note));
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
      if (!e.value && title) preview.textContent = "未命名";
      else if (!e.value && note) preview.textContent = "添加备注";
      if (e.value.endsWith("\n")) preview.append("\u200b");
    };
    paint();
    preview.onmousedown = (ev) => {
      if (ev.target instanceof HTMLElement && ev.target.matches(".tag")) {
        if (app.page.parentElement) app.page.parentElement.scrollTop = 0;
        ev.preventDefault();
        app.search.open(ev.target.textContent);
        app.render();
      }
    };
    e.onfocus = () => {
      resize(e);
      app.endGroup();
    };
    e.onblur = () => {
      paint();
      app.endGroup();
      if (title) {
        setPageTitle(e.value);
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
      if (!note) app.indicators.rename(id, value);
      if (!note && x.property && parent) {
        const j = app
          .parent(parent)
          ?.view?.columns.findIndex((c) => c.id === x.property.id);
        if (j > 0) {
          const cell = app.page.querySelector<HTMLTextAreaElement>(
            'textarea[data-node="' +
              CSS.escape(parent.id) +
              '"][data-field="value:' +
              j +
              '"]',
          );
          if (cell) {
            cell.value = value;
            cell.parentElement.querySelector(".preview").innerHTML =
              inline(value);
          }
        }
      }
    }
    e.addEventListener("compositionstart", () => {
      composing = true;
      app.endGroup();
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
      const structured = ev.clipboardData.getData(INDENT_CLIPBOARD_MIME);
      if (structured) {
        const nodes = deserializeClipboardNodes(structured);
        if (nodes) {
          ev.preventDefault();
          ops.paste(e, nodes);
          return;
        }
      }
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
        if (i != null)
          app.drag = { index: i, x: ev.clientX, y: ev.clientY, active: false };
      };
  }

  return { editor, focusNode };
}
