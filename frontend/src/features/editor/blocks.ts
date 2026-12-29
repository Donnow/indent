import type { BlockState, Operations } from "../../../types/ui.d.ts";
import { renderGrid } from "./grid.js";
import { propertyTools } from "./properties.ts";
import { convertTable } from "@indent/shared/domain/node-table.ts";
import { grid } from "@indent/shared/domain/table-data.js";
import { make } from "@indent/shared/domain/model.ts";
import { dialog, el } from "../../ui/dom.js";
import type {
  OutlineNode,
  TableGrid,
} from "@indent/shared/domain/outline.d.ts";

const commands = [
  ["table", "表格", "▦"],
  ["math", "数学公式 · LaTeX", "∑"],
  ["image", "图片", "▧"],
  ["quote", "引用", "❝"],
  ["divider", "分割线", "—"],
  ["code", "代码块", "〈〉"],
  ["todo", "待办事项", "☑"],
  ["text", "普通文本", "¶"],
  ["h1", "一级标题", "H1"],
  ["h2", "二级标题", "H2"],
  ["h3", "三级标题", "H3"],
] as const;

export function createBlocks(app: BlockState, ops: Operations) {
  function exitBlock(id: string) {
    const x = app.get(id);
    if (x.id === app.current) ops.add(x, 0);
    else ops.add(app.parent(x), app.parent(x).c.indexOf(id) + 1);
  }

  function block(id: string, props: Partial<OutlineNode>, force = false) {
    const x = app.get(id);
    if (!x) return;
    const y = make("", props);
    const replace =
      force ||
      (!x.kind && x.lang == null && !x.task && !x.t && id !== app.current);
    let focusId = replace ? id : y.id;
    app.change("插入内容", (tx) => {
      if (props.kind === "table") {
        const base = replace ? x : y;
        const [parent, ...rest] = convertTable({ ...base, ...props }, () =>
          crypto.randomUUID(),
        );
        focusId = parent.view ? parent.id : rest[0].id;
        if (replace) {
          tx.put(id, parent);
          for (const n of rest) tx.put(n.id, n);
        } else
          tx.insert(
            id === app.current ? id : x.p,
            id === app.current ? 0 : app.parent(x).c.indexOf(id) + 1,
            [parent, ...rest],
          );
      } else if (replace)
        tx.patch(id, {
          kind: undefined,
          table: undefined,
          image: undefined,
          lang: undefined,
          task: false,
          done: false,
          t: "",
          ...props,
        });
      else if (id === app.current) tx.insert(id, 0, [y]);
      else tx.insert(x.p, app.parent(x).c.indexOf(id) + 1, [y]);
    });
    app.search.clear();
    app.render();
    app.focusNode(app.get(focusId), props.kind === "table" ? "column:0" : "t");
  }

  function pickGrid(id: string, commandText: string | null = null) {
    const d = dialog("插入表格");
    const label = el(d, "p", "small"),
      picker = el(d, "div", "picker");
    function showSize(h: number, w: number) {
      label.textContent = h + " 行 × " + w + " 列";
      Array.from(picker.children).forEach((button, i) =>
        button.classList.toggle("on", Math.floor(i / 8) < h && i % 8 < w),
      );
    }
    for (let i = 0; i < 48; i++) {
      const h = Math.floor(i / 8) + 1,
        w = (i % 8) + 1;
      const button = el(picker, "button", "", "", () => {
        d.close();
        block(
          id,
          { kind: "table", t: "表格", table: grid(h, w) },
          app.get(id)?.t === commandText,
        );
      });
      button.setAttribute("aria-label", h + " 行 " + w + " 列");
      button.onmouseenter = button.onfocus = () => showSize(h, w);
    }
    showSize(3, 3);
    el(d, "button", "option", "插入 3 × 3 表格", () => {
      d.close();
      block(
        id,
        { kind: "table", t: "表格", table: grid() },
        app.get(id)?.t === commandText,
      );
    });
  }

  function imageFile(
    id: string,
    file: File,
    force = false,
    commandText: string | null = null,
  ) {
    if (!file) return;
    if (!/^image\/(png|jpe?g|gif|webp|avif)$/i.test(file.type))
      return app.message("请选择 PNG、JPEG、WebP、GIF 或 AVIF 图片");
    if (!file.size) return app.message("图片文件为空，请重新选择");
    const reader = new FileReader();
    reader.onerror = () => app.message("读取图片失败");
    reader.onload = () => {
      if (typeof reader.result !== "string") return app.message("读取图片失败");
      if (!app.get(id)) return app.message("原节点已不存在，请重新选择图片");
      block(
        id,
        {
          kind: "image",
          t: force ? app.get(id).t : "",
          image: reader.result,
        },
        force || app.get(id).t === commandText,
      );
    };
    reader.readAsDataURL(file);
  }

  function chooseImage(
    id: string,
    force = false,
    commandText: string | null = null,
  ) {
    const file = document.createElement("input");
    file.type = "file";
    file.accept = "image/png,image/jpeg,image/webp,image/gif,image/avif";
    file.onchange = () => imageFile(id, file.files[0], force, commandText);
    file.click();
  }

  function command(id: string, name: (typeof commands)[number][0]) {
    app.pop.hidden = true;
    if (name === "table")
      return block(id, { kind: "table", table: grid(2, 3), t: "表格" }, true);
    if (name === "image") return chooseImage(id, false, app.get(id).t);
    const props: Partial<OutlineNode> = {
      math: { kind: "math" },
      quote: { kind: "quote" },
      divider: { kind: "divider" },
      code: { lang: "" },
      todo: { task: true },
      text: {},
      h1: { t: "# " },
      h2: { t: "## " },
      h3: { t: "### " },
    }[name] as Partial<OutlineNode>;
    block(id, props, true);
  }

  function slash(e: HTMLTextAreaElement) {
    app.pop.hidden = true;
    if (!/^\/[^\s/]*$/.test(e.value)) return;
    const term = e.value.slice(1).toLowerCase();
    app.pop.dataset.owner = e.dataset.node;
    const hits = commands.filter(([name, label]) =>
      (name + " " + label).toLowerCase().includes(term),
    );
    if (!hits.length) return;
    app.pop.replaceChildren();
    app.pop.hidden = false;
    const rect = e.getBoundingClientRect();
    app.pop.style.left =
      Math.max(4, Math.min(innerWidth - 216, rect.left)) + "px";
    hits.forEach(([name, label, glyph]) => {
      const b = el(app.pop, "button", "cmd", "", () =>
        command(e.dataset.node, name),
      );
      el(b, "span", "", glyph);
      b.append(label);
      el(b, "small", "", "/" + name);
      b.onmousedown = (ev) => ev.preventDefault();
    });
    app.pop.firstElementChild.classList.add("active");
    app.pop.style.top =
      Math.max(
        4,
        Math.min(innerHeight - app.pop.offsetHeight - 8, rect.bottom + 5),
      ) + "px";
  }

  function slashKey(ev: KeyboardEvent, e: HTMLTextAreaElement) {
    if (
      app.pop.hidden ||
      app.pop.dataset.owner !== e.dataset.node ||
      !app.pop.querySelector(".cmd") ||
      !["Enter", "Escape", "ArrowUp", "ArrowDown", "Tab"].includes(ev.key)
    )
      return false;
    ev.preventDefault();
    ev.stopPropagation();
    const active = app.pop.querySelector(".active");
    if (!(active instanceof HTMLButtonElement)) return false;
    if (ev.key === "Escape") app.pop.hidden = true;
    else if (ev.key === "Enter" || ev.key === "Tab") active.click();
    else {
      const next =
        ev.key === "ArrowUp"
          ? active.previousElementSibling || app.pop.lastElementChild
          : active.nextElementSibling || app.pop.firstElementChild;
      active.classList.remove("active");
      next.classList.add("active");
      next.scrollIntoView({ block: "nearest" });
    }
    return true;
  }

  function richBlock(body: HTMLElement, x: OutlineNode) {
    const id = x.id;
    if (x.kind === "table") {
      renderGrid(body, x, {
        el,
        dialog,
        message: app.message,
        currentTable: () => app.get(id)?.table,
        exit: () => exitBlock(id),
        write: (table: TableGrid, field?: string) =>
          app.change(
            "编辑表格",
            ({ patch }) => patch(id, { table }),
            field ? id + ":cell:" + field : "",
          ),
        plain: (t: string) => block(id, { t }, true),
      });
      return true;
    }
    if (x.kind === "divider") {
      const line = el(body, "button", "rule", "", () => exitBlock(id));
      el(line, "hr");
      line.title = "在分割线后新建节点";
      line.dataset.node = id;
      line.onkeydown = (ev) => {
        if (ev.key === "Backspace" || ev.key === "Delete") {
          ev.preventDefault();
          block(id, {}, true);
        }
      };
      return true;
    }
    if (x.kind === "image") {
      const figure = el(body, "div", "picture"),
        img = el(figure, "img");
      img.src = x.image;
      img.alt = x.t || "插图";
      img.onclick = () => {
        const d = dialog(x.t || "查看图片");
        d.classList.add("lightbox");
        d.append(img.cloneNode());
      };
      el(figure, "button", "", "更换图片", () => chooseImage(id, true));
    }
    return false;
  }

  return {
    ...propertyTools(app),
    exitBlock,
    block,
    pickGrid,
    imageFile,
    chooseImage,
    slash,
    slashKey,
    richBlock,
  };
}
