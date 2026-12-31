import { accountId, cloud, dbName } from "./infrastructure/account.ts";
import { enter, guardAccount, accountPanel } from "./shell/account.ts";
import "katex/dist/katex.min.css";
import { syncController } from "./features/sync/controller.js";
import { Outline, migrate, validate } from "@indent/shared/domain/model.ts";
import { openStore } from "./infrastructure/indexedDb.js";
import { createTabCoordinator } from "./infrastructure/tabSync.ts";
import { legacy } from "./features/backup/legacy.js";
import { createViews } from "./shell/views.tsx";
import { el } from "./ui/dom.js";
import { readPreferences } from "./shell/preferences.ts";
import { createAppState } from "./shell/state.ts";
import { createOperations } from "./features/outline/operations.ts";
import { createBlocks } from "./features/editor/blocks.ts";
import { createEditor } from "./features/editor/editor.ts";
import { createDialogs } from "./shell/dialogs.js";

const $ = (s: string) => document.querySelector<HTMLElement>(s);
const { app, backups } = createAppState(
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
  setDirectory,
  dispose: disposeViews,
} = createViews(app, ops, ed, dialogs);

const lifetime = new AbortController();
const { signal } = lifetime;
ops.bindSelectionEvents(signal);
const compact = matchMedia("(max-width: 780px)");
compact.addEventListener("change", () => setDirectory(!compact.matches), {
  signal,
});
$(".shade").addEventListener("click", () => setDirectory(false), { signal });

let tabSync: ReturnType<typeof createTabCoordinator> | null = null;
function stopEditor() {
  lifetime.abort();
  tabSync?.dispose();
  tabSync = null;
  app.sync?.dispose();
  app.dispose();
  disposeViews();
}
// Pages in the back-forward cache will resume with the same editor.
window.addEventListener("pagehide", (event) => {
  void app.session?.flush();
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
document.addEventListener("compositionend", app.endComposition, {
  capture: true,
  signal,
});
document.addEventListener(
  "visibilitychange",
  () => {
    if (document.hidden) void app.session?.flush();
    else void app.session?.catchUp();
    backups.setVisibility(document.hidden);
  },
  { signal },
);
for (const ev of ["focus", "pageshow"]) {
  window.addEventListener(
    ev,
    () => {
      if (!document.hidden) void app.session?.catchUp();
    },
    { signal },
  );
}
document.addEventListener(
  "pointerdown",
  (e) => {
    if (!(e.target instanceof Node)) return;
    if (!app.pop.contains(e.target)) app.pop.hidden = true;
  },
  { signal },
);
document.addEventListener(
  "keydown",
  (e) => {
    if (e.isComposing || e.keyCode === 229 || $("dialog") || !app.model) return;
    if (e.key === "Escape") {
      if (!app.pop.hidden) {
        app.pop.hidden = true;
        return;
      }
      if (compact.matches && !app.side.inert) {
        setDirectory(false);
        return;
      }
      if (app.search.active) {
        app.search.close();
        render();
      }
    }
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (e.code === "Backslash") {
        app.pop.hidden = true;
        e.preventDefault();
        setDirectory(app.side.inert);
      }
      if (["f", "k"].includes(k)) {
        if (compact.matches) setDirectory(false);
        e.preventDefault();
        app.search.open();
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
  if (cloud && !(await enter())) return;
  const activeDbName = dbName();
  tabSync = createTabCoordinator(activeDbName, (incoming) => {
    if (signal.aborted) return;
    void app.session?.catchUp().then(() => {
      if (incoming.syncChanged) void app.sync?.refreshLink?.();
      else app.sync?.dirty();
    });
  });
  app.db = await openStore(activeDbName, {
    owner: cloud ? accountId() : "local",
    onFault: (fault) => app.handleStorageFault(fault),
    onCommitted: (ev) => tabSync?.notifyCommit(ev),
  });
  if (signal.aborted) return app.db.close();
  let rows = await app.db.load(),
    state;
  if (!rows) {
    state = cloud
      ? {
          root: {
            id: "home",
            t: "首页",
            c: [{ id: crypto.randomUUID(), t: "", c: [] }],
          },
        }
      : legacy();
    rows = validate(migrate(state.root));
    await app.db.commit(
      rows.map((x) => [x.id, undefined, x]),
      "迁移",
    );
  } else {
    state = readPreferences();
  }
  if (signal.aborted) return;
  app.openDocument(new Outline(rows));
  app.current = state?.current || "home";
  app.show = state?.show ?? true;
  app.md = state?.md ?? true;
  app.recent = state?.recent || [];
  app.expanded = new Set(state?.expanded || []);
  app.savePreferences();
  setDirectory(!compact.matches);
  app.sync = await syncController({
    db: app.db,
    dbName: activeDbName,
    rows: () => app.model.rows,
    apply: app.applySync,
    catchUp: () => app.session.catchUp(),
    notify: app.message,
    onStatus: app.indicators.setSync,
    confirmAction: (message: string) => window.confirm(message),
    exportJSON: app.exportJSON,
    ready: () =>
      !app.upgrading &&
      !app.pending &&
      !app.failure &&
      !app.ime &&
      !app.session?.hasConflict(),
  });
  if (signal.aborted) return app.sync.dispose();
  if (cloud) {
    app.account = () => accountPanel(app);
    guardAccount(app, signal);
  }
  render();
  const keys = await app.db.backupKeys();
  if (!keys.length) await backups.checkpoint();
  else if (!keys.includes(app.db.revision())) backups.scheduleBackup();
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
