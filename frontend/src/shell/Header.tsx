import { For, Show, createSignal } from "solid-js";
import type { ViewState, Operations, Dialogs } from "../../types/ui.d.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { BrandMark, Icon, Tool } from "../ui/components.tsx";
import { popup } from "../ui/dom.js";

export function createHeader(
  app: ViewState,
  ops: Pick<Operations, "fold">,
  dialogs: Pick<Dialogs, "versions" | "menu" | "workspace">,
  go: (node: OutlineNode, track?: boolean) => void,
  render: () => void,
  content: () => void,
) {
  const { saving, sync, title, localConflict } = app.indicators;
  const [bar, updateBar] = createSignal({
    chain: [] as OutlineNode[],
    back: false,
    forward: false,
    searching: false,
    show: true,
  });
  const [open, setOpen] = createSignal(false);
  function setDirectory(value: boolean) {
    setOpen(value);
    app.side.classList.toggle("off", !value);
    app.side.inert = !value;
    app.page.inert = value && innerWidth <= 780;
  }
  function travel(from: string[], to: string[]) {
    to.push(app.current);
    go(app.get(from.pop()) || app.get("home"), false);
  }
  function header() {
    const chain: OutlineNode[] = [];
    for (let x = app.here(); x?.p; x = app.parent(x)) chain.unshift(x);
    updateBar({
      chain,
      back: !!app.back.length,
      forward: !!app.forward.length,
      searching: app.search.active,
      show: app.show,
    });
    const crumb = app.bar.querySelector("#crumb");
    if (crumb) crumb.scrollLeft = crumb.scrollWidth;
    const search = app.bar.querySelector<HTMLInputElement>("#search");
    if (search) {
      search.value = app.search.query;
      search.focus();
    }
  }
  function toggleSearch() {
    if (innerWidth <= 780) setDirectory(false);
    if (app.search.active) app.search.close();
    else app.search.open("");
    header();
    content();
  }
  function displayMenu(anchor: HTMLElement) {
    popup(app.pop, anchor, [
      [
        "check",
        app.show ? "隐藏已完成项" : "显示已完成项",
        () => {
          app.show = !app.show;
          app.savePreferences();
          render();
        },
      ],
      [
        "bold",
        app.md ? "关闭 Markdown" : "开启 Markdown",
        () => {
          app.md = !app.md;
          app.savePreferences();
          render();
        },
      ],
      ["down", "全部展开", () => ops.fold(app.here(), false, true)],
      ["right", "全部折叠", () => ops.fold(app.here(), true, true)],
    ]);
  }
  function Header() {
    return (
      <>
        <div class="collapsed-controls">
          <button
            id="directory-toggle"
            aria-expanded={open()}
            aria-controls="directory"
            aria-label={open() ? "收起目录" : "展开目录"}
            title={open() ? "收起目录" : "展开目录"}
            aria-keyshortcuts="Meta+Backslash Control+Backslash"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setDirectory(!open())}
          >
            <Icon name="panel" />
          </button>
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
        </div>
        <div class="history">
          <Tool
            name="left"
            label="后退"
            disabled={!bar().back}
            onClick={() => travel(app.back, app.forward)}
          />
          <Tool
            name="right"
            label="前进"
            disabled={!bar().forward}
            onClick={() => travel(app.forward, app.back)}
          />
        </div>
        <div id="crumb">
          <Tool name="home" label="首页" onClick={() => go(app.get("home"))} />
          <For each={bar().chain}>
            {(node) => {
              const text = title(node.id, node.t);
              return (
                <>
                  <Icon name="right" />
                  <button onClick={() => go(app.get(node.id))}>
                    {text() || "未命名"}
                  </button>
                </>
              );
            }}
          </For>
        </div>
        <Show when={!open() && saving().failure}>
          <button
            class="error alert"
            title={"本地未保存：" + saving().failure}
            onClick={dialogs.versions}
          >
            本地未保存 · 导出
          </button>
        </Show>
        <Show when={!open() && !saving().failure && localConflict()}>
          <button
            class="error alert"
            title="需要处理多窗口冲突 · 点击对照两个版本"
            onClick={() => app.openLocalConflictDialog()}
          >
            需要处理冲突
          </button>
        </Show>
        <Show
          when={
            !open() && sync().error && !saving().failure && !localConflict()
          }
        >
          <button
            class="error alert"
            title={
              sync().label === "有冲突"
                ? "需要处理冲突 · 点击查看两个版本"
                : "设备同步 · " + sync().label
            }
            onClick={() => app.sync?.panel()}
          >
            {sync().label === "有冲突" ? "需要处理冲突" : sync().label}
          </button>
        </Show>
        <Show
          when={bar().searching}
          fallback={
            <button
              class="find"
              title="搜索（⌘F）"
              aria-label="搜索"
              onClick={toggleSearch}
            >
              <Icon name="search" />
              <span>查找</span>
              <kbd>⌘ K</kbd>
            </button>
          }
        >
          <input
            id="search"
            aria-label="查找"
            placeholder="在当前页面查找"
            on:input={(e) => {
              if (app.page.parentElement) app.page.parentElement.scrollTop = 0;
              app.search.open(e.currentTarget.value);
              content();
            }}
          />
          <Tool name="close" label="退出搜索" onClick={toggleSearch} />
        </Show>
        <Tool
          name="view"
          label="显示选项"
          class={bar().show ? "" : "active"}
          onClick={(e) => displayMenu(e.currentTarget)}
        />
        <Tool
          name="more"
          label="页面选项"
          onClick={(e) => dialogs.menu(app.here(), e.currentTarget, true)}
        />
      </>
    );
  }
  return { Header, header, setDirectory, toggleSearch, open };
}
