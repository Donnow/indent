import { createSyncWriter } from "./sync-write.js";
import { validate } from "../shared/model.js";
import { WindowList } from "./window.js";
import { download, el } from "./dom.js";

export const PREF_KEY = "wf-outline-view-v2";

/** @param {{bar: HTMLElement, side: HTMLElement, page: HTMLElement, pop: HTMLElement, toast: HTMLElement}} dom */
export function createAppState(dom) {
  const writer = createSyncWriter();
  const app = {
    ...dom,
    /** @type {import("../shared/model.js").Outline | null} */
    model: null,
    /** @type {Awaited<ReturnType<typeof import("./storage.js").openStore>>} */
    db: null,
    /** @type {Awaited<ReturnType<typeof import("./sync.js").syncController>>} */
    sync: null,
    current: "home",
    show: true,
    /** @type {string[]} */
    recent: [],
    /** @type {Set<string>} */
    expanded: new Set(),
    /** @type {string[]} */
    back: [],
    /** @type {string[]} */
    forward: [],
    q: "",
    searching: false,
    hideStars: false,
    hideHome: false,
    timer: null,
    list: new WindowList(),
    navList: new WindowList(dom.side),
    undo: [],
    redo: [],
    positions: new Map(),
    selection: null,
    drag: null,
    pending: 0,
    failure: "",
    lastEdit: 0,
    backupTimer: null,
    ime: false,
    dirty: false,
    md: true,
    render: () => {},
    /** @type {(x: any, field?: string, pos?: number) => HTMLTextAreaElement | undefined} */
    focusNode: () => undefined,
    /** @type {(x: any, track?: boolean) => void} */
    go: () => {},
    get(id) {
      return app.model.rows.get(id);
    },
    parent(x) {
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
    status() {
      const e = document.querySelector("#status");
      if (e instanceof HTMLElement) {
        e.textContent = app.failure
          ? "保存失败 · 导出"
          : app.pending
            ? "保存中…"
            : "已保存";
        e.classList.toggle("error", !!app.failure);
        e.title = app.failure || "历史版本与备份";
      }
    },
    message(s, withUndo = false) {
      app.toast.hidden = false;
      app.toast.textContent = s;
      if (withUndo) el(app.toast, "button", "", "撤销", () => app.restore());
      clearTimeout(app.timer);
      app.timer = setTimeout(() => (app.toast.hidden = true), 4500);
    },
    scheduleBackup() {
      app.dirty = true;
      if (!app.backupTimer && !document.hidden)
        app.backupTimer = setTimeout(app.checkpoint, 300000);
    },
    async checkpoint() {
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
      writer.interrupt();
    },
    persist(changes, label) {
      writer.interrupt();
      if (app.failure) return;
      app.pending++;
      app.status();
      app.db
        .commit(changes, label)
        .then(() => {
          app.scheduleBackup();
          app.sync?.dirty();
        })
        .catch((err) => {
          if (!app.failure) {
            app.failure = err.message;
            app.message("未保存：" + app.failure + "。请立即导出备份");
          }
        })
        .finally(() => {
          app.pending--;
          app.status();
        });
    },
    change(label, fn, group = "") {
      const changes = app.model.change(fn);
      if (!changes.length) return;
      const last = app.undo.at(-1);
      if (
        group &&
        last?.group === group &&
        Date.now() - app.lastEdit < 800 &&
        last.changes.length === 1 &&
        changes.length === 1
      ) {
        last.changes[0][2] = changes[0][2];
      } else {
        const active =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        app.undo.push({
          label,
          changes,
          group,
          current: app.current,
          focus: active?.dataset.node,
          field: active?.dataset.field,
          pos:
            active instanceof HTMLTextAreaElement ||
            active instanceof HTMLInputElement
              ? active.selectionStart
              : null,
        });
        if (app.undo.length > 100) app.undo.shift();
      }
      app.lastEdit = Date.now();
      app.redo.length = 0;
      app.persist(changes, label);
    },
    restore(reverse = false) {
      const item = (reverse ? app.redo : app.undo).pop();
      if (!item) return;
      app.lastEdit = 0;
      const changes = app.model.apply(item.changes, reverse ? 2 : 1);
      (reverse ? app.undo : app.redo).push(item);
      app.persist(changes, (reverse ? "重做" : "撤销") + item.label);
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
    async replaceRows(rows) {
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
    async applySync(changes, reset, previous) {
      app.pending++;
      app.status();
      try {
        await writer.commit(app.db, changes, reset, previous);
        if (changes.length) {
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
          app.model.apply(changes, 2);
          // Undo frames reference the previous branch and cannot be replayed over a remote edit.
          app.undo.length = app.redo.length = 0;
          app.render();
          if (focus) {
            const next = app.focusNode(
              app.get(focus),
              field,
              start ?? Infinity,
            );
            if (next && start != null && end != null)
              next.setSelectionRange(start, end);
          }
        }
        app.scheduleBackup();
      } catch (err) {
        if (err.retry) throw err;
        app.failure = err.message;
        app.message("同步写入失败，请导出本地备份");
        throw err;
      } finally {
        app.pending--;
        app.status();
      }
    },
  };
  return app;
}
