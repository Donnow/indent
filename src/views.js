import { btn, el, elHtml, icon, popup } from "./dom.js";
/**
 * @param {ReturnType<typeof import("./state.js").createAppState>} app
 * @param {ReturnType<typeof import("./operations.js").createOperations>} ops
 * @param {ReturnType<typeof import("./editor.js").createEditor>} ed
 * @param {ReturnType<typeof import("./dialogs.js").createDialogs>} dialogs
 */
export function createViews(app, ops, ed, dialogs) {
  function go(x, track = true) {
    if (!x) return;
    if (track && app.current !== x.id) {
      app.back.push(app.current);
      app.forward = [];
    }
    app.current = x.id;
    app.recent = [
      app.current,
      ...app.recent.filter((i) => i !== app.current),
    ].slice(0, 10);
    app.q = "";
    app.searching = false;
    if (innerWidth <= 780) app.side.classList.add("off");
    render();
    scrollTo(0, 0);
  }

  function header() {
    app.bar.replaceChildren();
    btn(app.bar, "menu", "切换侧边栏", () => app.side.classList.toggle("off"));
    /** @type {[keyof typeof import("./dom.js").paths, string[], string[]][]} */
    const navStacks = [
      ["left", app.back, app.forward],
      ["right", app.forward, app.back],
    ];
    for (const [k, a, b] of navStacks)
      btn(
        app.bar,
        k,
        k === "left" ? "后退" : "前进",
        () => {
          b.push(app.current);
          go(app.get(a.pop()) || app.get("home"), false);
        },
        "optional",
      ).disabled = !a.length;
    btn(app.bar, "home", "首页", () => go(app.get("home")));
    const crumb = el(app.bar, "div");
    crumb.id = "crumb";
    const chain = [];
    for (let x = app.here(); x && x.p; x = app.parent(x)) chain.unshift(x);
    for (const x of chain) {
      crumb.insertAdjacentHTML("beforeend", icon("right"));
      el(crumb, "button", "", x.t || "未命名", () => go(x));
    }
    crumb.scrollLeft = crumb.scrollWidth;
    if (app.searching) {
      const s = el(app.bar, "input");
      s.id = "search";
      s.placeholder = "搜索";
      s.value = app.q;
      s.oninput = () => {
        scrollTo(0, 0);
        app.q = s.value;
        content();
      };
      s.focus();
    }
    btn(app.bar, app.searching ? "close" : "search", "搜索（⌘F）", () => {
      app.searching = !app.searching;
      app.q = "";
      header();
      content();
    });
    btn(app.bar, "check", app.show ? "隐藏已完成项" : "显示已完成项", () => {
      app.show = !app.show;
      render();
      app.message(app.show ? "已显示完成的条目" : "已隐藏完成的条目");
    }).style.opacity = app.show ? "1" : "0.45";
    btn(
      app.bar,
      "star",
      app.here().star ? "取消收藏" : "收藏此页",
      () => ops.star(app.here()),
      app.here().star ? "starred" : "",
    );
    el(app.bar, "button", "", "仅本地", () => app.sync?.panel()).id = "sync";
    app.sync?.status();
    el(app.bar, "button", "", "", dialogs.versions).id = "status";
    app.status();
    btn(app.bar, "more", "页面选项", (e) =>
      dialogs.menu(app.here(), e.currentTarget, true),
    );
  }

  function sidebar() {
    app.side.replaceChildren();
    function link(k, label, fn) {
      const item = elHtml(app.side, "div", "nav", icon(k), fn);
      item.append(label);
    }
    link("search", "搜索", () => {
      app.searching = true;
      header();
      if (innerWidth <= 780) app.side.classList.add("off");
    });
    link("clock", "最近访问", (e) =>
      popup(
        app.pop,
        e.currentTarget,
        (app.recent.length ? app.recent : [app.current])
          .map(app.get)
          .filter(Boolean)
          .map((x) => ["clock", x.t, () => go(x)]),
      ),
    );
    const items = [];
    items.push({ group: "收藏夹", id: "*", hide: app.hideStars, height: 48 });
    if (!app.hideStars)
      for (const id of app.model.stars)
        items.push({ id, favorite: true, height: 32 });
    items.push({ group: "首页", id: "/", hide: app.hideHome, height: 48 });
    if (!app.hideHome)
      for (const [x, d] of app.model.walk(
        "home",
        (x) => !x.p || app.show || !x.done,
        (x) => !x.p || app.expanded.has(x.id),
      ))
        if (d) items.push({ id: x.id, d: d - 1, height: 32 });
    app.navList.reset(
      el(app.side, "div", "virtual"),
      items,
      (container, item) => {
        if (item.group) {
          const section = elHtml(
            container,
            "div",
            "section",
            icon(item.id === "*" ? "star" : "home"),
            () => {
              if (item.id === "*") app.hideStars = !app.hideStars;
              else app.hideHome = !app.hideHome;
              sidebar();
            },
          );
          section.append(item.group);
          elHtml(section, "b", "", icon(item.hide ? "right" : "down"));
          return section;
        }
        const { id, favorite, d } = item,
          x = app.get(id),
          open = app.expanded.has(id);
        const row = el(
          container,
          "div",
          "nav" + (id === app.current ? " selected" : ""),
          "",
          () => go(app.get(id)),
        );
        row.style.paddingLeft = 9 + Math.min(d || 0, 8) * 17 + "px";
        if (x.c.length && !favorite)
          btn(row, open ? "down" : "right", "展开或折叠", () => {
            open ? app.expanded.delete(id) : app.expanded.add(id);
            sidebar();
            app.save();
          });
        else if (!favorite) el(row, "i");
        el(row, "span", "", x.t || "未命名").dataset.label = id;
        row.oncontextmenu = (e) => {
          e.preventDefault();
          dialogs.menu(app.get(id), row);
        };
        return row;
      },
    );
    link("plus", "新建节点", () => {
      go(app.get("home"));
      ops.add(app.here());
    });
  }

  function makeRow(container, { id, d }, i) {
    const x = app.get(id),
      open = !x.fold || !!app.q;
    const row = el(container, "div", "row" + (x.done ? " done" : ""));
    row.style.setProperty(
      "--depth",
      String(Math.min(d, innerWidth < 780 ? 6 : 13)),
    );
    row.classList.toggle("picked", !!ops.selected(i));
    btn(
      row,
      "more",
      "更多操作",
      (e) => dialogs.menu(app.get(id), e.currentTarget),
      "dots",
    );
    if (x.c.length) {
      const f = el(row, "button", "fold" + (open ? " open" : ""), "", (ev) =>
        ops.fold(app.get(id), !!open, ev.altKey),
      );
      f.title = open ? "折叠" : "展开";
    }
    const b = el(
      row,
      "button",
      "bullet" + (x.c.length && !open ? " closed" : ""),
      "",
      () => go(app.get(id)),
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
      const a = app.get(e.dataTransfer.getData("application/x-outline"));
      if (!a || !app.positions.has(a.id)) return;
      for (let y = x; y; y = app.parent(y)) if (y.id === a.id) return;
      ops.move(a, x.p, id);
    };
    if (x.task)
      btn(
        row,
        "check",
        x.done ? "标为未完成" : "标为已完成",
        () => ops.complete(app.get(id)),
        "task",
      ).innerHTML = x.done ? icon("check") : "";
    const body = el(row, "div", "body");
    ed.editor(body, x);
    if (x.note !== undefined) ed.editor(body, x, "note");
    const toggle = el(
      row,
      "button",
      "task-switch",
      x.task ? "转普通" : "转待办",
      () => ops.toggleTask(app.get(id)),
    );
    toggle.title =
      (x.task ? "转为普通条目" : "转为待办事项") + "（⌘⇧L / Ctrl+Shift+L）";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.onmousedown = (ev) => ev.preventDefault();
    row.oncontextmenu = (e) => {
      e.preventDefault();
      dialogs.menu(app.get(id), b);
    };
    return row;
  }

  function content() {
    app.selection = app.drag = null;
    app.page.replaceChildren();
    const x = app.here();
    app.page.classList.toggle("wide", x.kind === "table");
    ed.editor(app.page, x, "t", true);
    if (x.note !== undefined) ed.editor(app.page, x, "note");
    const hits = app.model.search(app.q),
      items = [];
    app.positions = new Map();
    for (const [y, d] of app.model.walk(
      x.id,
      (y) => y === x || ((app.show || !y.done) && (!hits || hits.has(y.id))),
      (y) => y === x || !!hits || !y.fold,
    )) {
      if (!d) continue;
      app.positions.set(y.id, items.length);
      items.push({
        id: y.id,
        d: d - 1,
        height: 29 + (y.note != null ? 21 : 0) + (y.lang != null ? 50 : 0),
      });
    }
    app.list.reset(el(app.page, "div", "virtual"), items, makeRow);
    if (hits && !items.length)
      el(app.page, "div", "small", "没有找到匹配的条目");
    btn(app.page, "plus", "添加条目", () => ops.add(app.here()), "add");
  }

  function render() {
    app.pop.hidden = true;
    app.current = app.here().id;
    document.title = app.here().t + " · WorkFlowy";
    sidebar();
    content();
    header();
    app.save();
  }

  return { go, render, header };
}
