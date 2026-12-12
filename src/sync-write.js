// Keep the displayed revision editable until IndexedDB confirms a pull.
// All writes use the same stores, so the inverse is queued before local input.
export function createSyncWriter() {
  let incoming;
  function interrupt() {
    if (!incoming || incoming.rollback) return;
    const { db, changes, previous } = incoming;
    incoming.rollback = db.commit(
      changes.map(([id, before, after]) => [id, after, before]),
      "编辑期间撤回同步",
      { link: previous?.link ?? null, base: [...(previous?.base ?? [])] },
    );
  }

  async function commit(db, changes, reset, previous) {
    if (incoming) throw Error("同步写入尚未完成");
    const write = { db, changes, previous, rollback: null };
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
