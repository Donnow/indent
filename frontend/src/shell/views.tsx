import { Show } from "solid-js";
import { visit } from "./navigation.ts";
import { visibleNodes } from "../features/outline/visibleNodes.ts";
import { setPageTitle } from "../ui/title.ts";
import { render as mount } from "solid-js/web";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import type {
  ViewState,
  Operations,
  Editor,
  Dialogs,
} from "../../types/ui.d.ts";
import { el, resize } from "../ui/dom.js";
import { mountRow } from "../ui/components.tsx";
import { createHeader } from "./Header.tsx";
import { createSidebar } from "./Sidebar.tsx";
import { createMobileBar } from "./MobileBar.tsx";
import { Row } from "../features/outline/OutlineRow.tsx";
export function createViews(
  app: ViewState,
  ops: Operations,
  ed: Editor,
  dialogs: Dialogs,
) {
  const { Header, header, setDirectory, toggleSearch, open } = createHeader(
    app,
    ops,
    dialogs,
    go,
    render,
    content,
  );
  const { Sidebar, sidebar } = createSidebar(app, ops, dialogs, go, {
    open,
    setDirectory,
    toggleSearch,
  });
  const { MobileBar, syncMobileBar } = createMobileBar(app, ops);
  const rowActions = { app, ops, ed, dialogs, go };
  const disposers: (() => void)[] = [];
  let alertHost: HTMLDivElement | null = null;
  let mobileBarHost: HTMLDivElement | null = null;
  function StorageAlertBanner() {
    const alert = app.indicators.storageAlert;
    const conflict = app.indicators.localConflict;
    return (
      <>
        <Show when={alert()}>
          {(item) => (
            <div
              id="storage-alert"
              class="storage-alert"
              role="alert"
              data-kind={item().kind}
              data-code={item().code}
            >
              <span class="storage-alert-text">
                本地未保存：{item().message}
                （当前内容仍在内存中，刷新可能丢失）
              </span>
              <button
                class="storage-alert-export"
                onClick={() => app.exportJSON()}
              >
                导出当前内容
              </button>
            </div>
          )}
        </Show>
        <Show when={!alert() && conflict()}>
          {(item) => (
            <div id="local-conflict-alert" class="storage-alert" role="alert">
              <span class="storage-alert-text">
                需要处理冲突：与另一窗口存在 {item().conflicts.length}{" "}
                处并发修改，未确认前双方内容均已保留
              </span>
              <button
                class="storage-alert-export"
                onClick={() => app.openLocalConflictDialog()}
              >
                查看并处理冲突
              </button>
            </div>
          )}
        </Show>
      </>
    );
  }
  // Rewrap the active textarea as the sidebar changes the writing width.
  let lastWidth = 0;
  const pageSize = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (width === lastWidth) return;
    lastWidth = width;
    const field = document.activeElement;
    if (
      field instanceof HTMLTextAreaElement &&
      field.matches("textarea.edit") &&
      app.page.contains(field)
    )
      resize(field);
  });
  pageSize.observe(app.page);
  function go(x: OutlineNode, track = true) {
    if (!x) return;
    visit(app, x, track);
    app.savePreferences();
    if (innerWidth <= 780) setDirectory(false);
    render();
    if (app.page.parentElement) app.page.parentElement.scrollTop = 0;
  }
  function content() {
    app.selection = app.drag = null;
    ops.syncActiveGuide(null);
    app.page.replaceChildren();
    const x = app.here();
    app.page.classList.toggle(
      "wide",
      x.kind === "table" || x.view?.mode === "table",
    );
    ed.editor(app.page, x, "t", true);
    if (x.note !== undefined) ed.editor(app.page, x, "note");
    const { items, positions, filtered } = visibleNodes(
      app.model,
      x,
      app.search.query,
      app.show,
    );
    app.positions = positions;
    app.list.reset(
      el(app.page, "div", "virtual"),
      items,
      (host: HTMLElement, item: { id: string; d: number }, index: number) =>
        mountRow(host, () => <Row {...rowActions} {...item} index={index} />),
    );
    if (filtered && !items.length)
      el(app.page, "div", "small", "没有找到匹配的条目");
  }

  function render() {
    if (!disposers.length) {
      disposers.push(mount(() => <Header />, app.bar));
      disposers.push(mount(() => <Sidebar />, app.side));
      alertHost = document.createElement("div");
      alertHost.className = "storage-alert-host";
      app.bar.after(alertHost);
      disposers.push(mount(() => <StorageAlertBanner />, alertHost));
      mobileBarHost = document.createElement("div");
      mobileBarHost.className = "mobile-bar-host";
      app.page.parentElement?.after(mobileBarHost);
      disposers.push(mount(() => <MobileBar />, mobileBarHost));
    }
    app.pop.hidden = true;
    if (app.current !== app.here().id) {
      app.current = app.here().id;
      app.savePreferences();
    }
    setPageTitle(app.here().t);
    sidebar();
    content();
    header();
    syncMobileBar();
  }

  return {
    go,
    render,
    header,
    setDirectory,
    dispose() {
      pageSize.disconnect();
      for (const dispose of disposers.splice(0)) dispose();
      alertHost?.remove();
      alertHost = null;
      mobileBarHost?.remove();
      mobileBarHost = null;
    },
  };
}
