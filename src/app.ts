import { syncController } from "./features/sync/controller.js";
import { Outline, migrate, validate } from "../shared/domain/model.ts";
import { openStore } from "./infrastructure/indexedDb.js";
import { legacy } from "./legacy.js";
import { createViews } from "./views.tsx";
import { el } from "./ui/dom.js";
import { PREF_KEY, createAppState } from "./state.ts";
import { createOperations } from "./features/outline/operations.ts";
import { createBlocks } from "./features/editor/blocks.ts";
import { createEditor } from "./features/editor/editor.ts";
import { createDialogs } from "./dialogs.js";

const $ = (s: string) => document.querySelector<HTMLElement>(s);
const app = createAppState(
  {
    bar: $("header"),
    side: $("aside"),
    page: $("article"),
    pop: $("#pop"),
    toast: $("#toast"),
  },
  {
    render: () => render(),
    go: (node, track) => go(node, track),
    focusNode: (node, field, pos) => ed.focusNode(node, field, pos),
  },
);

const ops = createOperations(app);
const blocks = createBlocks(app, ops);
const ed = createEditor(app, ops, blocks);
const dialogs = createDialogs(app, ops, blocks);

const {
  go,
  render,
  header,
  dispose: disposeViews,
} = createViews(app, ops, ed, dialogs);

const lifetime = new AbortController();
const { signal } = lifetime;
ops.bindSelectionEvents(signal);

function stopEditor() {
  lifetime.abort();
  app.sync?.dispose();
  app.dispose();
  disposeViews();
}
// Pages in the back-forward cache will resume with the same editor.
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  stopEditor();
  app.db?.close();
});

window.addEventListener(
  "beforeunload",
  (e) => {
    if (app.failure || app.pending) {
      e.preventDefault();
      e.returnValue = true;
    }
  },
  { signal },
);
document.addEventListener("compositionstart", app.startComposition, {
  capture: true,
  signal,
});
document.addEventListener("compositionend", () => (app.ime = false), {
  capture: true,
  signal,
});
document.addEventListener(
  "visibilitychange",
  () => {
    app.setVisibility(document.hidden);
  },
  { signal },
);
document.addEventListener(
  "pointerdown",
  (e) => {
    if (!(e.target instanceof Node)) return;
    if (!app.pop.contains(e.target)) app.pop.hidden = true;
    if (
      innerWidth <= 780 &&
      e.target instanceof Element &&
      e.target.closest("main")
    )
      app.side.classList.add("off");
  },
  { signal },
);
document.addEventListener(
  "keydown",
  (e) => {
    if (e.isComposing || e.keyCode === 229 || $("dialog") || !app.model) return;
    if (e.key === "Escape") {
      app.pop.hidden = true;
      if (app.searching) {
        app.searching = false;
        app.q = "";
        render();
      }
    }
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (["f", "k"].includes(k)) {
        e.preventDefault();
        app.searching = true;
        header();
        const searchInput = $("#search");
        if (searchInput instanceof HTMLInputElement) searchInput.select();
      }
      if (
        (k === "z" || k === "y") &&
        !(e.target instanceof Element && e.target.matches("input"))
      ) {
        e.preventDefault();
        app.restore(k === "y" || e.shiftKey);
      }
    }
  },
  { signal },
);

async function boot() {
  app.db = await openStore();
  if (signal.aborted) return app.db.close();
  let rows = await app.db.load(),
    state;
  if (!rows) {
    state = legacy();
    rows = validate(migrate(state.root));
    await app.db.commit(
      rows.map((x) => [x.id, undefined, x]),
      "迁移",
    );
  } else {
    try {
      state = JSON.parse(localStorage.getItem(PREF_KEY));
    } catch {
      /* Ignore malformed view preferences. */
    }
  }
  if (signal.aborted) return;
  app.openDocument(new Outline(rows));
  app.current = state?.current || "home";
  app.show = state?.show ?? true;
  app.md = state?.md ?? true;
  app.recent = state?.recent || [];
  app.expanded = new Set(state?.expanded || []);
  app.side.classList.toggle("off", innerWidth <= 780);
  app.sync = await syncController({
    db: app.db,
    rows: () => app.model.rows,
    apply: app.applySync,
    notify: app.message,
    onStatus: app.indicators.setSync,
    confirmAction: (message: string) => window.confirm(message),
    exportJSON: app.exportJSON,
    ready: () => !app.pending && !app.failure && !app.ime,
  });
  if (signal.aborted) return app.sync.dispose();
  render();
  const keys = await app.db.backupKeys();
  if (!keys.length) await app.checkpoint();
  else if (!keys.includes(app.db.revision())) app.scheduleBackup();
}

boot().catch(async (err) => {
  if (signal.aborted) return;
  stopEditor();
  app.page.replaceChildren();
  el(app.page, "h2", "", "大纲加载失败，已停止写入");
  el(app.page, "p", "", err.message);
  if (app.db) {
    const keys = await app.db.backupKeys().catch((): number[] => []);
    for (const key of keys.reverse()) {
      el(app.page, "button", "option", "下载备份 v" + key, async () =>
        app.exportJSON((await app.db.read("backup", key)).rows),
      );
      el(app.page, "button", "option", "从备份恢复 v" + key, async () => {
        if (!confirm("将归档损坏数据，清空旧历史，恢复所选备份。继续吗？"))
          return;
        try {
          await app.db.recover(key);
          location.reload();
        } catch (err) {
          app.message("恢复失败：" + err.message);
        }
      });
    }
  }
});
