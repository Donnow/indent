import type { Accessor } from "solid-js";
import type { ViewState, Operations, Dialogs } from "../../types/ui.d.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { BrandMark, Icon, Tool, mountRow } from "../ui/components.tsx";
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
  dialogs: Pick<Dialogs, "menu" | "versions" | "workspace">,
  go: (node: OutlineNode) => void,
  controls: {
    open: Accessor<boolean>;
    setDirectory: (value: boolean) => void;
    toggleSearch: () => void;
  },
) {
  let navHost: HTMLDivElement;
  const { title, saving, sync, localConflict } = app.indicators;
  const appEnv = import.meta.env.VITE_APP_ENV;
  const envLabel =
    appEnv && appEnv !== "production"
      ? appEnv === "staging"
        ? "测试环境"
        : appEnv
      : "";
  function Sidebar() {
    return (
      <>
        <div class="side-top">
          <div class="side-head">
            <button
              class="workspace"
              title="工作区菜单"
              aria-haspopup="true"
              onClick={(e) => dialogs.workspace(e.currentTarget, go)}
            >
              <BrandMark />
              <span>一格 · Indent</span>
              <Icon name="down" />
            </button>
            <button
              id="side-toggle"
              aria-expanded={controls.open()}
              aria-controls="directory"
              aria-label="收起目录"
              title="收起目录"
              aria-keyshortcuts="Meta+Backslash Control+Backslash"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => controls.setDirectory(false)}
            >
              <Icon name="panel" />
            </button>
          </div>
          {envLabel && <div class="env-badge">{envLabel} · 数据与生产隔离</div>}
          <button
            class="side-search"
            title="搜索（⌘K）"
            aria-label="搜索"
            onClick={controls.toggleSearch}
          >
            <Icon name="search" />
            <span>查找</span>
            <kbd>⌘ K</kbd>
          </button>
        </div>
        <div
          class="side-body"
          ref={(el) => {
            app.navList.setScroll(el);
          }}
        >
          <div
            class="virtual"
            ref={(el) => {
              navHost = el;
            }}
          />
        </div>
        <div class="side-foot">
          <button
            id="sync"
            title={
              sync().label === "有冲突"
                ? "需要处理冲突 · 点击查看两个版本"
                : ["离线", "待同步", "待解锁", "已暂停", "等待重试"].includes(
                      sync().label,
                    )
                  ? "本地已保存，等待同步 · " + sync().label
                  : "设备同步 · " + sync().label
            }
            classList={{ error: sync().error }}
            onClick={() => app.sync?.panel()}
          >
            <Icon name="cloud" />
            {sync().label}
          </button>
          <button
            id="status"
            title={
              saving().failure
                ? "本地未保存：" + saving().failure + " · 点击立即导出完整备份"
                : localConflict()
                  ? "需要处理冲突 · 点击对照两个版本"
                  : !saving().pending &&
                      [
                        "离线",
                        "待同步",
                        "待解锁",
                        "已暂停",
                        "等待重试",
                      ].includes(sync().label)
                    ? "本地已保存，等待同步 · 点击查看历史版本与备份"
                    : "历史版本与备份"
            }
            classList={{ error: !!saving().failure || !!localConflict() }}
            onClick={() =>
              localConflict()
                ? app.openLocalConflictDialog()
                : dialogs.versions()
            }
          >
            {saving().failure
              ? "本地未保存 · 导出"
              : localConflict()
                ? "需要处理冲突"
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
