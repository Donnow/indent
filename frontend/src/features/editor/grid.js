import {
  fillGrid,
  fromTSV,
  toTSV,
  readTable,
  tableMarkdown,
} from "@indent/shared/domain/table-data.js";
import { inline } from "../../rendering/markdown.js";
export function renderGrid(
  host,
  x,
  { el, write, currentTable, exit, dialog, message, plain },
) {
  let g = x.table,
    r = 0,
    c = 0,
    a = 0,
    b = 0,
    drag = false,
    editing = false;
  const wrap = el(host, "div", "sheet"),
    bar = el(wrap, "div", "sheet-bar"),
    view = el(wrap, "div", "sheet-view");
  const menu = el(wrap, "div", "sheet-menu");
  menu.hidden = true;
  const box = () => [
    Math.min(a, r),
    Math.max(a, r),
    Math.min(b, c),
    Math.max(b, c),
  ];
  let cells = [],
    selected = [];
  const cell = () => cells[r][c];
  function mark() {
    for (const td of selected) td.classList.remove("range", "lead");
    selected = [];
    const [top, bottom, left, right] = box();
    for (let i = top; i <= bottom; i++)
      for (let j = left; j <= right; j++) {
        const td = cells[i][j];
        td.classList.add("range");
        selected.push(td);
      }
    cell().classList.add("lead");
  }
  function choose(i, j, extend = false) {
    if (editing) cell().input.blur();
    r = Math.min(Math.max(i, 0), g.cells.length - 1);
    c = Math.min(Math.max(j, 0), g.widths.length - 1);
    if (!extend) {
      a = r;
      b = c;
    }
    mark();
    const td = cell();
    td.input.focus({ preventScroll: true });
    td.input.select();
    td.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function edit() {
    editing = true;
    const td = cell();
    a = r;
    b = c;
    mark();
    td.classList.add("editing");
    td.input.focus({ preventScroll: true });
    td.input.setSelectionRange(td.input.value.length, td.input.value.length);
    td.resize();
  }
  function apply(next, i = r, j = c) {
    g = next;
    write(g);
    draw();
    choose(i, j);
  }
  function modify(axis, op) {
    const next = structuredClone(g),
      row = axis === "行",
      idx = row ? r : c;
    const arrays = row
      ? [next.cells]
      : [next.widths, next.align, ...next.cells];
    const dest = idx + (op === "前移" ? -1 : 1);
    if (op === "删除" && arrays[0].length === 1)
      return message("至少保留一" + axis);
    if (op.endsWith("移") && (dest < 0 || dest >= arrays[0].length)) return;
    arrays.forEach((arr, k) => {
      if (op === "删除") arr.splice(idx, 1);
      else if (op.endsWith("移")) arr.splice(dest, 0, ...arr.splice(idx, 1));
      else
        arr.splice(
          idx + 1,
          0,
          row
            ? Array(g.widths.length).fill("")
            : k === 0
              ? 155
              : k === 1
                ? "left"
                : "",
        );
    });
    next.layout = crypto.randomUUID();
    const n = op === "删除" ? idx : dest;
    apply(next, row ? n : r, row ? c : n);
  }
  function action(parent, label, fn) {
    const button = el(parent, "button", "", label, () => {
      menu.hidden = true;
      fn();
    });
    button.onmousedown = (e) => e.preventDefault();
    return button;
  }
  function source() {
    const original = g;
    const d = dialog("编辑表格 Markdown");
    const text = el(d, "textarea", "table-source");
    text.value = tableMarkdown(g);
    const err = el(d, "div", "math-error");
    action(d, "应用", () => {
      if (!wrap.isConnected || currentTable() !== original) {
        err.textContent =
          "表格已更新或视图已刷新。请复制草稿，关闭后重新打开表格。";
        return;
      }
      const lines = text.value.trim().split("\n"),
        data = readTable(lines, 0);
      if (!data || data.end !== lines.length - 1) {
        err.textContent = "请保留列名和分隔行，检查每一行的竖线。";
        return;
      }
      data.table.layout = crypto.randomUUID();
      data.table.header = g.header;
      data.table.widths = data.table.widths.map((w, i) => g.widths[i] ?? w);
      d.close();
      apply(data.table);
    });
    text.focus();
  }
  action(bar, "＋ 行", () => modify("行", "插入"));
  action(bar, "＋ 列", () => modify("列", "插入"));
  const header = action(bar, "表头", () => apply({ ...g, header: !g.header }));
  for (const [label, value] of [
    ["左", "left"],
    ["中", "center"],
    ["右", "right"],
  ]) {
    action(bar, label, () => {
      const [, , left, right] = box();
      apply({
        ...g,
        align: g.align.map((v, i) => (i >= left && i <= right ? value : v)),
      });
    }).title = label + "对齐";
  }
  const more = el(
    bar,
    "button",
    "sheet-more",
    "更多 ▾",
    () => (menu.hidden = !menu.hidden),
  );
  more.onmousedown = (e) => e.preventDefault();
  for (const [label, axis, op] of [
    ["上移行", "行", "前移"],
    ["下移行", "行", "后移"],
    ["左移列", "列", "前移"],
    ["右移列", "列", "后移"],
    ["删除行", "行", "删除"],
    ["删除列", "列", "删除"],
  ])
    action(menu, label, () => modify(axis, op));
  action(menu, "复制 Markdown", async () => {
    try {
      await navigator.clipboard.writeText(tableMarkdown(g));
      message("已复制表格");
    } catch {
      message("无法写入剪贴板");
    }
  });
  action(menu, "编辑 Markdown", source);
  action(menu, "转为普通文本", () => plain(tableMarkdown(g)));
  action(bar, "退出 ↵", exit).title = "新建下一条（⌘ Enter）";
  wrap.addEventListener("focusout", () =>
    queueMicrotask(() => {
      if (!wrap.contains(document.activeElement)) menu.hidden = true;
    }),
  );
  function clear() {
    const [top, bottom, left, right] = box();
    apply(
      fillGrid(
        g,
        top,
        left,
        Array.from({ length: bottom - top + 1 }, () =>
          Array(right - left + 1).fill(""),
        ),
      ),
      top,
      left,
    );
  }
  function key(ev) {
    if (ev.isComposing || ev.keyCode === 229) return;
    const k = ev.key,
      mod = ev.metaKey || ev.ctrlKey;
    const stop = () => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    if (k === "Escape") {
      stop();
      menu.hidden = true;
      if (editing) choose(r, c);
      else cell().input.blur();
      return;
    }
    if (k === "Enter" && mod) {
      stop();
      exit();
      return;
    }
    if (k === "Tab") {
      stop();
      const n = Math.max(0, r * g.widths.length + c + (ev.shiftKey ? -1 : 1));
      if (n >= g.widths.length * g.cells.length)
        apply(fillGrid(g, r + 1, 0, [[""]]), r + 1, 0);
      else choose(Math.floor(n / g.widths.length), n % g.widths.length);
      return;
    }
    if (k === "Enter") {
      if (ev.shiftKey) {
        if (!editing) edit();
        return;
      }
      stop();
      if (editing) choose(r + 1, c);
      else edit();
      return;
    }
    if (editing) return;
    if (mod && k.toLowerCase() === "a") {
      stop();
      a = b = 0;
      choose(g.cells.length - 1, g.widths.length - 1, true);
      return;
    }
    if (k === "Backspace" || k === "Delete") {
      stop();
      clear();
      return;
    }
    if (k.startsWith("Arrow")) {
      stop();
      choose(
        r + Number(k === "ArrowDown") - Number(k === "ArrowUp"),
        c + Number(k === "ArrowRight") - Number(k === "ArrowLeft"),
        ev.shiftKey,
      );
    }
  }
  function draw() {
    menu.hidden = true;
    header.classList.toggle("on", g.header);
    editing = false;
    selected = [];
    view.replaceChildren();
    const table = el(view, "table");
    function size() {
      table.style.width = g.widths.reduce((s, w) => s + w, 0) + "px";
    }
    size();
    const cols = el(table, "colgroup");
    const widths = g.widths.map((w) => {
      const col = el(cols, "col");
      col.style.width = w + "px";
      return col;
    });
    const body = el(table, "tbody");
    cells = g.cells.map((row, i) => {
      const tr = el(body, "tr");
      return row.map((v, j) => {
        const td = el(tr, i === 0 && g.header ? "th" : "td");
        td.style.textAlign = g.align[j];
        const preview = el(td, "div", "cell-preview");
        preview.innerHTML = inline(v);
        const input = el(td, "textarea", "cell");
        input.setAttribute(
          "aria-label",
          "第" + (i + 1) + "行第" + (j + 1) + "列",
        );
        input.dataset.node = x.id;
        input.dataset.field = "cell:" + i + ":" + j;
        input.value = v;
        input.rows = 1;
        td.input = input;
        td.resize = () => {
          input.style.height = "0px";
          input.style.height = input.scrollHeight + "px";
        };
        input.onfocus = () => {
          if (r !== i || c !== j) {
            a = r = i;
            b = c = j;
          }
          mark();
        };
        input.onblur = () => {
          td.classList.remove("editing");
          editing = false;
          preview.innerHTML = inline(input.value);
        };
        input.onmousedown = (ev) => {
          if (ev.button !== 0 || (editing && cell() === td)) return;
          ev.preventDefault();
          menu.hidden = true;
          choose(i, j, ev.shiftKey);
          drag = true;
          document.addEventListener(
            "mouseup",
            () => {
              drag = false;
            },
            { once: true },
          );
        };
        input.onmouseenter = (ev) => {
          if (drag && ev.buttons === 1) choose(i, j, true);
        };
        input.ondblclick = () => edit();
        input.onkeydown = key;
        input.addEventListener("compositionstart", () => {
          if (!editing) {
            td.classList.add("editing");
            editing = true;
          }
        });
        function update() {
          if (!editing) {
            editing = true;
            td.classList.add("editing");
            a = r;
            b = c;
            mark();
          }
          td.resize();
          if (g.cells[i][j] === input.value) return;
          const rows = g.cells.slice();
          rows[i] = rows[i].slice();
          rows[i][j] = input.value;
          g = { ...g, cells: rows };
          write(g, i + ":" + j);
        }
        input.oninput = (e) => {
          if (!e.isComposing) update();
        };
        input.addEventListener("compositionend", update);
        input.oncopy = input.oncut = (ev) => {
          if (editing) return;
          ev.preventDefault();
          ev.stopPropagation();
          const [top, bottom, left, right] = box();
          ev.clipboardData.setData(
            "text/plain",
            toTSV(
              g.cells
                .slice(top, bottom + 1)
                .map((row) => row.slice(left, right + 1)),
            ),
          );
          if (ev.type === "cut") clear();
        };
        input.onpaste = (ev) => {
          const text = ev.clipboardData.getData("text/plain");
          if (!text || (editing && !text.includes("\t"))) return;
          ev.preventDefault();
          const [top, , left] = box();
          const parsed = readTable(text.split(/\r?\n/), 0);
          apply(
            fillGrid(g, top, left, parsed?.table.cells || fromTSV(text)),
            top,
            left,
          );
        };
        td.oncontextmenu = (ev) => {
          ev.stopPropagation();
          ev.preventDefault();
          choose(i, j);
          menu.hidden = false;
        };
        if (i === 0) {
          const handle = el(td, "span", "column-drag");
          handle.title = "拖动调整列宽";
          handle.onpointerdown = (ev) => {
            ev.preventDefault();
            handle.setPointerCapture(ev.pointerId);
            const start = ev.clientX,
              w = g.widths[j];
            let width = w;
            handle.onpointermove = (e) => {
              width = Math.min(2000, Math.max(60, w + e.clientX - start));
              widths[j].style.width = width + "px";
              table.style.width =
                g.widths.reduce((s, v) => s + v, width - w) + "px";
            };
            handle.onlostpointercapture = () => {
              handle.onpointermove = null;
              if (!wrap.isConnected || currentTable() !== g) return;
              const next = g.widths.slice();
              next[j] = width;
              g = { ...g, widths: next };
              write(g);
            };
          };
        }
        return td;
      });
    });
  }
  draw();
}
