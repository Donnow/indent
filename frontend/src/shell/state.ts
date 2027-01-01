import { planTables } from "@indent/shared/domain/node-table.ts";
import { toStoredNode } from "@indent/shared/domain/ops.ts";
import { createSearch } from "./search.ts";
import { savePreferences } from "./preferences.ts";
import { createBackupScheduler } from "../features/backup/scheduler.ts";
import type {
  OutlineNode,
  NodeChange,
  Op,
  StoredNode,
} from "@indent/shared/domain/outline.d.ts";
import type { Outline } from "@indent/shared/domain/model.ts";
import type { openStore } from "../infrastructure/indexedDb.js";
import type { syncController } from "../features/sync/controller.js";
import { createIndicators } from "./signals.ts";
import {
  createEditSession,
  type EditSession,
  type ExternalUpdate,
} from "../document/editSession.ts";
import type { Reset, Previous } from "../document/applyRemote.ts";
import {
  upgradeLegacyRankNodes,
  validate,
} from "@indent/shared/domain/model.ts";
import { WindowList } from "../ui/window.ts";
import { download, el, resize } from "../ui/dom.js";
import { showConflictDialog } from "../ui/conflictDialog.ts";
import { esc, inline } from "../rendering/markdown.js";
import { formula } from "../rendering/formula.js";
import { highlight } from "../rendering/highlight.js";
import { setPageTitle } from "../ui/title.ts";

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

function mapSelectionOffset(
  offset: number,
  ops: Op[],
  nodeId: string,
  field: string,
): number {
  let pos = offset;
  for (const op of ops) {
    if (op.type !== "text" || op.id !== nodeId || op.field !== field) continue;
    const end = op.pos + op.del;
    if (end <= pos) {
      pos += op.ins.length - op.del;
    } else if (op.pos < pos) {
      pos = op.pos + op.ins.length;
    }
  }
  return Math.max(0, pos);
}

export function createAppState(dom: Elements, navigation: Navigation) {
  let session: EditSession;

  const indicators = createIndicators();

  function paintPreview(
    textarea: HTMLTextAreaElement,
    node: OutlineNode,
    field: string,
  ) {
    const preview = textarea.parentElement?.querySelector(".preview");
    if (!(preview instanceof HTMLElement)) return;
    const note = field === "note";
    const title = node.id === app.current && field === "t";
    const code = !note && node.lang != null;
    const kind = note ? null : node.kind;
    preview.classList.toggle("placeholder", !textarea.value && (title || note));
    if (kind === "math") {
      preview.innerHTML = textarea.value
        ? formula(textarea.value, true)
        : "点击输入 LaTeX 公式";
      return;
    }
    if (kind === "image" && !textarea.value) {
      preview.textContent = "添加图片说明";
      return;
    }
    preview.innerHTML = code
      ? (highlight(textarea.value, node.lang) ?? esc(textarea.value))
      : !app.md
        ? esc(textarea.value)
        : inline(textarea.value);
    if (!textarea.value && title) preview.textContent = "未命名";
    else if (!textarea.value && note) preview.textContent = "添加备注";
    if (textarea.value.endsWith("\n")) preview.append("\u200b");
  }

  function applyFieldDomUpdate(
    textarea: HTMLTextAreaElement,
    node: OutlineNode,
    field: "t" | "note",
    remoteOps: Op[],
  ) {
    const nextValue = node[field] || "";
    if (textarea.value === nextValue) return;
    const isFocused = document.activeElement === textarea;
    const start = isFocused ? textarea.selectionStart : null;
    const end = isFocused ? textarea.selectionEnd : null;
    const dir = isFocused ? textarea.selectionDirection : undefined;

    textarea.value = nextValue;
    paintPreview(textarea, node, field);
    resize(textarea);

    if (isFocused && start !== null && end !== null) {
      const nextStart = Math.min(
        nextValue.length,
        mapSelectionOffset(start, remoteOps, node.id, field),
      );
      const nextEnd = Math.min(
        nextValue.length,
        mapSelectionOffset(end, remoteOps, node.id, field),
      );
      textarea.setSelectionRange(nextStart, nextEnd, dir);
    }
  }

  function applyIncrementalDom(update: ExternalUpdate) {
    if (!update.structural) {
      for (const id of update.touchedIds) {
        const node = app.get(id);
        if (!node) continue;
        app.indicators.rename(id, node.t);
        if (id === app.current) setPageTitle(node.t);

        const escaped = CSS.escape(id);
        const fields = app.page.querySelectorAll<HTMLTextAreaElement>(
          `textarea[data-node="${escaped}"]`,
        );
        for (const textarea of fields) {
          const field = textarea.dataset.field;
          if (field === "t" || field === "note") {
            applyFieldDomUpdate(textarea, node, field, update.remoteOps);
          } else if (field === "value:0") {
            applyFieldDomUpdate(textarea, node, "t", update.remoteOps);
          }
        }

        // Keep projected table cells in sync for property child nodes.
        if (node.property && node.p) {
          const record = app.get(node.p);
          const group = record?.p ? app.get(record.p) : undefined;
          const colIndex =
            group?.view?.columns.findIndex((c) => c.id === node.property.id) ??
            -1;
          if (record && colIndex > 0) {
            const cell = app.page.querySelector<HTMLTextAreaElement>(
              `textarea[data-node="${CSS.escape(record.id)}"][data-field="value:${colIndex}"]`,
            );
            if (cell) {
              applyFieldDomUpdate(cell, node, "t", update.remoteOps);
            }
          }
        }
      }
      return;
    }

    // Structural external update: preserve focus, selection, and scroll position.
    const scroller = app.page.parentElement;
    const scrollTop = scroller ? scroller.scrollTop : 0;
    const e = document.activeElement;
    const active = e instanceof HTMLElement ? e : null;
    const textEl =
      e instanceof HTMLTextAreaElement || e instanceof HTMLInputElement
        ? e
        : null;
    const focus = active?.dataset.node;
    const field = active?.dataset.field;
    const start = textEl?.selectionStart ?? null;
    const end = textEl?.selectionEnd ?? null;
    const dir = textEl?.selectionDirection ?? undefined;

    app.render();

    if (scroller) scroller.scrollTop = scrollTop;
    if (focus) {
      const targetNode = app.get(focus);
      if (targetNode) {
        const mappedField =
          field === "t" || field === "note"
            ? field
            : field === "value:0"
              ? "t"
              : null;
        const nextStart =
          start != null && mappedField
            ? mapSelectionOffset(start, update.remoteOps, focus, mappedField)
            : start;
        const nextEnd =
          end != null && mappedField
            ? mapSelectionOffset(end, update.remoteOps, focus, mappedField)
            : end;
        const next = app.focusNode(targetNode, field, nextStart ?? Infinity);
        if (next && nextStart != null && nextEnd != null) {
          next.setSelectionRange(
            Math.min(nextStart, next.value.length),
            Math.min(nextEnd, next.value.length),
            dir,
          );
        }
      }
    }
  }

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
        isComposing: () => app.ime,
        externalApplied: (update) => applyIncrementalDom(update),
        syncLinkChanged: (link) => app.sync?.refreshLink?.(link),
        conflictChanged: (conflict) => {
          app.indicators.setLocalConflict(conflict);
          if (conflict) {
            app.message("检测到另一窗口冲突，请点击顶部提示处理");
          }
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
    openLocalConflictDialog() {
      const conflict = session?.getConflict();
      if (!conflict) return;
      showConflictDialog({
        title: "处理多窗口冲突",
        sourceLabel: "另一窗口",
        conflicts: conflict.conflicts,
        structural: conflict.structural,
        exportLocal: () => app.exportJSON(conflict.localRows),
        exportRemote: () => app.exportJSON(conflict.remoteRows),
        resolve: async (choice) => {
          await session.resolveConflict(choice);
          app.message("冲突已解决并保存");
          return true;
        },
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
    drag: null as {
      index: number;
      x: number;
      y: number;
      active: boolean;
    } | null,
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
    endComposition() {
      app.ime = false;
      session?.endComposition();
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
    exportJSON(rows?: (OutlineNode | StoredNode)[]) {
      let version = 3;
      let payload: unknown[];
      if (rows) {
        try {
          payload = upgradeLegacyRankNodes(rows, {
            allowMixed: true,
            hasOplog: true,
          }).rows.map(toStoredNode);
        } catch {
          version = 2;
          payload = rows;
        }
      } else {
        payload = app.model.storedRows();
      }
      download(
        JSON.stringify({ version, rows: payload }),
        "大纲-" + Date.now() + ".json",
      );
    },
    upgrading: false,
    async upgradeTables() {
      if (app.upgrading) throw Error("正在升级");
      if (app.sync?.isBusy()) throw Error("正在同步，请稍后再试");
      app.upgrading = true;
      try {
        await session.catchUp();
        await session.flush();
        if (app.pending || app.failure || app.ime || session.hasConflict())
          throw Error("请先保存");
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
      const validated = validate(rows);
      await session?.catchUp();
      await session?.flush();
      if (app.failure || app.pending || session?.hasConflict())
        return app.message("请先确认已保存");
      if (!confirm("将替换整个本地大纲。替换前会自动备份，可撤销。继续吗？"))
        return;
      await app.db.backup();
      const map = new Map(validated.map((x) => [x.id, x]));
      app.change("恢复大纲", ({ put }) => {
        for (const id of app.model.rows.keys()) if (!map.has(id)) put(id);
        for (const x of validated) put(x.id, x);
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
