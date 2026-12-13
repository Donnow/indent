import { For, Show, createSignal } from "solid-js";
import type { ViewState, Operations, Dialogs } from "../../types/ui.d.ts";
import type { OutlineNode } from "../../types/outline.d.ts";
import { Icon, Tool } from "./components.tsx";
export function createHeader(
  app: ViewState,
  ops: Pick<Operations, "star">,
  dialogs: Pick<Dialogs, "versions" | "menu">,
  go: (node: OutlineNode, track?: boolean) => void,
  render: () => void,
  content: () => void,
) {
  const { saving, sync, title } = app.indicators;
  const [bar, updateBar] = createSignal({
    chain: [] as OutlineNode[],
    back: false,
    forward: false,
    searching: false,
    show: true,
    star: false,
  });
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
      searching: app.searching,
      show: app.show,
      star: !!app.here().star,
    });
    const crumb = app.bar.querySelector("#crumb");
    if (crumb) crumb.scrollLeft = crumb.scrollWidth;
    const search = app.bar.querySelector<HTMLInputElement>("#search");
    if (search) {
      search.value = app.q;
      search.focus();
    }
  }
  function Header() {
    return (
      <>
        <Tool
          name="menu"
          label="切换侧边栏"
          onClick={() => app.side.classList.toggle("off")}
        />
        <Tool
          name="left"
          label="后退"
          class="optional"
          disabled={!bar().back}
          onClick={() => travel(app.back, app.forward)}
        />
        <Tool
          name="right"
          label="前进"
          class="optional"
          disabled={!bar().forward}
          onClick={() => travel(app.forward, app.back)}
        />
        <Tool name="home" label="首页" onClick={() => go(app.get("home"))} />
        <div id="crumb">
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
        <Show when={bar().searching}>
          <input
            id="search"
            placeholder="搜索"
            on:input={(e) => {
              scrollTo(0, 0);
              app.q = e.currentTarget.value;
              content();
            }}
          />
        </Show>
        <Tool
          name={bar().searching ? "close" : "search"}
          label="搜索（⌘F）"
          onClick={() => {
            app.searching = !app.searching;
            app.q = "";
            header();
            content();
          }}
        />
        <Tool
          name="check"
          label={bar().show ? "隐藏已完成项" : "显示已完成项"}
          style={{ opacity: bar().show ? 1 : 0.45 }}
          onClick={() => {
            app.show = !app.show;
            render();
            app.message(app.show ? "已显示完成的条目" : "已隐藏完成的条目");
          }}
        />
        <Tool
          name="star"
          label={bar().star ? "取消收藏" : "收藏此页"}
          class={bar().star ? "starred" : ""}
          onClick={() => ops.star(app.here())}
        />
        <button
          id="sync"
          title={"设备同步 · " + sync().label}
          classList={{ error: sync().error }}
          onClick={() => app.sync?.panel()}
        >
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
        <Tool
          name="more"
          label="页面选项"
          onClick={(e) => dialogs.menu(app.here(), e.currentTarget, true)}
        />
      </>
    );
  }
  return { Header, header };
}
