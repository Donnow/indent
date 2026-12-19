import type { Outline, Transaction } from "@indent/shared/domain/model.ts";
import type { NodeChange } from "@indent/shared/domain/outline.d.ts";
import { createHistory } from "./history.ts";
import {
  createSyncWriter,
  type Database,
  type Reset,
  type Previous,
} from "./applyRemote.ts";

interface SessionEvents {
  bookmark(): { current: string; focus?: string; field?: string; pos?: number };
  status(state: { pending: number; failure: string }): void;
  committed(source: "local" | "remote"): void;
  failed(message: string): void;
}

export function createEditSession(
  model: Outline,
  db: Database,
  events: SessionEvents,
) {
  const history = createHistory();
  const remote = createSyncWriter();
  let pending = 0,
    failure = "";

  // Invoke commit before yielding: IndexedDB orders transactions by creation.
  async function persist(changes: NodeChange[], label: string) {
    remote.interrupt();
    if (failure) return false;
    events.status({ pending: ++pending, failure });
    try {
      await db.commit(changes, label);
    } catch (err) {
      if (!failure) {
        failure = err.message || "本地写入失败";
        events.failed("未保存：" + failure + "。请立即导出备份");
      }
      return false;
    } finally {
      events.status({ pending: --pending, failure });
    }
    events.committed("local");
    return true;
  }

  function edit(label: string, mutate: (tx: Transaction) => void, group = "") {
    const changes = model.change(mutate);
    if (!changes.length) return;
    history.record({ ...events.bookmark(), changes, label, group });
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
    if (failure) throw Error(failure);
    events.status({ pending: ++pending, failure });
    try {
      await remote.commit(db, changes, reset, previous);
      if (changes.length) {
        model.apply(changes, 2);
        history.clear();
      }
    } catch (err) {
      if (!err.retry) {
        failure = err.message || "同步写入失败";
        events.failed("同步写入失败，请导出本地备份");
      }
      throw err;
    } finally {
      events.status({ pending: --pending, failure });
    }
    events.committed("remote");
  }
  return {
    model,
    edit,
    deleteSubtrees,
    restore,
    applyRemote,
    endGroup: history.endGroup,
    interrupt: remote.interrupt,
  };
}
export type EditSession = ReturnType<typeof createEditSession>;
