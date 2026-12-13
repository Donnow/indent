import type { OutlineNode, NodeChange } from "../types/outline.d.ts";
import type { Outline } from "../shared/domain/model.ts";
import type { openStore } from "./infrastructure/indexedDb.js";
import type { syncController } from "./features/sync/controller.js";
import { createIndicators } from "./signals.ts";
import { createEditSession, type EditSession } from "./document/editSession.ts";
import type { Reset, Previous } from "./document/applyRemote.ts";
import { validate } from "../shared/domain/model.ts";
import { WindowList } from "./ui/window.ts";
import { download, el } from "./ui/dom.js";

type Elements = Record<"bar" | "side" | "page" | "pop" | "toast", HTMLElement>;
interface Navigation {
  render(): void;
  go(x: OutlineNode, track?: boolean): void;
  focusNode(
    x: OutlineNode,
    field?: string,
    pos?: number,
  ): HTMLTextAreaElement | undefined;
}

export const PREF_KEY = "wf-outline-view-v2";

export function createAppState(dom: Elements, navigation: Navigation) {
  let session: EditSession;
  let disposed = false;
  const indicators = createIndicators();
  const app = {
    ...dom,
    ...navigation,
    indicators,
    get model() {
      return session?.model;
    },
    get session() {
      return session;
    },
    openDocument(model: Outline) {
      session = createEditSession(model, app.db, {
        bookmark() {
          const active = document.activeElement;
          return {
            current: app.current,
            focus:
              active instanceof HTMLElement ? active.dataset.node : undefined,
            field:
              active instanceof HTMLElement ? active.dataset.field : undefined,
            pos:
              active instanceof HTMLTextAreaElement ||
              active instanceof HTMLInputElement
                ? active.selectionStart
                : undefined,
          };
        },
        status(state) {
          app.indicators.setSaving(state);
        },
        committed(source) {
          app.scheduleBackup();
          if (source === "local") app.sync?.dirty();
        },
        failed: app.message,
      });
    },
    db: null as Awaited<ReturnType<typeof openStore>>,
    sync: null as Awaited<ReturnType<typeof syncController>>,
    current: "home",
    show: true,
    recent: [] as string[],
    expanded: new Set<string>(),
    back: [] as string[],
    forward: [] as string[],
    q: "",
    searching: false,
    hideStars: false,
    hideHome: false,
    timer: null as ReturnType<typeof setTimeout>,
    list: new WindowList(),
    navList: new WindowList(dom.side),
    get endGroup() {
      return session.endGroup;
    },
    positions: new Map<string, number>(),
    selection: null as { a: number; b: number } | null,
    drag: null as number | null,
    get pending() {
      return indicators.saving().pending;
    },
    get failure() {
      return indicators.saving().failure;
    },
    backupTimer: null as ReturnType<typeof setTimeout>,
    ime: false,
    dirty: false,
    md: true,
    get(id: string): OutlineNode {
      return app.model.rows.get(id);
    },
    parent(x: OutlineNode) {
      return app.get(x.p);
    },
    here() {
      return app.get(app.current) || app.get("home");
    },
    save() {
      try {
        localStorage.setItem(
          PREF_KEY,
          JSON.stringify({
            current: app.current,
            show: app.show,
            recent: app.recent,
            expanded: [...app.expanded],
            md: app.md,
          }),
        );
      } catch {
        app.message("浏览偏好保存失败");
      }
    },
    message(s: string, withUndo = false) {
      app.toast.hidden = false;
      app.toast.textContent = s;
      if (withUndo) el(app.toast, "button", "", "撤销", () => app.restore());
      clearTimeout(app.timer);
      app.timer = setTimeout(() => (app.toast.hidden = true), 4500);
    },
    dispose() {
      disposed = true;
      clearTimeout(app.timer);
      clearTimeout(app.backupTimer);
      app.list.dispose();
      app.navList.dispose();
    },
    scheduleBackup() {
      if (disposed) return;
      app.dirty = true;
      if (!app.backupTimer && !document.hidden)
        app.backupTimer = setTimeout(app.checkpoint, 300000);
    },
    setVisibility(hidden: boolean) {
      if (hidden) {
        clearTimeout(app.backupTimer);
        app.backupTimer = null;
      } else if (app.dirty) app.scheduleBackup();
    },
    async checkpoint() {
      if (disposed) return;
      clearTimeout(app.backupTimer);
      app.backupTimer = null;
      if (app.failure) return;
      if (app.pending || document.hidden) {
        app.scheduleBackup();
        return;
      }
      app.dirty = false;
      try {
        await app.db.backup();
      } catch {
        app.dirty = true;
        app.message("自动备份失败，请导出 JSON");
      }
    },
    startComposition() {
      app.ime = true;
      session?.interrupt();
    },
    get change() {
      return session.edit;
    },
    restore(reverse = false) {
      const result = session.restore(reverse);
      if (!result) return;
      const { item, changes } = result;
      app.current = app.get(item.current)?.id || "home";
      app.render();
      app.focusNode(
        app.get(item.focus) || app.get(changes[0][0]),
        item.field,
        item.pos,
      );
      app.toast.hidden = true;
    },
    exportJSON(rows = [...app.model.rows.values()]) {
      download(
        JSON.stringify({ version: 2, rows }),
        "大纲-" + Date.now() + ".json",
      );
    },
    async replaceRows(rows: OutlineNode[]) {
      validate(rows);
      if (app.failure || app.pending) return app.message("请先确认已保存");
      if (!confirm("将替换整个本地大纲。替换前会自动备份，可撤销。继续吗？"))
        return;
      await app.db.backup();
      const map = new Map(rows.map((x) => [x.id, x]));
      app.change("恢复大纲", ({ put }) => {
        for (const id of app.model.rows.keys()) if (!map.has(id)) put(id);
        for (const x of rows) put(x.id, x);
      });
      app.go(app.get("home"));
    },
    async applySync(changes: NodeChange[], reset: Reset, previous?: Previous) {
      await session.applyRemote(changes, reset, previous);
      if (!changes.length) return;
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
      app.render();
      if (focus) {
        const next = app.focusNode(app.get(focus), field, start ?? Infinity);
        if (next && start != null && end != null)
          next.setSelectionRange(start, end);
      }
    },
  };
  return app;
}
