import type {
  NodeChange,
  OutlineNode,
  SyncLink,
} from "@indent/shared/domain/outline.d.ts";
import type { openStore } from "../infrastructure/indexedDb.js";
export type Database = Pick<Awaited<ReturnType<typeof openStore>>, "commit">;
type Base = Map<string, OutlineNode | null>;
export type Previous = { link: SyncLink; base: Base };
export type Reset = {
  link: SyncLink | null;
  base: [string, OutlineNode | null][];
};
interface Write {
  db: Database;
  changes: NodeChange[];
  previous?: Previous;
  rollback: Promise<unknown> | null;
}
// Keep the displayed revision editable until IndexedDB confirms a pull.
// All writes use the same stores, so the inverse is queued before local input.
export function createSyncWriter() {
  let incoming: Write;
  function interrupt() {
    if (!incoming || incoming.rollback) return;
    const { db, changes, previous } = incoming;
    incoming.rollback = db.commit(
      changes.map(([id, before, after]) => [id, after, before]),
      "编辑期间撤回同步",
      { link: previous?.link ?? null, base: [...(previous?.base ?? [])] },
    );
  }

  async function commit(
    db: Database,
    changes: NodeChange[],
    reset: Reset,
    previous?: Previous,
  ) {
    if (incoming) throw Error("同步写入尚未完成");
    const write: Write = { db, changes, previous, rollback: null };
    if (changes.length) incoming = write;
    try {
      await db.commit(changes, "设备同步", reset);
    } catch (err) {
      await write.rollback?.catch(() => {});
      throw err;
    } finally {
      incoming = undefined;
    }
    if (write.rollback) {
      await write.rollback;
      throw Object.assign(Error("编辑中，稍后重新同步"), { retry: true });
    }
  }
  return { commit, interrupt };
}
