import { make } from "@indent/shared/domain/model.ts";
import {
  field,
  project,
  column,
  renameColumn,
} from "@indent/shared/domain/node-table.ts";
import {
  writeCell,
  fillCells,
  removeColumn,
} from "@indent/shared/domain/cells.ts";
import {
  fromTSV,
  toTSV,
  tableMarkdown,
  readTable,
} from "@indent/shared/domain/table-data.js";
import type {
  OutlineNode as N,
  Column,
} from "@indent/shared/domain/outline.d.ts";
import type {
  EditorState,
  Blocks,
  Operations,
  AppState,
} from "../../../types/ui.d.ts";
import { dialog, el, popup, resize } from "../../ui/dom.js";
import { inline } from "../../rendering/markdown.js";
import { validateInlineHeader } from "./properties.ts";

export function createRecords(
  app: EditorState,
  ops: Operations,
  blocks: Blocks,
  focus: AppState["focusNode"],
) {
  const { get } = app;
  let range: { group: string; r: number; c: number; y: number; x: number },
    drag = false;
  const scrolls = new Map<string, number>();
  const selector = (id: string) =>
    '.record-strip[data-group="' + CSS.escape(id) + '"]';
  const strips = (id: string) =>
    app.page.querySelectorAll<HTMLElement>(selector(id));
  function trackOf(strip: HTMLElement) {
    return strip.querySelector<HTMLElement>(":scope > .record-track");
  }
  function maxScrollOf(strip: HTMLElement) {
    const track = trackOf(strip);
    return track ? Math.max(0, track.scrollWidth - strip.clientWidth) : 0;
  }
  function applyScroll(id: string, next: number, ref?: HTMLElement) {
    const all = strips(id),
      anchor = ref || all[0];
    if (!anchor) return 0;
    const limit = maxScrollOf(anchor),
      x = Math.max(0, Math.min(limit, next));
    scrolls.set(id, x);
    const viewW = anchor.clientWidth,
      totalW = trackOf(anchor)?.scrollWidth || viewW;
    for (const s of all) {
      const tr = trackOf(s);
      if (tr) tr.style.transform = x ? "translate3d(" + -x + "px,0,0)" : "";
      s.classList.toggle("can-scroll", limit > 1);
      s.classList.toggle("can-left", x > 1);
      s.classList.toggle("can-right", limit > 1 && x < limit - 1);
      const thumb = s.querySelector<HTMLElement>(
        ":scope > .record-scrollbar > .record-scrollbar-thumb",
      );
      if (thumb && limit > 1 && totalW > 0) {
        const w = Math.max(28, (viewW / totalW) * viewW);
        thumb.style.width = w + "px";
        thumb.style.transform =
          "translate3d(" + (x / limit) * (viewW - w) + "px,0,0)";
      }
    }
    return x;
  }
  function selected(r: number, c: number) {
    return (
      r >= Math.min(range.r, range.y) &&
      r <= Math.max(range.r, range.y) &&
      c >= Math.min(range.c, range.x) &&
      c <= Math.max(range.c, range.x)
    );
  }
  function mark() {
    for (const strip of strips(range.group))
      for (const area of strip.querySelectorAll<HTMLElement>(".record-cell"))
        area.classList.toggle(
          "marked",
          selected(+strip.dataset.r, +area.dataset.c),
        );
  }
  function jump(p: N, r: number, c: number) {
    if (r < 0 || c < 0 || c >= p.view.columns.length) return;
    if (r > p.c.length) {
      if (r !== p.c.length + 1) return;
      const n = make();
      app.change("新增记录", (tx) => tx.insert(p.id, p.c.length, [n]));
      app.render();
      p = get(p.id);
    }
    const e = focus(r ? get(p.c[r - 1]) : p, (r ? "value:" : "column:") + c);
    e?.select();
  }
  function refresh(p: N, r: number, c: number) {
    app.render();
    const now = get(p.id);
    jump(
      now,
      Math.min(r, now.c.length),
      Math.min(c, now.view.columns.length - 1),
    );
  }
  function source(p: N, strip: HTMLElement) {
    const old = project(p, get),
      d = dialog("编辑表格 Markdown"),
      area = el(d, "textarea", "table-source"),
      err = el(d, "div", "math-error");
    area.value = tableMarkdown(old);
    el(d, "button", "option", "应用", () => {
      if (
        !strip.isConnected ||
        get(p.id) !== p ||
        JSON.stringify(project(p, get)) !== JSON.stringify(old)
      ) {
        err.textContent = "表格已更新。请复制草稿并重新打开。";
        return;
      }
      const lines = area.value.trim().split("\n"),
        parsed = readTable(lines, 0);
      if (!parsed || parsed.end !== lines.length - 1) {
        err.textContent = "请检查表头和分隔行";
        return;
      }
      const g = parsed.table;
      if (
        g.cells.length < old.cells.length ||
        g.widths.length < old.widths.length
      ) {
        err.textContent = "为保留子笔记，请通过行列菜单删除记录或列。";
        return;
      }
      if (
        !app.change("编辑表格源码", (tx) => {
          fillCells(tx, p, 0, 0, g.cells, get);
          const view = get(p.id).view;
          tx.patch(p.id, {
            view: {
              ...view,
              columns: view.columns.map((c, j) => ({
                ...c,
                align: g.align[j],
              })),
            },
          });
        })
      )
        return;
      d.close();
      app.render();
    });
    area.focus();
  }
  function stripFor(host: HTMLElement, p: N, row?: N) {
    const header = !row,
      cols = p.view.columns,
      w = cols.length,
      id = p.id,
      record = row || p;
    const r = header ? 0 : p.c.indexOf(row.id) + 1;
    const strip = el(
      host,
      "div",
      "record-strip" + (header ? " record-head sheet" : ""),
    );
    strip.dataset.group = id;
    strip.dataset.r = String(r);
    const track = el(strip, "div", "record-track");
    const width = cols.map((c) => c.width + "px").join(" ");
    track.style.gridTemplateColumns = width;
    const savedX = scrolls.get(id) || 0;
    if (savedX) track.style.transform = "translate3d(" + -savedX + "px,0,0)";
    strip.addEventListener(
      "wheel",
      (e) => {
        const dx =
          Math.abs(e.deltaX) > Math.abs(e.deltaY)
            ? e.deltaX
            : e.shiftKey && e.deltaY
              ? e.deltaY
              : 0;
        if (!dx) return;
        e.preventDefault();
        const limit = maxScrollOf(strip);
        if (limit > 0) applyScroll(id, (scrolls.get(id) || 0) + dx, strip);
      },
      { passive: false },
    );
    let touch: {
      x: number;
      y: number;
      base: number;
      axis: "" | "x" | "y";
    } | null = null;
    strip.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 1 || maxScrollOf(strip) <= 0) {
          touch = null;
          return;
        }
        const t = e.touches[0];
        touch = {
          x: t.clientX,
          y: t.clientY,
          base: scrolls.get(id) || 0,
          axis: "",
        };
      },
      { passive: true },
    );
    strip.addEventListener(
      "touchmove",
      (e) => {
        if (!touch || e.touches.length !== 1) return;
        const t = e.touches[0],
          dx = t.clientX - touch.x,
          dy = t.clientY - touch.y;
        if (!touch.axis) {
          if (Math.hypot(dx, dy) < 6) return;
          touch.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        }
        if (touch.axis === "x") {
          e.preventDefault();
          applyScroll(id, touch.base - dx, strip);
        }
      },
      { passive: false },
    );
    strip.addEventListener("touchend", () => (touch = null), { passive: true });
    strip.addEventListener("touchcancel", () => (touch = null), {
      passive: true,
    });
    if (header) {
      const bar = el(strip, "div", "record-scrollbar"),
        thumb = el(bar, "div", "record-scrollbar-thumb");
      thumb.onpointerdown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        thumb.setPointerCapture(e.pointerId);
        const startX = e.clientX,
          base = scrolls.get(id) || 0,
          limit = maxScrollOf(strip),
          travel = Math.max(1, strip.clientWidth - thumb.offsetWidth);
        thumb.onpointermove = (ev) => {
          if (limit > 0)
            applyScroll(
              id,
              base + ((ev.clientX - startX) / travel) * limit,
              strip,
            );
        };
        thumb.onlostpointercapture = () => (thumb.onpointermove = null);
      };
    }
    requestAnimationFrame(() => {
      if (strip.isConnected) applyScroll(id, scrolls.get(id) || 0, strip);
    });
    const latest = () => get(id)?.view?.columns ?? cols;
    function changeCols(next: Column[], j: number) {
      app.change("调整列", (tx) =>
        tx.patch(id, { view: { ...get(id).view, columns: next } }),
      );
      refresh(get(id), r, j);
    }
    function addCol(j: number) {
      const curCols = latest(),
        next = curCols.slice();
      let i = 1;
      while (curCols.some((c) => c.name === "属性 " + i)) i++;
      next.splice(j, 0, column("属性 " + i));
      changeCols(next, j);
    }
    function moveCol(j: number, k: number) {
      const curCols = latest();
      if (!j || k < 1 || k >= curCols.length) return;
      const next = curCols.slice();
      next.splice(k, 0, ...next.splice(j, 1));
      changeCols(next, k);
    }
    function menu(anchor: HTMLElement, j: number) {
      const current = get(id),
        curCols = current.view.columns,
        col = curCols[j];
      type Item = Parameters<typeof popup>[2][number];
      const opts: Item[] = [];
      if (row) {
        opts.push(["plus", "下方插入行", () => ops.add(current, r)]);
        if (r > 1)
          opts.push([
            "left",
            "上移行",
            () => ops.move([row.id], id, current.c[r - 2]),
          ]);
        if (r < current.c.length)
          opts.push([
            "right",
            "下移行",
            () => ops.move([row.id], id, current.c[r + 1]),
          ]);
        opts.push(["trash", "删除行", () => ops.removeNodes([row.id])]);
      }
      opts.push(
        [
          "note",
          j ? "重命名属性" : "设置标题列名",
          () => blocks.editColumn(current, j),
        ],
        ["plus", "右侧插入列", () => addCol(j + 1)],
      );
      if (j > 1) opts.push(["left", "左移列", () => moveCol(j, j - 1)]);
      if (j && j < curCols.length - 1)
        opts.push(["right", "右移列", () => moveCol(j, j + 1)]);
      for (const [label, align] of [
        ["左", "left"],
        ["中", "center"],
        ["右", "right"],
      ] as const)
        opts.push([
          "view",
          label + "对齐",
          () =>
            changeCols(
              curCols.map((c) => (c.id === col.id ? { ...c, align } : c)),
              j,
            ),
        ]);
      if (j)
        opts.push([
          "trash",
          "删除列",
          () => {
            app.change("删除列并保留属性文字", (tx) =>
              removeColumn(tx, current, j, get),
            );
            app.render();
            app.message("已有属性已转为普通条目", true);
          },
        ]);
      opts.push(
        [
          "copy",
          "复制 Markdown",
          async () => {
            try {
              await navigator.clipboard.writeText(
                tableMarkdown(project(current, get)),
              );
              app.message("已复制表格");
            } catch {
              app.message("无法写入剪贴板");
            }
          },
        ],
        ["note", "编辑 Markdown", () => source(current, strip)],
      );
      popup(app.pop, anchor, opts, []);
    }
    function apply(values: string[][], top: number, left: number) {
      if (
        app.change("填写单元格", (tx) =>
          fillCells(tx, get(id), top, left, values, get),
        )
      )
        refresh(p, top, left);
    }
    function areaFor(j: number) {
      const col = cols[j],
        colId = col.id,
        currentCol = () =>
          get(id)?.view?.columns.find((c) => c.id === colId) ?? col,
        box = el(track, "div", "record-cell"),
        preview = el(box, "div", "preview"),
        input = el(box, "textarea", "edit cell");
      box.dataset.c = String(j);
      input.rows = 1;
      input.dataset.node = record.id;
      input.dataset.field = (header ? "column:" : "value:") + j;
      input.style.textAlign = preview.style.textAlign = col.align;
      input.setAttribute(
        "aria-label",
        header ? "第" + (j + 1) + "列表头" : "第" + r + "行第" + (j + 1) + "列",
      );
      input.value = header ? col.name : (field(row, col, get)?.t ?? "");
      const errEl = header ? el(box, "div", "record-head-error") : null;
      const errId = header ? "head-err-" + crypto.randomUUID().slice(0, 8) : "";
      if (errEl) {
        errEl.id = errId;
        errEl.setAttribute("role", "alert");
        errEl.hidden = true;
        errEl.onpointerdown = (e) => {
          e.preventDefault();
          input.focus();
        };
      }
      let lastName = col.name;
      let headerErr = "";
      const setHeaderError = (msg: string) => {
        headerErr = msg;
        box.classList.toggle("is-invalid", Boolean(msg));
        if (errEl) {
          errEl.textContent = msg ? `${msg}（按 Esc 还原）` : "";
          errEl.hidden = !msg;
        }
        if (msg) {
          input.setAttribute("aria-invalid", "true");
          input.setAttribute("aria-describedby", errId);
        } else {
          input.removeAttribute("aria-invalid");
          input.removeAttribute("aria-describedby");
        }
      };
      const paint = () => {
        preview.innerHTML = inline(input.value) || "&#8203;";
      };
      paint();
      const choose = (extend = false) => {
        if (extend && range?.group === id) {
          range.y = r;
          range.x = j;
        } else range = { group: id, r, c: j, y: r, x: j };
        mark();
      };
      input.onfocus = () => {
        app.endGroup();
        choose();
        resize(input);
        const cur = scrolls.get(id) || 0,
          left = box.offsetLeft,
          right = left + box.offsetWidth,
          view = strip.clientWidth;
        if (left < cur) applyScroll(id, left, strip);
        else if (right > cur + view) applyScroll(id, right - view, strip);
      };
      input.onpointerdown = (e) => {
        if (e.button !== 0) return;
        if (e.shiftKey && range?.group === id) {
          e.preventDefault();
          choose(true);
          return;
        }
        choose();
        drag = e.pointerType === "mouse";
      };
      input.onpointerenter = (e) => {
        if (drag && e.buttons === 1 && range?.group === id) {
          choose(true);
          getSelection()?.removeAllRanges();
        } else if (!e.buttons) drag = false;
      };
      input.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        menu(input, j);
      };
      let composing = false;
      const update = () => {
        resize(input);
        if (header) {
          if (!composing && headerErr) {
            const owner = get(id);
            const activeCol = owner?.view?.columns[j];
            if (activeCol?.id === colId && activeCol.name === lastName) {
              setHeaderError(
                validateInlineHeader(owner.view.columns, j, input.value),
              );
            }
          }
          return;
        }
        if (composing || !get(row.id)) return;
        const now = get(row.id),
          activeCol = currentCol(),
          v = input.value;
        if ((field(now, activeCol, get)?.t ?? "") === v) return;
        app.change(
          "编辑单元格",
          (tx) => writeCell(tx, now, activeCol, v, get),
          row.id + ":cell:" + colId,
        );
        const a = field(get(row.id), activeCol, get);
        if (a) {
          app.indicators.rename(a.id, v);
          const other = app.page.querySelector<HTMLTextAreaElement>(
            'textarea[data-node="' + CSS.escape(a.id) + '"][data-field="t"]',
          );
          if (other) {
            other.value = v;
            const preview = other.parentElement.querySelector(".preview");
            if (preview) preview.innerHTML = inline(v);
          }
        }
      };
      input.addEventListener("compositionstart", () => (composing = true));
      input.addEventListener("compositionend", () => {
        composing = false;
        update();
      });
      input.oninput = update;
      const commitHeader = () => {
        if (!header || !strip.isConnected) return true;
        const owner = get(id),
          activeCol = owner?.view?.columns[j];
        if (!activeCol || activeCol.id !== colId) return true;
        if (activeCol.name !== lastName) {
          if (input.value === lastName) {
            lastName = activeCol.name;
            input.value = activeCol.name;
            setHeaderError("");
            return true;
          }
          setHeaderError("列已在其他位置更新，当前草稿已保留");
          return false;
        }
        const reason = validateInlineHeader(owner.view.columns, j, input.value);
        if (reason) {
          setHeaderError(reason);
          return false;
        }
        const name = input.value.trim();
        setHeaderError("");
        if (name !== lastName) {
          app.change("修改列名", (tx) => renameColumn(tx, owner, j, name, get));
          lastName = name;
          if (j) {
            for (const rid of get(id).c) {
              const a = field(get(rid), activeCol, get);
              if (!a) continue;
              const btn = app.page
                .querySelector(
                  'textarea[data-node="' +
                    CSS.escape(a.id) +
                    '"][data-field="t"]',
                )
                ?.closest(".with-key")
                ?.querySelector(".property-key");
              if (btn) btn.textContent = name + "：";
            }
          }
        }
        input.value = name;
        return true;
      };
      input.onblur = () => {
        app.endGroup();
        commitHeader();
        paint();
      };
      const multi = () =>
        range?.group === id && (range.r !== range.y || range.c !== range.x);
      function bounds() {
        return [
          Math.min(range.r, range.y),
          Math.max(range.r, range.y),
          Math.min(range.c, range.x),
          Math.max(range.c, range.x),
        ];
      }
      function clear() {
        const [top, end, left, right] = bounds();
        if (end)
          apply(
            Array.from({ length: end - Math.max(1, top) + 1 }, () =>
              Array(right - left + 1).fill(""),
            ),
            Math.max(1, top),
            left,
          );
      }
      input.oncopy = input.oncut = (e) => {
        if (!multi() && input.selectionStart !== input.selectionEnd) return;
        e.preventDefault();
        e.stopPropagation();
        const [top, end, left, right] = bounds();
        e.clipboardData.setData(
          "text/plain",
          toTSV(
            project(get(id), get)
              .cells.slice(top, end + 1)
              .map((a) => a.slice(left, right + 1)),
          ),
        );
        if (e.type === "cut") clear();
      };
      input.onpaste = (e) => {
        const text = e.clipboardData.getData("text/plain");
        if (!text || !/[\n\t]/.test(text)) return;
        e.preventDefault();
        const [top, , left] = bounds();
        apply(
          readTable(text.split(/\r?\n/), 0)?.table.cells ?? fromTSV(text),
          top,
          left,
        );
      };
      input.onkeydown = (e) => {
        if (e.isComposing || composing || e.keyCode === 229) return;
        const k = e.key;
        if (k === "Escape") {
          if (header) {
            const activeCol = get(id)?.view?.columns[j];
            if (activeCol?.id === colId) lastName = activeCol.name;
            input.value = lastName;
            setHeaderError("");
            resize(input);
            paint();
          }
          choose();
          input.blur();
          return;
        }
        if (k === "Enter" && e.shiftKey && !header) return;
        if (k === "Enter" || k === "Tab") {
          e.preventDefault();
          if (header) {
            const ok = commitHeader();
            paint();
            if (!ok) return;
          }
          input.blur();
          if ((e.metaKey || e.ctrlKey) && k === "Enter") {
            blocks.exitBlock(id);
            return;
          }
          const cur = get(id);
          if (k === "Enter") {
            if (!header) {
              ops.add(cur, r);
              jump(get(id), r + 1, j);
            } else jump(cur, 1, j);
          } else {
            const cw = cur.view.columns.length;
            const n = Math.max(0, r * cw + j + (e.shiftKey ? -1 : 1));
            jump(cur, Math.floor(n / cw), n % cw);
          }
          return;
        }
        if (k.startsWith("Arrow") && e.shiftKey) {
          e.preventDefault();
          const cur = get(id);
          range.x = Math.max(
            0,
            Math.min(
              cur.view.columns.length - 1,
              range.x + Number(k === "ArrowRight") - Number(k === "ArrowLeft"),
            ),
          );
          range.y = Math.max(
            0,
            Math.min(
              cur.c.length,
              range.y + Number(k === "ArrowDown") - Number(k === "ArrowUp"),
            ),
          );
          mark();
        } else if (multi() && ["Backspace", "Delete"].includes(k)) {
          e.preventDefault();
          clear();
        }
      };
      if (header) {
        const more = el(box, "button", "col-action", "···", () =>
          menu(more, j),
        );
        more.title = "列操作";
        more.draggable = !!j;
        more.ondragstart = (e) =>
          e.dataTransfer.setData("application/x-column", id + " " + j);
        box.ondragover = (e) => {
          if (j && e.dataTransfer.types.includes("application/x-column"))
            e.preventDefault();
        };
        box.ondrop = (e) => {
          const value = e.dataTransfer.getData("application/x-column");
          if (value.startsWith(id + " ")) {
            e.preventDefault();
            moveCol(Number(value.slice(id.length + 1)), j);
          }
        };
        const handle = el(box, "span", "column-drag");
        handle.onpointerdown = (e) => {
          e.preventDefault();
          handle.setPointerCapture(e.pointerId);
          const startCols = latest(),
            baseWidth = startCols[j]?.width ?? col.width;
          let size = baseWidth;
          handle.onpointermove = (ev) => {
            size = Math.min(
              2000,
              Math.max(60, baseWidth + ev.clientX - e.clientX),
            );
            const widths = latest()
              .map((a, k) => (j === k ? size : a.width) + "px")
              .join(" ");
            for (const s of strips(id)) {
              const tr = trackOf(s);
              if (tr) tr.style.gridTemplateColumns = widths;
            }
            applyScroll(id, scrolls.get(id) || 0, strip);
          };
          handle.onlostpointercapture = () => {
            handle.onpointermove = null;
            if (strip.isConnected)
              changeCols(
                latest().map((a, k) => (k === j ? { ...a, width: size } : a)),
                j,
              );
          };
        };
      }
    }
    cols.forEach((_, j) => areaFor(j));
    if (header) {
      const add = el(host, "button", "edge-add", "＋", () => addCol(w));
      add.title = "添加列";
      if (!p.c.length)
        el(host, "button", "edge-row", "＋ 行", () => ops.add(get(id)));
    } else if (r === p.c.length)
      el(host, "button", "edge-row", "＋", () => ops.add(get(id))).title =
        "添加行";
  }
  return stripFor;
}
