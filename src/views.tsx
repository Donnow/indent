import { setPageTitle } from "./ui/title.ts";
import { render as mount } from "solid-js/web";
import type { OutlineNode } from "../types/outline.d.ts";
import type { ViewState, Operations, Editor, Dialogs } from "../types/ui.d.ts";
import { el, btn } from "./ui/dom.js";
import { mountRow } from "./ui/components.tsx";
import { createHeader } from "./ui/Header.tsx";
import { createSidebar } from "./features/sidebar/Sidebar.tsx";
import { Row } from "./features/outline/OutlineRow.tsx";
export function createViews(
  app: ViewState,
  ops: Operations,
  ed: Editor,
  dialogs: Dialogs,
) {
  const { Header, header } = createHeader(
    app,
    ops,
    dialogs,
    go,
    render,
    content,
  );
  const { Sidebar, sidebar } = createSidebar(app, ops, dialogs, go, header);
  const rowActions = { app, ops, ed, dialogs, go };
  const disposers: (() => void)[] = [];
  function go(x: OutlineNode, track = true) {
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
    app.list.reset(
      el(app.page, "div", "virtual"),
      items,
      (host: HTMLElement, item: { id: string; d: number }, index: number) =>
        mountRow(host, () => <Row {...rowActions} {...item} index={index} />),
    );
    if (hits && !items.length)
      el(app.page, "div", "small", "没有找到匹配的条目");
    btn(app.page, "plus", "添加条目", () => ops.add(app.here()), "add");
  }

  function render() {
    if (!disposers.length) {
      disposers.push(mount(() => <Header />, app.bar));
      disposers.push(mount(() => <Sidebar />, app.side));
    }
    app.pop.hidden = true;
    app.current = app.here().id;
    setPageTitle(app.here().t);
    sidebar();
    content();
    header();
    app.save();
  }

  return {
    go,
    render,
    header,
    dispose() {
      for (const dispose of disposers.splice(0)) dispose();
    },
  };
}
