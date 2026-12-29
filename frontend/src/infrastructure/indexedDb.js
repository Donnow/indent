import { validate } from "@indent/shared/domain/model.ts";
const result = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const finished = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || Error("事务已中止"));
  });
export async function openStore(name = "wf-outline-1212") {
  const req = indexedDB.open(name, 3);
  req.onupgradeneeded = () => {
    for (const name of ["nodes", "meta", "history", "backup", "outbox"])
      if (!req.result.objectStoreNames.contains(name))
        req.result.createObjectStore(name);
  };
  const db = await result(req);
  db.onversionchange = () => db.close();
  let revision = 0,
    blocked = false;
  const read = (name, key) =>
    result(db.transaction(name).objectStore(name).get(key));
  async function load() {
    const tx = db.transaction(["meta", "nodes"]);
    const [rev, rows] = await Promise.all([
      result(tx.objectStore("meta").get("rev")),
      result(tx.objectStore("nodes").getAll()),
    ]);
    revision = rev || 0;
    if (!revision && rows.length) throw Error("数据库缺少版本信息");
    return revision ? validate(rows) : null;
  }
  // Each edit and its inverse share a transaction. Compare revisions inside
  // the write lock so a stale tab can never overwrite a newer document.
  async function commit(changes, label, reset) {
    const tx = db.transaction(
      ["nodes", "meta", "history", "outbox"],
      "readwrite",
      {
        durability: "strict",
      },
    );
    const meta = tx.objectStore("meta"),
      nodes = tx.objectStore("nodes"),
      history = tx.objectStore("history");
    const rev = revision++,
      link = meta.get("link"),
      req = meta.get("rev");
    let conflict = false;
    req.onsuccess = () => {
      if (blocked || (req.result || 0) !== rev) {
        blocked = conflict = true;
        tx.abort();
        return;
      }
      for (const [id, , x] of changes)
        if (x) nodes.put(x, id);
        else nodes.delete(id);
      meta.put(rev + 1, "rev");
      const queue = tx.objectStore("outbox");
      if (reset) {
        queue.clear();
        meta.put(reset.link, "link");
        if (reset.base.length) queue.put(reset.base, rev + 1);
      } else if (link.result && changes.length) {
        queue.put(
          changes.map(([id, before]) => [id, before ?? null]),
          rev + 1,
        );
      }
      if (rev) {
        history.put(
          {
            label,
            time: Date.now(),
            before: changes.map(([id, x]) => [id, x]),
          },
          rev + 1,
        );
        history.delete(rev - 99);
      }
    };
    return finished(tx).catch((err) => {
      blocked = true;
      throw conflict ? Error("版本冲突，请导出当前内容后刷新") : err;
    });
  }
  async function backup() {
    const tx = db.transaction(["nodes", "meta", "backup"], "readwrite");
    const store = tx.objectStore("backup"),
      req = tx.objectStore("nodes").getAll(),
      rev = tx.objectStore("meta").get("rev");
    rev.onsuccess = () => {
      const key = rev.result;
      if (!key) return;
      store.put({ time: Date.now(), rows: req.result }, key);
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        for (const k of keys.result
          .filter((k) => typeof k === "number")
          .slice(0, -3))
          store.delete(k);
      };
    };
    await finished(tx);
  }
  async function migrationBackup(expected) {
    const key = "表格迁移前-" + expected;
    const tx = db.transaction(["backup", "nodes", "meta"], "readwrite", {
      durability: "strict",
    });
    const rows = tx.objectStore("nodes").getAll();
    const rev = tx.objectStore("meta").get("rev");
    rev.onsuccess = () => {
      if (rev.result !== expected || blocked) {
        tx.abort();
        return;
      }
      tx.objectStore("backup").put(
        { time: Date.now(), version: 2, rows: rows.result },
        key,
      );
    };
    await finished(tx);
    const copy = await read("backup", key);
    if (
      copy?.version !== 2 ||
      JSON.stringify(copy.rows) !== JSON.stringify(rows.result)
    )
      throw Error("备份回读失败");
    return validate(copy.rows);
  }
  async function versions() {
    const tx = db.transaction(["history", "backup", "meta"]);
    const [keys, history, rev] = await Promise.all([
      result(tx.objectStore("backup").getAllKeys()),
      result(tx.objectStore("history").getAll()),
      result(tx.objectStore("meta").get("rev")),
    ]);
    if (rev !== revision) throw Error("版本变化，请刷新");
    return { keys, history, rev };
  }
  // Only available from the failed-load screen. Keep the damaged payload
  // separately, and invalidate the inverse log from the old timeline.
  async function recover(key) {
    const snapshot = await read("backup", key);
    const rows = validate(snapshot.rows);
    const tx = db.transaction(
      ["nodes", "meta", "history", "outbox"],
      "readwrite",
      {
        durability: "strict",
      },
    );
    const nodes = tx.objectStore("nodes"),
      meta = tx.objectStore("meta");
    const raw = nodes.getAll(),
      rev = meta.get("rev");
    rev.onsuccess = () => {
      if (rev.result !== revision) {
        tx.abort();
        return;
      }
      meta.put(raw.result, "damaged-" + revision);
      meta.delete("link");
      tx.objectStore("outbox").clear();
      nodes.clear();
      for (const x of rows) nodes.put(x, x.id);
      tx.objectStore("history").clear();
      meta.put(revision + 1, "rev");
    };
    await finished(tx);
  }
  async function queue() {
    const tx = db.transaction(["meta", "outbox"]);
    const [rev, link, batches] = await Promise.all([
      result(tx.objectStore("meta").get("rev")),
      result(tx.objectStore("meta").get("link")),
      result(tx.objectStore("outbox").getAll()),
    ]);
    if (blocked || revision !== rev) throw Error("本地数据已变化，请刷新");
    const base = new Map();
    for (const batch of batches)
      for (const [id, x] of batch) if (!base.has(id)) base.set(id, x);
    return { rev, link, base };
  }
  async function mark(expected, link, until) {
    const tx = db.transaction(["meta", "outbox"], "readwrite", {
      durability: "strict",
    });
    const meta = tx.objectStore("meta"),
      old = meta.get("link"),
      rev = meta.get("rev");
    rev.onsuccess = () => {
      if (
        blocked ||
        revision !== rev.result ||
        JSON.stringify(old.result) !== JSON.stringify(expected)
      ) {
        tx.abort();
        return;
      }
      meta.put(link, "link");
      if (until) tx.objectStore("outbox").delete(IDBKeyRange.upperBound(until));
    };
    await finished(tx);
  }
  return {
    close: () => db.close(),
    queue,
    mark,
    revision: () => revision,
    load,
    commit,
    backup,
    versions,
    migrationBackup,
    read,
    recover,
    backupKeys: () =>
      result(db.transaction("backup").objectStore("backup").getAllKeys()),
  };
}
