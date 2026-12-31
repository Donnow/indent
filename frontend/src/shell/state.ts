import { planTables } from "@indent/shared/domain/node-table.ts";
import { createSearch } from "./search.ts";
import { savePreferences } from "./preferences.ts";
import { createBackupScheduler } from "../features/backup/scheduler.ts";
import type {
  OutlineNode,
  NodeChange,
} from "@indent/shared/domain/outline.d.ts";
import type { Outline } from "@indent/shared/domain/model.ts";
import type { openStore } from "../infrastructure/indexedDb.js";
import type { syncController } from "../features/sync/controller.js";
import { createIndicators } from "./signals.ts";
import {
  createEditSession,
  type EditSession,
} from "../document/editSession.ts";
import type { Reset, Previous } from "../document/applyRemote.ts";
import { validate } from "@indent/shared/domain/model.ts";
import { WindowList } from "../ui/window.ts";
import { download, el } from "../ui/dom.js";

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

export function createAppState(dom: Elements, navigation: Navigation) {
  let session: EditSession;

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
          backups.scheduleBackup();
          if (source === "local") app.sync?.dirty();
        },
        failed(message, detail) {
          if (!app.indicators.storageAlert()) {
            app.indicators.setStorageAlert({
              message: app.failure || message,
              kind: detail?.kind || "unknown",
              code: detail?.code || "write_failed",
            });
          }
          app.message(message);
        },
      });
    },
    handleStorageFault(fault: {
      kind: string;
      code: string;
      recoverable: boolean;
      message: string;
    }) {
      if (fault.recoverable) return;
      app.indicators.setStorageAlert({
        message: fault.message,
        kind: fault.kind,
        code: fault.code,
      });
      session?.reportFault(fault.message, {
        kind: fault.kind,
        code: fault.code,
      });
    },
    db: null as Awaited<ReturnType<typeof openStore>>,
    sync: null as Awaited<ReturnType<typeof syncController>>,
    account: null as (() => void) | null,
    current: "home",
    show: true,
    recent: [] as string[],
    expanded: new Set<string>(),
    back: [] as string[],
    forward: [] as string[],
    search: createSearch(),
    hideStars: false,
    hideHome: false,
    timer: null as ReturnType<typeof setTimeout>,
    list: new WindowList(dom.page.parentElement || window),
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
    ime: false,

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
    savePreferences() {
      savePreferences(app);
    },
    message(s: string, withUndo = false) {
      app.toast.hidden = false;
      app.toast.textContent = s;
      if (withUndo) el(app.toast, "button", "", "撤销", () => app.restore());
      clearTimeout(app.timer);
      app.timer = setTimeout(() => (app.toast.hidden = true), 4500);
    },
    dispose() {
      backups.dispose();
      clearTimeout(app.timer);
      void session?.flush();
      app.list.dispose();
      app.navList.dispose();
    },
    startComposition() {
      app.ime = true;
      session?.interrupt();
    },
    get change() {
      return (...args: Parameters<EditSession["edit"]>) => {
        try {
          return session.edit(...args);
        } catch (err) {
          app.message(err.message);
          return undefined;
        }
      };
    },
    restore(reverse = false) {
      const result = session.restore(reverse);
      if (!result) return;
      const { item, changes } = result;
      app.current = app.get(item.current)?.id || "home";
      app.savePreferences();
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
    upgrading: false,
    async upgradeTables() {
      if (app.upgrading) throw Error("正在升级");
      if (app.sync?.isBusy()) throw Error("正在同步，请稍后再试");
      app.upgrading = true;
      try {
        await session.flush();
        if (app.pending || app.failure || app.ime) throw Error("请先保存");
        const rev = app.db.revision();
        const rows = await app.db.migrationBackup(rev);
        const changes = planTables(rows);
        const next = new Map(rows.map((x) => [x.id, x]));
        for (const [id, , x] of changes) next.set(id, x);
        validate([...next.values()]);
        if (app.db.revision() !== rev || app.pending)
          throw Error("数据已变化，请重试");
        if (changes.length) await session.upgrade(changes);
        app.render();
      } finally {
        app.upgrading = false;
      }
    },
    async replaceRows(rows: OutlineNode[]) {
      validate(rows);
      await session?.flush();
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
  const backups = createBackupScheduler(app);
  return { app, backups };
}
