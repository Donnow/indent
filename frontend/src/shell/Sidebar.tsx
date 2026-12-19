import type { ViewState, Operations, Dialogs } from "../../types/ui.d.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { Icon, Tool, mountRow } from "../ui/components.tsx";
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
  dialogs: Pick<Dialogs, "menu" | "versions">,
  go: (node: OutlineNode) => void,
) {
  let navHost: HTMLDivElement;
  const { title, saving, sync } = app.indicators;
  function Sidebar() {
    return (
      <>
        <div
          class="virtual"
          ref={(el) => {
            navHost = el;
          }}
        />
        <div class="side-foot">
          <button
            id="sync"
            title={"设备同步 · " + sync().label}
            classList={{ error: sync().error }}
            onClick={() => app.sync?.panel()}
          >
            <Icon name="cloud" />
            {sync().label}
          </button>
          <button
            id="status"
            title={saving().failure || "历史版本与备份"}
            classList={{ error: !!saving().failure }}
            onClick={() => dialogs.versions()}
          >
            {saving().failure
              ? "保存失败 · 导出"
              : saving().pending
                ? "保存中…"
                : "已保存"}
          </button>
        </div>
      </>
    );
  }
  function NavRow(item: NavItem) {
    const { id, group, favorite, d } = item;
    if (group)
      return (
        <div class="section">
          <button
            aria-expanded={!item.hide}
            onClick={() => {
              if (id === "*") app.hideStars = !app.hideStars;
              else app.hideHome = !app.hideHome;
              sidebar();
            }}
          >
            {group}
            <Icon name={item.hide ? "right" : "down"} />
          </button>
          {id === "/" && (
            <Tool
              name="plus"
              label="新建节点"
              onClick={() => {
                go(app.get("home"));
                ops.add(app.here());
              }}
            />
          )}
        </div>
      );
    const x = app.get(id),
      open = app.expanded.has(id),
      text = title(id, x.t);
    const label = () => text() || "未命名";
    return (
      <div
        class="nav"
        classList={{ selected: !favorite && id === app.current, favorite }}
        style={{ "--level": String(Math.min(d || 0, 8)) }}
        onContextMenu={(e) => {
          e.preventDefault();
          dialogs.menu(app.get(id), e.currentTarget);
        }}
      >
        {!favorite &&
          (x.c.length ? (
            <button
              class="nav-fold"
              aria-expanded={open}
              aria-label={open ? "折叠目录" : "展开子目录"}
              onClick={() => {
                if (open) app.expanded.delete(id);
                else app.expanded.add(id);
                sidebar();
                app.savePreferences();
              }}
            >
              <Icon name="right" />
            </button>
          ) : (
            <i />
          ))}
        <button
          class="jump"
          aria-label={label()}
          aria-current={!favorite && id === app.current ? "page" : undefined}
          onClick={() => go(app.get(id))}
        >
          {!/^\p{Extended_Pictographic}/u.test(label()) && (
            <Icon name={x.c.length ? "folder" : "note"} />
          )}
          <span data-label={id}>{label()}</span>
        </button>
      </div>
    );
  }
  function sidebar() {
    const items: NavItem[] = [];
    if (app.model.stars.size) {
      items.push({ id: "*", group: "收藏", hide: app.hideStars, height: 40 });
      if (!app.hideStars)
        for (const id of app.model.stars)
          items.push({ id, favorite: true, height: 36 });
    }
    items.push({ id: "/", group: "目录", hide: app.hideHome, height: 52 });
    if (!app.hideHome)
      for (const [x, d] of app.model.walk(
        "home",
        (x) => !x.p || app.show || !x.done,
        (x) => !x.p || app.expanded.has(x.id),
      ))
        if (d) items.push({ id: x.id, d: d - 1, height: 36 });
    app.navList.reset(navHost, items, (host: HTMLElement, item: NavItem) =>
      mountRow(host, () => <NavRow {...item} />),
    );
  }
  return { Sidebar, sidebar };
}
