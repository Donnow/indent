import { syncController } from "./sync.js";
import { renderGrid } from "./grid.js";
import { grid, fillGrid, fromTSV } from "../shared/table-data.js";
import { formula } from "./formula.js";
import { highlight } from "../vendor/highlight.js";
import { Outline, make, migrate, validate } from "../shared/model.js";
import { parse, markdown, fence, inline, esc } from "./markdown.js";
import { WindowList } from "./window.js";
import { openStore } from "./storage.js";
import { legacy } from "./legacy.js";
const $ = (s) => document.querySelector(s),
  bar = $("header"),
  side = $("aside"),
  page = $("article"),
  pop = $("#pop"),
  toast = $("#toast");
const paths = {
  menu: "M4 6h16M4 12h16M4 18h16",
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  down: "M5 9l7 7 7-7",
  home: "M2 11L12 2l10 9M5 9v11q0 1 1 1h4v-7h4v7h4q1 0 1-1V9",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  star: "M12 2l3 6.5 7 1-5 5 1.2 7L12 18l-6.2 3.5L7 14.5l-5-5 7-1Z",
  check: "M4 12l5 5L20 6",
  more: "M5 12h.1M12 12h.1M19 12h.1",
  plus: "M12 4v16M4 12h16",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2",
  inbox: "M2 13l4-9h12l4 9v7H2zM2 13h6l2 3h4l2-3h6",
  calendar: "M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h2v2H8z",
  copy: "M8 8h12v13H8zM15 5V3H4v13h1",
  trash: "M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3",
  note: "M4 16L17 3l4 4L8 20l-5 1zM15 5l4 4",
  close: "M5 5l14 14M19 5L5 19",
  box: "M4 4h16v16H4z",
  save: "M12 2v13m-5-5 5 5 5-5M3 15v6h18v-6",
  bold: "M6 4h8a4 4 0 0 1 0 8H6zm0 8h9a4 4 0 0 1 0 8H6z",
};
const icon = (k) =>
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path ' +
  (k === "more" ? 'style="stroke-width:3.6"' : "") +
  ' d="' +
  paths[k] +
  '"/></svg>';
function el(parent, tag, cls = "", text = "", click) {
  let e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  if (click)
    e.onclick = (ev) => {
      ev.stopPropagation();
      click(ev);
    };
  parent.append(e);
  return e;
}
function elHtml(parent, tag, cls = "", html = "", click) {
  let e = el(parent, tag, cls, "", click);
  e.innerHTML = html;
  return e;
}
function btn(p, k, label, click, c = "") {
  let b = elHtml(p, "button", c, icon(k), click);
  b.title = label;
  b.setAttribute("aria-label", label);
  return b;
}

let model,
  db,
  current,
  show = true,
  recent = [],
  expanded = new Set(),
  back = [],
  forward = [],
  q = "",
  searching = false,
  hideStars = false,
  hideHome = false,
  timer;
const list = new WindowList(),
  navList = new WindowList(side),
  undo = [],
  redo = [];
const get = (id) => model.rows.get(id),
  parent = (x) => get(x.p),
  here = () => get(current) || get("home");
let pending = 0,
  failure = "",
  lastEdit = 0,
  sync,
  backupTimer,
  ime = false,
  dirty = false,
  md = true;
const pref = "wf-outline-view-v2";
function save() {
  try {
    localStorage.setItem(
      pref,
      JSON.stringify({ current, show, recent, expanded: [...expanded], md }),
    );
  } catch {
    message("浏览偏好保存失败");
  }
}
function status() {
  const e = $("#status");
  if (e) {
    e.textContent = failure
      ? "保存失败 · 导出"
      : pending
        ? "保存中…"
        : "已保存";
    e.classList.toggle("error", !!failure);
    e.title = failure || "历史版本与备份";
  }
}
// The editor still shows the previous revision while a sync transaction
// commits. If input wins this race, queue the inverse and old outbox before
// the keystroke in IndexedDB transaction order, then reconcile again.
let incoming;
function interruptSync() {
  if (!incoming || incoming.rollback) return;
  const { changes, previous } = incoming;
  incoming.rollback = db.commit(
    changes.map(([id, before, after]) => [id, after, before]),
    "编辑期间撤回同步",
    { link: previous?.link ?? null, base: [...(previous?.base ?? [])] },
  );
}
function persist(changes, label) {
  interruptSync();
  if (failure) return;
  pending++;
  status();
  db.commit(changes, label)
    .then(() => {
      scheduleBackup();
      sync?.dirty();
    })
    .catch((err) => {
      if (!failure) {
        failure = err.message;
        message("未保存：" + failure + "。请立即导出备份");
      }
    })
    .finally(() => {
      pending--;
      status();
    });
}
window.addEventListener("beforeunload", (e) => {
  if (failure || pending) {
    e.preventDefault();
    e.returnValue = true;
  }
});
function change(label, fn, group = "") {
  const changes = model.change(fn);
  if (!changes.length) return;
  const last = undo.at(-1);
  if (
    group &&
    last?.group === group &&
    Date.now() - lastEdit < 800 &&
    last.changes.length === 1 &&
    changes.length === 1
  ) {
    last.changes[0][2] = changes[0][2];
  } else {
    const active =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    undo.push({
      label,
      changes,
      group,
      current,
      focus: active?.dataset.node,
      field: active?.dataset.field,
      pos:
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLInputElement
          ? active.selectionStart
          : null,
    });
    if (undo.length > 100) undo.shift();
  }
  lastEdit = Date.now();
  redo.length = 0;
  persist(changes, label);
}
function restore(reverse = false) {
  const item = (reverse ? redo : undo).pop();
  if (!item) return;
  lastEdit = 0;
  const changes = model.apply(item.changes, reverse ? 2 : 1);
  (reverse ? undo : redo).push(item);
  persist(changes, (reverse ? "重做" : "撤销") + item.label);
  current = get(item.current)?.id || "home";
  render();
  focusNode(get(item.focus) || get(changes[0][0]), item.field, item.pos);
  toast.hidden = true;
}
function message(s, withUndo = false) {
  toast.hidden = false;
  toast.textContent = s;
  if (withUndo) el(toast, "button", "", "撤销", () => restore());
  clearTimeout(timer);
  timer = setTimeout(() => (toast.hidden = true), 4500);
}
function go(x, track = true) {
  if (!x) return;
  if (track && current !== x.id) {
    back.push(current);
    forward = [];
  }
  current = x.id;
  recent = [current, ...recent.filter((i) => i !== current)].slice(0, 10);
  q = "";
  searching = false;
  if (innerWidth <= 780) side.classList.add("off");
  render();
  scrollTo(0, 0);
}
function header() {
  bar.replaceChildren();
  btn(bar, "menu", "切换侧边栏", () => side.classList.toggle("off"));
  /** @type {[string, string[], string[]][]} */
  const navStacks = [
    ["left", back, forward],
    ["right", forward, back],
  ];
  for (let [k, a, b] of navStacks)
    btn(
      bar,
      k,
      k === "left" ? "后退" : "前进",
      () => {
        b.push(current);
        go(get(a.pop()) || get("home"), false);
      },
      "optional",
    ).disabled = !a.length;
  btn(bar, "home", "首页", () => go(get("home")));
  let crumb = el(bar, "div");
  crumb.id = "crumb";
  let chain = [];
  for (let x = here(); x && x.p; x = parent(x)) chain.unshift(x);
  for (let x of chain) {
    crumb.insertAdjacentHTML("beforeend", icon("right"));
    el(crumb, "button", "", x.t || "未命名", () => go(x));
  }
  crumb.scrollLeft = crumb.scrollWidth;
  if (searching) {
    let s = el(bar, "input");
    s.id = "search";
    s.placeholder = "搜索";
    s.value = q;
    s.oninput = () => {
      scrollTo(0, 0);
      q = s.value;
      content();
    };
    s.focus();
  }
  btn(bar, searching ? "close" : "search", "搜索（⌘F）", () => {
    searching = !searching;
    q = "";
    header();
    content();
  });
  btn(bar, "check", show ? "隐藏已完成项" : "显示已完成项", () => {
    show = !show;
    render();
    message(show ? "已显示完成的条目" : "已隐藏完成的条目");
  }).style.opacity = show ? 1 : 0.45;
  btn(
    bar,
    "star",
    here().star ? "取消收藏" : "收藏此页",
    () => star(here()),
    here().star ? "starred" : "",
  );
  el(bar, "button", "", "仅本地", () => sync?.panel()).id = "sync";
  sync?.status();
  el(bar, "button", "", "", versions).id = "status";
  status();
  btn(bar, "more", "页面选项", (e) => menu(here(), e.currentTarget, true));
}

function sidebar() {
  side.replaceChildren();
  function link(k, label, fn) {
    const item = elHtml(side, "div", "nav", icon(k), fn);
    item.append(label);
  }
  link("search", "搜索", () => {
    searching = true;
    header();
    if (innerWidth <= 780) side.classList.add("off");
  });
  link("clock", "最近访问", (e) =>
    popup(
      e.currentTarget,
      (recent.length ? recent : [current])
        .map(get)
        .filter(Boolean)
        .map((x) => ["clock", x.t, () => go(x)]),
    ),
  );
  const items = [];
  items.push({ group: "收藏夹", id: "*", hide: hideStars, height: 48 });
  if (!hideStars)
    for (const id of model.stars)
      items.push({ id, favorite: true, height: 32 });
  items.push({ group: "首页", id: "/", hide: hideHome, height: 48 });
  if (!hideHome)
    for (const [x, d] of model.walk(
      "home",
      (x) => !x.p || show || !x.done,
      (x) => !x.p || expanded.has(x.id),
    ))
      if (d) items.push({ id: x.id, d: d - 1, height: 32 });
  navList.reset(el(side, "div", "virtual"), items, (container, item) => {
    if (item.group) {
      const section = elHtml(
        container,
        "div",
        "section",
        icon(item.id === "*" ? "star" : "home"),
        () => {
          if (item.id === "*") hideStars = !hideStars;
          else hideHome = !hideHome;
          sidebar();
        },
      );
      section.append(item.group);
      elHtml(section, "b", "", icon(item.hide ? "right" : "down"));
      return section;
    }
    const { id, favorite, d } = item,
      x = get(id),
      open = expanded.has(id);
    const row = el(
      container,
      "div",
      "nav" + (id === current ? " selected" : ""),
      "",
      () => go(get(id)),
    );
    row.style.paddingLeft = 9 + Math.min(d || 0, 8) * 17 + "px";
    if (x.c.length && !favorite)
      btn(row, open ? "down" : "right", "展开或折叠", () => {
        open ? expanded.delete(id) : expanded.add(id);
        sidebar();
        save();
      });
    else if (!favorite) el(row, "i");
    el(row, "span", "", x.t || "未命名").dataset.label = id;
    row.oncontextmenu = (e) => {
      e.preventDefault();
      menu(get(id), row);
    };
    return row;
  });
  link("plus", "新建节点", () => {
    go(get("home"));
    add(here());
  });
}
let positions = new Map(),
  selection,
  drag;
function content() {
  selection = drag = null;
  page.replaceChildren();
  const x = here();
  page.classList.toggle("wide", x.kind === "table");
  editor(page, x, "t", true);
  if (x.note !== undefined) editor(page, x, "note");
  const hits = model.search(q),
    items = [];
  positions = new Map();
  for (const [y, d] of model.walk(
    x.id,
    (y) => y === x || ((show || !y.done) && (!hits || hits.has(y.id))),
    (y) => y === x || hits || !y.fold,
  )) {
    if (!d) continue;
    positions.set(y.id, items.length);
    items.push({
      id: y.id,
      d: d - 1,
      height: 29 + (y.note != null ? 21 : 0) + (y.lang != null ? 50 : 0),
    });
  }
  list.reset(el(page, "div", "virtual"), items, makeRow);
  if (hits && !items.length) el(page, "div", "small", "没有找到匹配的条目");
  btn(page, "plus", "添加条目", () => add(here()), "add");
}
function render() {
  pop.hidden = true;
  current = here().id;
  document.title = here().t + " · WorkFlowy";
  sidebar();
  content();
  header();
  save();
}
function makeRow(container, { id, d }, i) {
  const x = get(id),
    open = !x.fold || !!q;
  const row = el(container, "div", "row" + (x.done ? " done" : ""));
  row.style.setProperty("--depth", Math.min(d, innerWidth < 780 ? 6 : 13));
  row.classList.toggle("picked", selected(i));
  btn(row, "more", "更多操作", (e) => menu(get(id), e.currentTarget), "dots");
  if (x.c.length) {
    const f = el(row, "button", "fold" + (open ? " open" : ""), "", (ev) =>
      fold(get(id), !!open, ev.altKey),
    );
    f.title = open ? "折叠" : "展开";
  }
  const b = el(
    row,
    "button",
    "bullet" + (x.c.length && !open ? " closed" : ""),
    "",
    () => go(get(id)),
  );
  b.title = "进入节点";
  b.draggable = true;
  b.ondragstart = (e) => e.dataTransfer.setData("application/x-outline", id);
  row.ondragover = (e) => {
    if (e.dataTransfer.types.includes("application/x-outline")) {
      e.preventDefault();
      row.style.boxShadow = "inset 0 2px #87b8e1";
    }
  };
  row.ondragleave = () => (row.style.boxShadow = "");
  row.ondrop = (e) => {
    e.preventDefault();
    row.style.boxShadow = "";
    const a = get(e.dataTransfer.getData("application/x-outline"));
    if (!a || !positions.has(a.id)) return;
    for (let y = x; y; y = parent(y)) if (y.id === a.id) return;
    move(a, x.p, id);
  };
  if (x.task)
    btn(
      row,
      "check",
      x.done ? "标为未完成" : "标为已完成",
      () => complete(get(id)),
      "task",
    ).innerHTML = x.done ? icon("check") : "";
  const body = el(row, "div", "body");
  editor(body, x);
  if (x.note !== undefined) editor(body, x, "note");
  const toggle = el(
    row,
    "button",
    "task-switch",
    x.task ? "转普通" : "转待办",
    () => toggleTask(get(id)),
  );
  toggle.title =
    (x.task ? "转为普通条目" : "转为待办事项") + "（⌘⇧L / Ctrl+Shift+L）";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.onmousedown = (ev) => ev.preventDefault();
  row.oncontextmenu = (e) => {
    e.preventDefault();
    menu(get(id), b);
  };
  return row;
}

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
];
function exitBlock(id) {
  const x = get(id);
  if (x.id === current) add(x, 0);
  else add(parent(x), parent(x).c.indexOf(id) + 1);
}
function block(id, props, force = false) {
  const x = get(id);
  if (!x) return;
  const y = make("", props);
  const replace =
    force || (!x.kind && x.lang == null && !x.task && !x.t && id !== current);
  change("插入内容", (tx) => {
    if (replace)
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
    else if (id === current) tx.insert(id, 0, [y]);
    else tx.insert(x.p, parent(x).c.indexOf(id) + 1, [y]);
  });
  q = "";
  render();
  focusNode(get(replace ? id : y.id));
}
function pickGrid(id, commandText = null) {
  const d = dialog("插入表格");
  const label = el(d, "p", "small"),
    picker = el(d, "div", "picker");
  function showSize(h, w) {
    label.textContent = h + " 行 × " + w + " 列";
    Array.from(picker.children).forEach((btn, i) =>
      btn.classList.toggle("on", Math.floor(i / 8) < h && i % 8 < w),
    );
  }
  for (let i = 0; i < 48; i++) {
    const h = Math.floor(i / 8) + 1,
      w = (i % 8) + 1;
    const btn = el(picker, "button", "", "", () => {
      d.close();
      block(
        id,
        { kind: "table", t: "表格", table: grid(h, w) },
        get(id)?.t === commandText,
      );
    });
    btn.setAttribute("aria-label", h + " 行 " + w + " 列");
    btn.onmouseenter = btn.onfocus = () => showSize(h, w);
  }
  showSize(3, 3);
  el(d, "button", "option", "插入 3 × 3 表格", () => {
    d.close();
    block(
      id,
      { kind: "table", t: "表格", table: grid() },
      get(id)?.t === commandText,
    );
  });
}
function imageFile(id, file, force = false, commandText = null) {
  if (!file) return;
  if (!/^image\/(png|jpe?g|gif|webp|avif)$/i.test(file.type))
    return message("请选择 PNG、JPEG、WebP、GIF 或 AVIF 图片");
  if (!file.size) return message("图片文件为空，请重新选择");
  const reader = new FileReader();
  reader.onerror = () => message("读取图片失败");
  reader.onload = () => {
    if (!get(id)) return message("原节点已不存在，请重新选择图片");
    block(
      id,
      { kind: "image", t: force ? get(id).t : "", image: reader.result },
      force || get(id).t === commandText,
    );
  };
  reader.readAsDataURL(file);
}
function chooseImage(id, force = false, commandText = null) {
  const file = document.createElement("input");
  file.type = "file";
  file.accept = "image/png,image/jpeg,image/webp,image/gif,image/avif";
  file.onchange = () => imageFile(id, file.files[0], force, commandText);
  file.click();
}
function command(id, name) {
  pop.hidden = true;
  if (name === "table") return pickGrid(id, get(id).t);
  if (name === "image") return chooseImage(id, false, get(id).t);
  const props = {
    code: { lang: "" },
    todo: { task: true },
    text: {},
    h1: { t: "# " },
    h2: { t: "## " },
    h3: { t: "### " },
  }[name] || { kind: name };
  block(id, props, true);
}
function slash(e) {
  pop.hidden = true;
  if (!/^\/[^\s/]*$/.test(e.value)) return;
  const term = e.value.slice(1).toLowerCase();
  pop.dataset.owner = e.dataset.node;
  const hits = commands.filter(([name, label]) =>
    (name + " " + label).toLowerCase().includes(term),
  );
  if (!hits.length) return;
  pop.replaceChildren();
  pop.hidden = false;
  const rect = e.getBoundingClientRect();
  pop.style.left = Math.max(4, Math.min(innerWidth - 216, rect.left)) + "px";
  hits.forEach(([name, label, glyph]) => {
    const b = el(pop, "button", "cmd", "", () => command(e.dataset.node, name));
    el(b, "span", "", glyph);
    b.append(label);
    el(b, "small", "", "/" + name);
    b.onmousedown = (ev) => ev.preventDefault();
  });
  pop.firstChild.classList.add("active");
  pop.style.top =
    Math.max(4, Math.min(innerHeight - pop.offsetHeight - 8, rect.bottom + 5)) +
    "px";
}
function slashKey(ev, e) {
  if (
    pop.hidden ||
    pop.dataset.owner !== e.dataset.node ||
    !pop.querySelector(".cmd") ||
    !["Enter", "Escape", "ArrowUp", "ArrowDown", "Tab"].includes(ev.key)
  )
    return false;
  ev.preventDefault();
  ev.stopPropagation();
  const active = pop.querySelector(".active");
  if (ev.key === "Escape") pop.hidden = true;
  else if (ev.key === "Enter" || ev.key === "Tab") active.click();
  else {
    const next =
      ev.key === "ArrowUp"
        ? active.previousSibling || pop.lastChild
        : active.nextSibling || pop.firstChild;
    active.classList.remove("active");
    next.classList.add("active");
    next.scrollIntoView({ block: "nearest" });
  }
  return true;
}
function richBlock(body, x) {
  const id = x.id;
  if (x.kind === "table") {
    renderGrid(body, x, {
      el,
      dialog,
      message,
      currentTable: () => get(id)?.table,
      exit: () => exitBlock(id),
      write: (table, field) =>
        change(
          "编辑表格",
          ({ patch }) => patch(id, { table }),
          field ? id + ":cell:" + field : "",
        ),
      plain: (t) => block(id, { t }, true),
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

function resize(e) {
  e.style.height = "0px";
  e.style.height = e.scrollHeight + "px";
}
function editor(body, x, field = "t", title = false) {
  const id = x.id,
    note = field === "note",
    code = !note && x.lang != null;
  if (!note && richBlock(body, x)) return;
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
      change("代码语言", ({ patch }) =>
        patch(id, { lang: lang.value.replace(/[^\w+#.-]/g, "") }),
      );
      paint();
    };
    el(tools, "button", "", "复制", async () => {
      try {
        await navigator.clipboard.writeText(get(id).t);
        message("代码已复制");
      } catch {
        message("无法访问剪贴板");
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
      ? (highlight(e.value, get(id)?.lang) ?? esc(e.value))
      : !md
        ? esc(e.value)
        : inline(e.value);
    if (!e.value && note) preview.textContent = "添加备注";
    if (e.value.endsWith("\n")) preview.append("\u200b");
  };
  paint();
  preview.onmousedown = (ev) => {
    if (ev.target.matches(".tag")) {
      scrollTo(0, 0);
      ev.preventDefault();
      q = ev.target.textContent;
      searching = true;
      render();
    }
  };
  e.onfocus = () => {
    resize(e);
    lastEdit = 0;
  };
  e.onblur = () => {
    paint();
    lastEdit = 0;
    if (title) {
      document.title = e.value + " · WorkFlowy";
      const last = $("#crumb button:last-child");
      if (last) last.textContent = e.value || "未命名";
    }
  };
  let composing = false;
  function update() {
    const value = e.value;
    if (!get(id) || get(id)[field] === value) return;
    change(
      note ? "备注" : "输入",
      ({ patch }) => patch(id, { [field]: value }),
      id + ":" + field,
    );
    for (const label of side.querySelectorAll("[data-label]"))
      if (label.dataset.label === id && !note)
        label.textContent = value || "未命名";
  }
  e.addEventListener("compositionstart", () => {
    composing = true;
    lastEdit = 0;
  });
  e.addEventListener("compositionend", () => {
    composing = false;
    update();
    if (!kind && !title && !note && !code) slash(e);
    resize(e);
  });
  e.oninput = (ev) => {
    resize(e);
    if (composing || ev.isComposing) return;
    update();
    if (kind) return;
    if (!title && !note && !code) {
      slash(e);
      if (md && e.value === "> ") {
        block(id, { kind: "quote" }, true);
        return;
      }
    }
    const marker =
      !title &&
      !note &&
      !code &&
      !get(id).task &&
      md &&
      e.value.match(/^(?:- )?\[([ xX]?)\] /);
    if (marker) {
      change("待办", ({ patch }) =>
        patch(id, {
          task: true,
          done: /x/i.test(marker[1]),
          t: e.value.slice(marker[0].length),
        }),
      );
      render();
      focusNode(get(id), "t", Math.max(0, e.selectionStart - marker[0].length));
    }
  };
  e.onkeydown = (ev) => {
    if (!composing && !ev.isComposing && ev.keyCode !== 229)
      if (!slashKey(ev, e)) keyDown(ev, e, get(id), field, title, code);
  };
  e.onpaste = (ev) => {
    if (composing || (!selection && (note || code || kind))) return;
    const image = Array.from(ev.clipboardData.files).find((f) =>
      f.type.startsWith("image/"),
    );
    if (image) {
      ev.preventDefault();
      imageFile(id, image);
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
      block(id, {
        kind: "table",
        t: "表格",
        table: fillGrid(grid(1, 1), 0, 0, fromTSV(text)),
      });
      return;
    }
    if (
      !text ||
      (!selection &&
        !/[\r\n]/.test(text) &&
        !ev.clipboardData.types.includes("application/x-outline-md"))
    )
      return;
    ev.preventDefault();
    paste(e, parse(text));
  };
  if (!title && !note)
    e.onpointerdown = (ev) => {
      if (ev.button !== 0 || ev.pointerType === "touch") return;
      const i = positions.get(id),
        activeEl =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null,
        active = positions.get(activeEl?.dataset.node);
      if (ev.shiftKey && active != null && active !== i) {
        ev.preventDefault();
        select(selection?.a ?? active, i);
        return;
      }
      drag = i;
    };
}
function focusNode(x, field = "t", pos = Infinity) {
  if (!x) return;
  const i = positions.get(x.id);
  const scope = x.id === current ? page : i != null ? list.mount(i) : null;
  if (field !== "note" && (x.kind === "table" || x.kind === "divider")) {
    const container =
      x.id === current
        ? page.querySelector(":scope > .sheet, :scope > .rule")
        : scope;
    const target =
      x.kind === "divider"
        ? container?.matches(".rule")
          ? container
          : container?.querySelector(".rule")
        : container?.querySelector('[data-field="' + field + '"]') ||
          container?.querySelector(".cell");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
    return;
  }
  const e =
    x.id === current
      ? page.querySelector(
          'article > div:not(.virtual) textarea[data-field="' + field + '"]',
        )
      : scope?.querySelector('textarea[data-field="' + field + '"]');
  if (!e) return;
  e.focus({ preventScroll: true });
  const p = Math.min(pos, e.value.length);
  e.setSelectionRange(p, p);
  e.scrollIntoView({ block: "nearest" });
  return e;
}
function adjacent(e, d) {
  const id = e.dataset.node,
    field = e.dataset.field;
  const i = positions.get(id) ?? -1;
  if (d === 1 && field === "t" && get(id).note !== undefined)
    return [get(id), "note"];
  if (d === -1 && field === "note") return [get(id), "t"];
  const x = i + d === -1 ? here() : get(list.items[i + d]?.id);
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
  if (!note && !code && !selection) {
    if (mod && ev.altKey && (ev.code === "KeyT" || key.toLowerCase() === "t")) {
      stop();
      pickGrid(id);
      return;
    }
    if (x.kind) {
      if (key === "Enter") {
        stop();
        if (x.kind === "math" && !mod && ev.shiftKey) replace("\n");
        else exitBlock(id);
        return;
      }
      if (key === "Backspace" && !start && !end && !mod && !title) {
        stop();
        if (x.kind === "image") {
          e.blur();
          return;
        }
        block(id, { t: x.t }, true);
        focusNode(get(id), "t", 0);
        return;
      }
    } else if (!title && md && key === "Enter") {
      if (x.t === "---" || x.t === "$$" || /^\$\$.*\$\$$/.test(x.t)) {
        stop();
        block(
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
  if (!title && mod && ev.shiftKey && !ev.altKey && key.toLowerCase() === "l") {
    stop();
    toggleTask(x, selection);
    return;
  }
  if (selection) {
    if (key === "Escape") {
      stop();
      select();
      return;
    }
    if (key === "Backspace" || key === "Delete") {
      stop();
      deleteSelected();
      return;
    }
    if (key === "Tab") {
      stop();
      batchIndent(ev.shiftKey);
      return;
    }
    if (!ev.shiftKey && !mod && !["Control", "Meta"].includes(key)) select();
  }
  if (
    ev.shiftKey &&
    ["ArrowUp", "ArrowDown"].includes(key) &&
    !title &&
    !note &&
    !code
  ) {
    stop();
    const i = positions.get(id);
    select(
      selection?.a ?? i,
      (selection?.b ?? i) + (key === "ArrowUp" ? -1 : 1),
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
      edit(x, { bold: !x.bold });
      focusNode(get(id), field, start);
      return;
    }
    replace(mark + e.value.slice(start, end) + mark);
    e.setSelectionRange(start + mark.length, end + mark.length);
    return;
  }
  if (code && (key === "Tab" || key === "Enter")) {
    stop();
    if (mod && key === "Enter") {
      if (title) add(x, 0);
      else add(parent(x), parent(x).c.indexOf(id) + 1);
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
          : "\n" + e.value.slice(0, start).split("\n").at(-1).match(/^\s*/)[0],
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
      complete(x);
      return;
    }
    if (ev.shiftKey) {
      openNote(x);
      return;
    }
    if (title) {
      add(x, 0);
      return;
    }
    const match = md && x.t.match(fence);
    if (match) {
      edit(x, { lang: match[2], t: "" });
      focusNode(get(id));
      return;
    }
    if (!x.t && !x.c.length && x.p !== current) {
      indent(x, true);
      return;
    }
    const y = make(x.t.slice(end), { task: x.task }),
      down = x.c.length && !x.fold;
    change("拆分", ({ patch, insert }) => {
      patch(id, { t: x.t.slice(0, start) });
      insert(down ? id : x.p, down ? 0 : parent(x).c.indexOf(id) + 1, [y]);
    });
    q = "";
    render();
    focusNode(y, "t", 0);
    return;
  }
  if (key === "Tab" && !title) {
    stop();
    indent(x, ev.shiftKey);
    return;
  }
  if (start !== end || ev.shiftKey || mod) return;
  if (!note && !title && !code && key === "Backspace" && !start) {
    stop();
    if (x.task) toggleTask(x);
    else merge(x);
    return;
  }
  if (!note && !title && !code && key === "Delete" && end === x.t.length) {
    const p = parent(x),
      y = get(p.c[p.c.indexOf(id) + 1]);
    if (
      y &&
      !x.c.length &&
      positions.has(y.id) &&
      y.lang == null &&
      !y.kind &&
      !x.kind
    ) {
      stop();
      merge(y);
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

function edit(x, props) {
  change("修改节点", ({ patch }) => patch(x.id, props));
  render();
}
function star(x) {
  edit(x, { star: !x.star });
}
function taskChange(x, label, fn, range) {
  const e = document.activeElement;
  const editing = e instanceof HTMLTextAreaElement && e.dataset.node === x.id;
  const pos = editing ? e.selectionStart : x.t.length,
    end = editing ? e.selectionEnd : pos,
    dir = editing ? e.selectionDirection : undefined;
  change(label, fn);
  render();
  const next = focusNode(get(x.id), editing ? e.dataset.field : "t", pos);
  if (next && editing) next.setSelectionRange(pos, end, dir);
  if (range && next) select(range.a, range.b);
}
function toggleTask(x, range) {
  const nodes = range
    ? list.items
        .slice(Math.min(range.a, range.b), Math.max(range.a, range.b) + 1)
        .map((item) => get(item.id))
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
function complete(x) {
  taskChange(x, x.done ? "标为未完成" : "标为已完成", ({ patch }) =>
    patch(x.id, { done: !x.done }),
  );
}
function fold(x, value, deep) {
  change(value ? "折叠" : "展开", ({ patch }) => {
    for (const [y] of model.walk(
      x.id,
      () => true,
      () => deep,
    ))
      if (y.c.length && !!y.fold !== value) patch(y.id, { fold: value });
  });
  render();
}
function openNote(x) {
  if (x.id !== current && !positions.has(x.id)) go(parent(x));
  if (x.note === undefined) edit(x, { note: "" });
  focusNode(x, "note");
}
function add(p, i = p.c.length) {
  const x = make();
  change("新增", ({ insert }) => insert(p.id, i, [x]));
  q = "";
  render();
  focusNode(x);
}
function remove(x) {
  if (!x.p) return;
  change("删除", ({ detach, drop }) => {
    detach(x.id);
    drop(x.id);
  });
  if (!get(current)) current = x.p;
  render();
  message("已删除", true);
}
function move(x, p, before) {
  change("移动", ({ detach, splice, patch }) => {
    detach(x.id);
    splice(p, before ? get(p).c.indexOf(before) : get(p).c.length, 0, [x.id]);
    patch(x.id, { p });
    patch(p, { fold: false });
  });
  render();
  focusNode(get(x.id));
}
function indent(x, out) {
  const p = parent(x),
    i = p.c.indexOf(x.id);
  if (out && p.id !== current)
    move(x, p.p, parent(p).c[parent(p).c.indexOf(p.id) + 1]);
  else if (!out && i && positions.has(p.c[i - 1])) move(x, p.c[i - 1]);
}
function merge(x) {
  const p = parent(x),
    i = p.c.indexOf(x.id),
    prev = get(p.c[i - 1]);
  if (!x.t && !x.c.length && !x.note) {
    remove(x);
    focusNode(prev || p);
    return;
  }
  if (!prev) {
    indent(x, true);
    return;
  }
  if (
    !positions.has(prev.id) ||
    prev.lang != null ||
    prev.kind ||
    x.kind ||
    (prev.c.length && !prev.fold)
  ) {
    focusNode(get(list.items[positions.get(x.id) - 1]?.id));
    return;
  }
  change("合并", ({ detach, patch, put }) => {
    detach(x.id);
    patch(prev.id, {
      t: prev.t + x.t,
      c: prev.c.concat(x.c),
      note: [prev.note, x.note].filter(Boolean).join("\n") || undefined,
    });
    for (const id of x.c) patch(id, { p: prev.id });
    put(x.id);
  });
  render();
  focusNode(get(prev.id), "t", prev.t.length);
}
function selected(i) {
  return (
    selection &&
    i >= Math.min(selection.a, selection.b) &&
    i <= Math.max(selection.a, selection.b)
  );
}
function select(a, b) {
  selection =
    a == null
      ? null
      : { a, b: Math.max(0, Math.min(b, list.items.length - 1)) };
  for (const [i, row] of list.mounted)
    row.classList.toggle("picked", !!selected(i));
  if (selection) {
    const row = list.mount(selection.b);
    row.classList.add("picked");
    row.scrollIntoView({ block: "nearest" });
    const e = document.activeElement;
    if (e instanceof HTMLTextAreaElement)
      e.setSelectionRange(e.selectionStart, e.selectionStart);
  }
}
document.addEventListener(
  "pointerdown",
  (ev) => {
    if (!ev.shiftKey) select();
  },
  true,
);
document.addEventListener("pointermove", (ev) => {
  if (drag == null || !ev.buttons) return;
  const target = document
    .elementFromPoint(ev.clientX, ev.clientY)
    ?.closest("article .row");
  const i = target instanceof HTMLElement ? target.dataset.index : undefined;
  if (i != null && (+i !== drag || selection)) select(drag, +i);
});
document.addEventListener("pointerup", () => {
  drag = null;
});
function roots() {
  const result = [],
    seen = new Set();
  for (
    let i = Math.min(selection.a, selection.b);
    i <= Math.max(selection.a, selection.b);
    i++
  ) {
    const x = get(list.items[i].id);
    if (!seen.has(x.p)) result.push(x);
    seen.add(x.id);
  }
  return result;
}
function erase(tx, xs) {
  const ids = new Set(xs.map((x) => x.id));
  for (const p of new Set(xs.map((x) => x.p)))
    tx.patch(p, { c: get(p).c.filter((id) => !ids.has(id)) });
  for (const id of ids) tx.drop(id);
}
function deleteSelected() {
  const xs = roots(),
    i = positions.get(xs[0].id);
  change("批量删除", (tx) => erase(tx, xs));
  render();
  focusNode(get(list.items[Math.max(0, i - 1)]?.id) || here());
  message("已删除所选节点及其子节点", true);
}
function batchIndent(out) {
  const xs = roots(),
    p = parent(xs[0]),
    ids = xs.map((x) => x.id),
    i = p.c.indexOf(ids[0]);
  if (xs.some((x, k) => p.c[i + k] !== x.id))
    return message("请选中连续的同级节点");
  const dest = out ? parent(p) : get(p.c[i - 1]);
  if (!dest || (out && p.id === current)) return;
  change("批量缩进", ({ splice, patch }) => {
    splice(p.id, i, xs.length);
    splice(dest.id, out ? dest.c.indexOf(p.id) + 1 : dest.c.length, 0, ids);
    for (const id of ids) patch(id, { p: dest.id });
    patch(dest.id, { fold: false });
  });
  render();
  focusNode(get(ids[0]));
}
for (const name of /** @type {const} */ (["copy", "cut"]))
  document.addEventListener(name, (ev) => {
    if (!selection || !page.contains(document.activeElement)) return;
    const text = roots()
      .map((x) => markdown(model.walk(x.id)))
      .join("\n");
    ev.preventDefault();
    ev.clipboardData?.setData("text/plain", text);
    ev.clipboardData?.setData("application/x-outline-md", text);
    if (name === "cut") deleteSelected();
  });
function paste(e, rows) {
  if (!rows.length) return;
  const xs = selection ? roots() : [],
    x = xs[0] || get(e.dataset.node),
    p = parent(x),
    i = p.c.indexOf(x.id);
  let target = rows[0],
    pos = target.t.length;
  change("粘贴", (tx) => {
    if (xs.length) {
      erase(tx, xs);
      tx.insert(p.id, i, rows);
      return;
    }
    const left = x.t.slice(0, e.selectionStart),
      right = x.t.slice(e.selectionEnd);
    if (!x.t && !x.c.length && !x.note && !x.star && !x.task && !x.bold) {
      tx.detach(x.id);
      tx.drop(x.id);
      tx.insert(p.id, i, rows);
      return;
    }
    if (target.lang != null || target.kind) {
      tx.patch(x.id, { t: left });
      if (right) rows.push(make(right));
      tx.insert(p.id, i + 1, rows);
      return;
    }
    const first = rows.shift();
    for (const y of rows) if (y.p === first.id) y.p = x.id;
    target = rows.at(-1) || x;
    pos = rows.length ? target.t.length : left.length + first.t.length;
    if (rows.length && right) {
      if (target.lang != null || target.kind) rows.push(make(right));
      else target.t += right;
    }
    tx.patch(x.id, {
      t: left + first.t + (rows.length ? "" : right),
      c: first.c.concat(x.c),
      fold: false,
      ...(first.task ? { task: true, done: first.done } : {}),
      note: [x.note, first.note].filter(Boolean).join("\n") || undefined,
    });
    if (rows.length) tx.insert(p.id, i + 1, rows);
  });
  q = "";
  render();
  focusNode(get(target.id), "t", pos);
}

function popup(anchor, options) {
  let r = anchor.getBoundingClientRect();
  pop.replaceChildren();
  pop.hidden = false;
  for (let [k, label, fn] of options) {
    let b = btn(
      pop,
      k,
      label,
      () => {
        pop.hidden = true;
        fn();
      },
      k === "trash" ? "danger" : "",
    );
    b.append(label);
  }
  pop.style.left = Math.max(5, Math.min(innerWidth - 218, r.left)) + "px";
  pop.style.top =
    Math.max(4, Math.min(innerHeight - pop.offsetHeight - 6, r.bottom + 4)) +
    "px";
}

function download(text, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([text], { type: "text/plain;charset=utf-8" }),
  );
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 3000);
}
function exportJSON(rows = [...model.rows.values()]) {
  download(
    JSON.stringify({ version: 2, rows }),
    "大纲-" + Date.now() + ".json",
  );
}
function duplicate(x) {
  const ids = new Map();
  for (const [y] of model.walk(x.id)) ids.set(y.id, make().id);
  const rows = Array.from(model.walk(x.id), ([y]) => ({
    ...y,
    id: ids.get(y.id),
    p: ids.get(y.p),
    c: y.c.map((id) => ids.get(id)),
    star: false,
  }));
  change("创建副本", ({ insert }) =>
    insert(x.p, parent(x).c.indexOf(x.id) + 1, rows),
  );
  render();
}
function menu(x, a, isPage = false) {
  const opts = [];
  if (!isPage)
    opts.push(
      ["home", "进入节点", () => go(x)],
      ["check", x.done ? "标为未完成" : "标为已完成", () => complete(x)],
      [
        "box",
        (x.task ? "转为普通条目" : "转为待办事项") + "　⌘⇧L",
        () => toggleTask(x),
      ],
      ["bold", x.bold ? "取消加粗" : "加粗", () => edit(x, { bold: !x.bold })],
      [
        "note",
        "代码块 / 普通文本",
        () => {
          edit(x, { lang: x.lang != null ? undefined : "" });
          focusNode(get(x.id));
        },
      ],
    );
  opts.push(
    ["note", x.note ? "编辑备注" : "添加备注", () => openNote(x)],
    ["star", x.star ? "取消收藏" : "收藏", () => star(x)],
    ["down", "全部展开", () => fold(x, false, true)],
    ["right", "全部折叠", () => fold(x, true, true)],
  );
  if (isPage)
    opts.push(
      ["left", "撤销", () => restore()],
      ["right", "重做", () => restore(true)],
      [
        "bold",
        md ? "关闭 Markdown" : "开启 Markdown",
        () => {
          md = !md;
          render();
        },
      ],
      [
        "save",
        "导出 Markdown",
        () =>
          download(
            markdown(model.walk(x.id)),
            (x.t.slice(0, 50) || "大纲") + ".md",
          ),
      ],
      ["save", "导出完整备份", () => exportJSON()],
      ["plus", "导入 Markdown / JSON", importFile],
      ["clock", "历史版本与备份", versions],
      ["save", "设备同步", () => sync?.panel()],
      ["note", "编辑帮助", help],
    );
  if (x.p)
    opts.push(
      ["copy", "创建副本", () => duplicate(x)],
      ["trash", "删除", () => remove(x)],
    );
  if (x.kind) {
    const idx = opts.findIndex((o) => o[1] === "代码块 / 普通文本");
    if (idx >= 0) opts.splice(idx, 1);
    if (x.kind !== "table")
      opts.splice(1, 0, [
        "note",
        "转为普通文本",
        () => block(x.id, { t: x.t }, true),
      ]);
  }
  opts.unshift(
    ["plus", "插入表格", () => pickGrid(x.id)],
    ["plus", "插入图片", () => chooseImage(x.id)],
  );
  popup(a, opts);
}
function dialog(title) {
  const d = el(document.body, "dialog");
  el(d, "button", "close", "关闭", () => d.close());
  el(d, "h3", "", title);
  d.onclose = () => d.remove();
  d.showModal();
  return d;
}
function help() {
  elHtml(
    dialog("编辑帮助"),
    "div",
    "guide",
    `空行输入 / 选择块类型，↑ ↓ 选择，回车确认。<br>⌘ Option T　插入表格，支持 Excel 粘贴<br>行内 $公式$，独立公式输入 $$ 回车<br>输入 &gt; 加空格创建引用，--- 回车插入分割线<br>图片可直接粘贴或通过 /image 选择文件。<br><br>Tab / Shift Tab　调整层级<br>Shift Enter　编辑备注<br>⌘ ⇧ L　切换普通条目和待办，支持多选<br>待办行首退格　转为普通条目<br>⌘ Enter　切换完成状态或退出代码块<br>Shift ↑ ↓ 或 Shift 点击　按节点多选，含子节点<br>⌘ C / X / V　复制、剪切、按缩进粘贴<br>⌘ Z / ⇧ ⌘ Z　撤销、重做<br><br>Markdown 在编辑时显示源码，离开后预览。<br># 到 ### 加空格表示标题，输入 [ ] 加空格创建待办。<br>**粗体**　*斜体*　~~删除~~　==高亮==　\`行内代码\`<br>输入 \`\`\`js 后回车创建代码块。Tab 插入两个空格。<br>Windows / Linux 请使用 Ctrl 代替 ⌘。`,
  );
}
async function replaceRows(rows) {
  validate(rows);
  if (failure || pending) return message("请先确认已保存");
  if (!confirm("将替换整个本地大纲。替换前会自动备份，可撤销。继续吗？"))
    return;
  await db.backup();
  const map = new Map(rows.map((x) => [x.id, x]));
  change("恢复大纲", ({ put }) => {
    for (const id of model.rows.keys()) if (!map.has(id)) put(id);
    for (const x of rows) put(x.id, x);
  });
  go(get("home"));
}
function importFile() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".md,.txt,.json";
  input.onchange = async () => {
    try {
      const file = input.files[0],
        text = await file.text();
      if (/\.json$/i.test(file.name)) {
        const data = JSON.parse(text);
        if (data.version === 2) await replaceRows(data.rows);
        else if (data.root) await replaceRows(migrate(data.root));
        else throw Error("不支持的备份格式");
      } else {
        const rows = parse(text);
        if (rows.length) {
          change("导入", ({ insert }) =>
            insert(current, here().c.length, rows),
          );
          q = "";
          render();
          focusNode(rows[0]);
        }
      }
    } catch (err) {
      message("导入失败：" + err.message);
    }
  };
  input.click();
}
async function versions() {
  if (failure) {
    exportJSON();
    return;
  }
  const d = dialog("历史版本与备份");
  el(
    d,
    "p",
    "small",
    "仅保存在此浏览器。清除站点数据会同时删除备份，请定期导出 JSON。",
  );
  el(d, "button", "option", "导出当前完整备份", () => exportJSON());
  try {
    const { keys, history, rev } = await db.versions();
    const base = new Map(model.rows);
    for (const k of keys.reverse()) {
      const row = el(d, "div", "version", "自动备份 · v" + k);
      el(row, "button", "", "导出", async () =>
        exportJSON((await db.read("backup", k)).rows),
      );
      el(row, "button", "", "恢复", async () => {
        try {
          await replaceRows((await db.read("backup", k)).rows);
          d.close();
        } catch (err) {
          d.close();
          message(err.message);
        }
      });
    }
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i];
      el(
        d,
        "button",
        "option",
        new Date(h.time).toLocaleString() +
          " · " +
          h.label +
          " 前  v" +
          (rev - history.length + i),
        async () => {
          const rows = new Map(base);
          for (let j = history.length - 1; j >= i; j--)
            for (const [id, x] of history[j].before)
              if (x) rows.set(id, x);
              else rows.delete(id);
          try {
            await replaceRows([...rows.values()]);
          } catch (err) {
            message(err.message);
          }
          d.close();
        },
      );
    }
  } catch (err) {
    el(d, "p", "", "历史不可用：" + err.message);
  }
}
document.addEventListener("pointerdown", (e) => {
  if (!(e.target instanceof Node)) return;
  if (!pop.contains(e.target)) pop.hidden = true;
  if (
    innerWidth <= 780 &&
    e.target instanceof Element &&
    e.target.closest("main")
  )
    side.classList.add("off");
});
document.addEventListener("keydown", (e) => {
  if (e.isComposing || e.keyCode === 229 || $("dialog") || !model) return;
  if (e.key === "Escape") {
    pop.hidden = true;
    if (searching) {
      searching = false;
      q = "";
      render();
    }
  }
  if (e.ctrlKey || e.metaKey) {
    const k = e.key.toLowerCase();
    if (["f", "k"].includes(k)) {
      e.preventDefault();
      searching = true;
      header();
      $("#search").select();
    }
    if (
      (k === "z" || k === "y") &&
      !(e.target instanceof Element && e.target.matches("input"))
    ) {
      e.preventDefault();
      restore(k === "y" || e.shiftKey);
    }
  }
});
async function boot() {
  db = await openStore();
  let rows = await db.load(),
    state;
  if (!rows) {
    state = legacy();
    rows = validate(migrate(state.root));
    await db.commit(
      rows.map((x) => [x.id, undefined, x]),
      "迁移",
    );
  } else {
    try {
      state = JSON.parse(localStorage.getItem(pref));
    } catch {}
  }
  model = new Outline(rows);
  current = state?.current || "home";
  show = state?.show ?? true;
  md = state?.md ?? true;
  recent = state?.recent || [];
  expanded = new Set(state?.expanded || []);
  side.classList.toggle("off", innerWidth <= 780);
  sync = await syncController({
    db,
    rows: () => model.rows,
    apply: applySync,
    notify: message,
    dialog,
    el,
    exportJSON,
    ready: () => !pending && !failure && !ime,
  });
  render();
  const keys = await db.backupKeys();
  if (!keys.length) await checkpoint();
  else if (!keys.includes(db.revision())) scheduleBackup();
}
document.addEventListener(
  "compositionstart",
  () => {
    ime = true;
    interruptSync();
  },
  true,
);
document.addEventListener("compositionend", () => (ime = false), true);
function scheduleBackup() {
  dirty = true;
  if (!backupTimer && !document.hidden)
    backupTimer = setTimeout(checkpoint, 300000);
}
async function checkpoint() {
  clearTimeout(backupTimer);
  backupTimer = null;
  if (failure) return;
  if (pending || document.hidden) {
    scheduleBackup();
    return;
  }
  dirty = false;
  try {
    await db.backup();
  } catch {
    dirty = true;
    message("自动备份失败，请导出 JSON");
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearTimeout(backupTimer);
    backupTimer = null;
  } else if (dirty) scheduleBackup();
});
async function applySync(changes, reset, previous) {
  pending++;
  status();
  try {
    if (changes.length) incoming = { changes, previous, rollback: null };
    await db.commit(changes, "设备同步", reset);
    const rollback = incoming?.rollback;
    incoming = undefined;
    if (rollback) {
      await rollback;
      throw Object.assign(Error("编辑中，稍后重新同步"), { retry: true });
    }
    if (changes.length) {
      const e = document.activeElement;
      const active = e instanceof HTMLElement ? e : null;
      const textEl =
        e instanceof HTMLTextAreaElement || e instanceof HTMLInputElement
          ? e
          : null;
      const focus = active?.dataset.node,
        field = active?.dataset.field,
        start = textEl?.selectionStart ?? null,
        end = textEl?.selectionEnd ?? null;

      model.apply(changes, 2);
      // Undo frames reference the previous branch and cannot be replayed over a remote edit.
      undo.length = redo.length = 0;
      render();
      if (focus) {
        const next = focusNode(get(focus), field, start ?? Infinity);
        if (next && start != null && end != null)
          next.setSelectionRange(start, end);
      }
    }
    scheduleBackup();
  } catch (err) {
    // A failed sync transaction also invalidates its queued inverse.
    await incoming?.rollback?.catch(() => {});
    incoming = undefined;
    if (err.retry) throw err;
    failure = err.message;
    message("同步写入失败，请导出本地备份");
    throw err;
  } finally {
    pending--;
    status();
  }
}
boot().catch(async (err) => {
  page.replaceChildren();
  el(page, "h2", "", "大纲加载失败，已停止写入");
  el(page, "p", "", err.message);
  if (db) {
    const keys = await db.backupKeys().catch(() => []);
    for (const key of keys.reverse()) {
      el(page, "button", "option", "下载备份 v" + key, async () =>
        exportJSON((await db.read("backup", key)).rows),
      );
      el(page, "button", "option", "从备份恢复 v" + key, async () => {
        if (!confirm("将归档损坏数据，清空旧历史，恢复所选备份。继续吗？"))
          return;
        try {
          await db.recover(key);
          location.reload();
        } catch (err) {
          message("恢复失败：" + err.message);
        }
      });
    }
  }
});
