import type { ViewState, Operations, Dialogs } from "../../../types/ui.d.ts";
import type { OutlineNode } from "../../../types/outline.d.ts";
import { Icon, Tool } from "../../ui/components.tsx";
import { popup } from "../../ui/dom.js";
import { mountRow } from "../../ui/components.tsx";
type NavItem = {
  id: string;
  d?: number;
  favorite?: boolean;
  group?: string;
  hide?: boolean;
  height: number;
};
export function createSidebar(
  app: ViewState,
  ops: Pick<Operations, "add">,
  dialogs: Pick<Dialogs, "menu">,
  go: (node: OutlineNode) => void,
  header: () => void,
) {
  let navHost: HTMLDivElement;
  const { title } = app.indicators;
  function Sidebar() {
    return (
      <>
        <div
          class="nav"
          onClick={() => {
            app.searching = true;
            header();
            if (innerWidth <= 780) app.side.classList.add("off");
          }}
        >
          <Icon name="search" />
          搜索
        </div>
        <div
          class="nav"
          onClick={(e) =>
            popup(
              app.pop,
              e.currentTarget,
              (app.recent.length ? app.recent : [app.current])
                .map(app.get)
                .filter(Boolean)
                .map((x) => ["clock", x.t, () => go(x)]),
            )
          }
        >
          <Icon name="clock" />
          最近访问
        </div>
        <div
          class="virtual"
          ref={(el) => {
            navHost = el;
          }}
        />
        <div
          class="nav"
          onClick={() => {
            go(app.get("home"));
            ops.add(app.here());
          }}
        >
          <Icon name="plus" />
          新建节点
        </div>
      </>
    );
  }
  function NavRow(item: NavItem) {
    const { id, group, favorite, d } = item;
    if (group)
      return (
        <div
          class="section"
          onClick={() => {
            if (id === "*") app.hideStars = !app.hideStars;
            else app.hideHome = !app.hideHome;
            sidebar();
          }}
        >
          <Icon name={id === "*" ? "star" : "home"} />
          {group}
          <b>
            <Icon name={item.hide ? "right" : "down"} />
          </b>
        </div>
      );
    const x = app.get(id),
      open = app.expanded.has(id),
      text = title(id, x.t);
    return (
      <div
        class="nav"
        classList={{ selected: id === app.current }}
        style={{ "padding-left": 9 + Math.min(d || 0, 8) * 17 + "px" }}
        onClick={() => go(app.get(id))}
        onContextMenu={(e) => {
          e.preventDefault();
          dialogs.menu(app.get(id), e.currentTarget);
        }}
      >
        {!favorite &&
          (x.c.length ? (
            <Tool
              name={open ? "down" : "right"}
              label="展开或折叠"
              onClick={() => {
                if (open) app.expanded.delete(id);
                else app.expanded.add(id);
                sidebar();
                app.save();
              }}
            />
          ) : (
            <i />
          ))}
        <span data-label={id}>{text() || "未命名"}</span>
      </div>
    );
  }
  function sidebar() {
    const items: NavItem[] = [
      { id: "*", group: "收藏夹", hide: app.hideStars, height: 48 },
    ];
    if (!app.hideStars)
      for (const id of app.model.stars)
        items.push({ id, favorite: true, height: 32 });
    items.push({ id: "/", group: "首页", hide: app.hideHome, height: 48 });
    if (!app.hideHome)
      for (const [x, d] of app.model.walk(
        "home",
        (x) => !x.p || app.show || !x.done,
        (x) => !x.p || app.expanded.has(x.id),
      ))
        if (d) items.push({ id: x.id, d: d - 1, height: 32 });
    app.navList.reset(navHost, items, (host: HTMLElement, item: NavItem) =>
      mountRow(host, () => <NavRow {...item} />),
    );
  }
  return { Sidebar, sidebar };
}
