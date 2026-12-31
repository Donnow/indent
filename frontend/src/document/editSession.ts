import type { Outline, Transaction } from "@indent/shared/domain/model.ts";
import type {
  NodeChange,
  OutlineNode,
} from "@indent/shared/domain/outline.d.ts";
import { createHistory } from "./history.ts";
import {
  createSyncWriter,
  type Database,
  type Reset,
  type Previous,
} from "./applyRemote.ts";

interface FailureDetail {
  kind?: string;
  code?: string;
}

interface SessionEvents {
  bookmark(): { current: string; focus?: string; field?: string; pos?: number };
  status(state: { pending: number; failure: string }): void;
  committed(source: "local" | "remote"): void;
  failed(message: string, detail?: FailureDetail): void;
}

interface SessionOptions {
  debounceMs?: number;
}

interface QueuedBatch {
  group: string;
  label: string;
  changes: Map<string, [OutlineNode | undefined, OutlineNode | undefined]>;
  timer?: ReturnType<typeof setTimeout>;
  promise: Promise<boolean>;
  resolve: (ok: boolean) => void;
}

export function createEditSession(
  model: Outline,
  db: Database,
  events: SessionEvents,
  options: SessionOptions = {},
) {
  const debounceMs = options.debounceMs ?? 400;
  const history = createHistory();
  const remote = createSyncWriter();
  let pending = 0,
    failure = "",
    queued: QueuedBatch | null = null;

  function reportStatus() {
    events.status({ pending: pending + (queued ? 1 : 0), failure });
  }

  function fail(
    message: string,
    detail?: FailureDetail,
    toastPrefix = "未保存：",
  ) {
    if (queued) {
      const batch = queued;
      queued = null;
      if (batch.timer !== undefined) clearTimeout(batch.timer);
      batch.resolve(false);
    }
    const first = !failure;
    if (first) failure = message || "本地写入失败";
    reportStatus();
    if (first)
      events.failed(toastPrefix + failure + "。请立即导出备份", detail);
  }

  function reportFault(message: string, detail?: FailureDetail) {
    fail(message, detail, "本地未保存：");
  }

  // Invoke commit before yielding: IndexedDB orders transactions by creation.
  async function persist(changes: NodeChange[], label: string) {
    remote.interrupt();
    if (failure) return false;
    pending++;
    reportStatus();
    try {
      await db.commit(changes, label);
    } catch (err) {
      fail(err?.message || "本地写入失败", {
        kind: err?.kind,
        code: err?.code,
      });
      return false;
    } finally {
      pending--;
      reportStatus();
    }
    events.committed("local");
    return true;
  }

  function flush(): Promise<boolean> {
    if (!queued) return Promise.resolve(true);
    const batch = queued;
    queued = null;
    if (batch.timer !== undefined) clearTimeout(batch.timer);
    const changes: NodeChange[] = [];
    for (const [id, [before, after]] of batch.changes) {
      if (before !== after) changes.push([id, before, after]);
    }
    reportStatus();
    if (!changes.length) {
      batch.resolve(true);
      return batch.promise;
    }
    const saved = persist(changes, batch.label);
    saved.then(batch.resolve);
    return batch.promise;
  }

  function enqueue(changes: NodeChange[], label: string, group: string) {
    remote.interrupt();
    if (queued && queued.group !== group) flush();
    if (!queued) {
      let resolve!: (ok: boolean) => void;
      const promise = new Promise<boolean>((r) => {
        resolve = r;
      });
      queued = {
        group,
        label,
        changes: new Map(),
        promise,
        resolve,
      };
    }
    queued.label = label;
    for (const [id, before, after] of changes) {
      const existing = queued.changes.get(id);
      queued.changes.set(id, [existing ? existing[0] : before, after]);
    }
    if (queued.timer !== undefined) clearTimeout(queued.timer);
    queued.timer = setTimeout(() => {
      void flush();
    }, debounceMs);
    reportStatus();
    return queued.promise;
  }

  function edit(label: string, mutate: (tx: Transaction) => void, group = "") {
    const changes = model.change(mutate);
    if (!changes.length) return;
    history.record({ ...events.bookmark(), changes, label, group });
    if (group && debounceMs > 0 && !failure)
      return { saved: enqueue(changes, label, group) };
    if (queued) void flush();
    return { saved: persist(changes, label) };
  }

  function deleteSubtrees(ids: string[]) {
    let parentId: string | undefined;
    const commit = edit(ids.length > 1 ? "批量删除" : "删除", (tx) => {
      parentId = tx.removeSubtrees(ids);
    });
    if (commit) return { parentId, saved: commit.saved };
  }

  function restore(forward = false) {
    if (queued) void flush();
    const result = history.restore(model, forward);
    if (!result) return;
    const { item, changes } = result;
    const saved = persist(changes, (forward ? "重做" : "撤销") + item.label);
    return { item, changes, saved };
  }

  async function applyRemote(
    changes: NodeChange[],
    reset: Reset,
    previous?: Previous,
  ) {
    if (queued) await flush();
    if (failure) throw Error(failure);
    pending++;
    reportStatus();
    try {
      await remote.commit(db, changes, reset, previous);
      if (changes.length) {
        model.apply(changes, 2);
        history.clear();
      }
    } catch (err) {
      if (!err.retry) {
        if (!failure) {
          failure = err.message || "同步写入失败";
          events.failed("同步写入失败，请导出本地备份", {
            kind: err?.kind,
            code: err?.code,
          });
        }
      }
      throw err;
    } finally {
      pending--;
      reportStatus();
    }
    events.committed("remote");
  }

  async function upgrade(changes: NodeChange[]) {
    if (pending || queued || failure) throw Error("请等待本地保存完成");
    if (!(await persist(changes, "旧表升级 v1"))) throw Error(failure);
    model.apply(changes, 2);
    history.clear();
  }
  function endGroup() {
    history.endGroup();
    if (queued) void flush();
  }

  return {
    model,
    edit,
    deleteSubtrees,
    upgrade,
    restore,
    applyRemote,
    flush,
    endGroup,
    interrupt: remote.interrupt,
    reportFault,
  };
}
export type EditSession = ReturnType<typeof createEditSession>;
