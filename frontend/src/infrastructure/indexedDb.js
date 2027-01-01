import {
  upgradeLegacyRankNodes,
  validate,
} from "@indent/shared/domain/model.ts";
import {
  compileChangesToOps,
  toStoredNode,
} from "@indent/shared/domain/ops.ts";

export const DB_VERSION = 4;
const MAX_DIAGNOSTICS = 50;
const OPLOG_RETENTION = 500;
const STORES = ["nodes", "meta", "history", "backup", "outbox", "oplog"];

/**
 * @typedef {import("@indent/shared/domain/outline.d.ts").Op} Op
 * @typedef {import("@indent/shared/domain/outline.d.ts").StoredNode} StoredNode
 * @typedef {"intentional_close" | "versionchange" | "unexpected_close" | "tx_abort" | "revision_mismatch" | "unknown"} DiagnosticKind
 * @typedef {{
 *   time: number;
 *   kind: DiagnosticKind;
 *   stage: string;
 *   dbVersion: number;
 *   revision: number;
 *   detail?: string;
 * }} StorageDiagnostic
 * @typedef {{
 *   kind: DiagnosticKind;
 *   code: string;
 *   recoverable: boolean;
 *   message: string;
 * }} StorageFault
 * @typedef {{
 *   rev: number;
 *   epoch: number;
 *   instanceId: string | null;
 *   syncChanged?: boolean;
 * }} CommitEvent
 * @typedef {{
 *   owner?: string;
 *   onDiagnostic?: (entry: StorageDiagnostic) => void;
 *   onFault?: (fault: StorageFault) => void;
 *   onCommitted?: (event: CommitEvent) => void;
 * }} OpenStoreOptions
 * @typedef {{
 *   ops?: Op[];
 *   txId?: string;
 *   source?: "local" | "remote" | "recovery";
 *   allowStale?: boolean;
 * }} CommitOptions
 */

const result = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const finished = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(undefined);
    tx.onabort = () => reject(tx.error || Error("事务已中止"));
  });

/**
 * @param {string} message
 * @param {{ kind: DiagnosticKind; code: string; recoverable?: boolean; expected?: number; actual?: number; epoch?: number }} info
 */
function storageError(message, info) {
  return Object.assign(Error(message), {
    kind: info.kind,
    code: info.code,
    recoverable: Boolean(info.recoverable),
    ...(info.expected !== undefined ? { expected: info.expected } : {}),
    ...(info.actual !== undefined ? { actual: info.actual } : {}),
    ...(info.epoch !== undefined ? { epoch: info.epoch } : {}),
  });
}

function isClosingError(err) {
  if (!err) return false;
  return (
    err.name === "InvalidStateError" ||
    /database connection is closing/i.test(String(err.message || ""))
  );
}

/**
 * @param {unknown} err
 * @returns {DiagnosticKind}
 */
function classifyError(err) {
  if (!err || typeof err !== "object") return "unknown";
  const name = "name" in err ? String(err.name || "") : "";
  if (name === "VersionError") return "versionchange";
  if (
    name === "AbortError" ||
    name === "QuotaExceededError" ||
    name === "InvalidStateError" ||
    name === "TransactionInactiveError" ||
    name === "ReadOnlyError" ||
    name === "ConstraintError"
  )
    return "tx_abort";
  return "unknown";
}

function openRaw(name, version, allowCreate) {
  return new Promise((resolve, reject) => {
    let abortedMissing = false;
    const req = indexedDB.open(name, version);
    req.onupgradeneeded = (event) => {
      if (!allowCreate && event.oldVersion === 0) {
        abortedMissing = true;
        req.transaction?.abort();
        return;
      }
      for (const storeName of STORES)
        if (!req.result.objectStoreNames.contains(storeName))
          req.result.createObjectStore(storeName);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      if (abortedMissing) {
        reject(
          storageError("本地数据库已丢失，已停止写入，请立即导出当前内容", {
            kind: "unexpected_close",
            code: "database_missing",
            recoverable: false,
          }),
        );
        return;
      }
      reject(req.error || Error("无法打开本地数据库"));
    };
  });
}

/**
 * @param {string} [name]
 * @param {OpenStoreOptions} [options]
 */
export async function openStore(name = "wf-outline-1212", options = {}) {
  const expectedOwner = options.owner || "local";
  /** @type {StorageDiagnostic[]} */
  const diagnostics = [];
  /** @type {IDBDatabase | null} */
  let db = null;
  let currentVersion = DB_VERSION;
  let revision = 0;
  let committedRevision = 0;
  let epoch = 0;
  /** @type {string | null} */
  let instanceId = null;
  let blocked = false;
  let blockReason = "";
  /** @type {DiagnosticKind} */
  let blockKind = "unknown";
  let blockCode = "blocked";
  let intentionalClosing = false;
  /** @type {null | "intentional_close" | "versionchange" | "versionchange_deleted" | "unexpected_close"} */
  let closedReason = null;
  /** @type {Promise<{ alreadyCommitted: boolean; actualRev: number; actualEpoch: number }> | null} */
  let reconnecting = null;
  let recoveryTail = Promise.resolve();

  /**
   * @param {DiagnosticKind} kind
   * @param {string} stage
   * @param {string} [detail]
   */
  function recordDiagnostic(kind, stage, detail) {
    /** @type {StorageDiagnostic} */
    const entry = {
      time: Date.now(),
      kind,
      stage,
      dbVersion: currentVersion,
      revision: committedRevision,
      ...(detail ? { detail } : {}),
    };
    diagnostics.push(entry);
    if (diagnostics.length > MAX_DIAGNOSTICS) diagnostics.shift();
    options.onDiagnostic?.(entry);
  }

  /**
   * @param {string} message
   * @param {DiagnosticKind} kind
   * @param {string} code
   */
  function setBlocked(message, kind, code) {
    blocked = true;
    if (!blockReason) {
      blockReason = message;
      blockKind = kind;
      blockCode = code;
    }
    return storageError(blockReason, {
      kind: blockKind,
      code: blockCode,
      recoverable: false,
    });
  }

  function closeSilently(target) {
    if (!target) return;
    target.onversionchange = null;
    target.onclose = null;
    try {
      target.close();
    } catch {}
  }

  /** @param {IDBDatabase} nextDb */
  function attach(nextDb) {
    db = nextDb;
    currentVersion = nextDb.version;
    closedReason = null;
    let closingByVersionChange = false;
    nextDb.onversionchange = (event) => {
      const deleted = event.newVersion === null;
      const detail = deleted
        ? "deleted"
        : `${event.oldVersion}->${event.newVersion}`;
      recordDiagnostic("versionchange", "connection", detail);
      closedReason = deleted ? "versionchange_deleted" : "versionchange";
      closingByVersionChange = true;
      const code = deleted ? "database_deleted" : "version_upgraded";
      const message = deleted
        ? "本地数据库已被清除，已停止写入，请立即导出当前内容"
        : "检测到数据库版本升级，已停止当前窗口写入，请导出当前内容后刷新";
      setBlocked(message, "versionchange", code);
      if (db === nextDb) db = null;
      try {
        nextDb.close();
      } catch {}
      options.onFault?.({
        kind: "versionchange",
        code,
        recoverable: false,
        message,
      });
    };
    nextDb.onclose = () => {
      if (intentionalClosing || closingByVersionChange || db !== nextDb) return;
      db = null;
      closedReason = "unexpected_close";
      recordDiagnostic("unexpected_close", "connection", "browser_close");
      options.onFault?.({
        kind: "unexpected_close",
        code: "unexpected_close",
        recoverable: true,
        message: "本地数据库连接已意外关闭，下次保存将尝试安全重连",
      });
    };
  }

  attach(await openRaw(name, DB_VERSION, true));

  function blockedError() {
    if (intentionalClosing)
      return storageError("本地数据库已关闭", {
        kind: "intentional_close",
        code: "closed",
        recoverable: false,
      });
    if (blocked)
      return storageError(blockReason || "本地存储已暂停写入，请导出当前内容", {
        kind: blockKind,
        code: blockCode,
        recoverable: false,
      });
    if (closedReason === "versionchange_deleted")
      return setBlocked(
        "本地数据库已被清除，已停止写入，请立即导出当前内容",
        "versionchange",
        "database_deleted",
      );
    if (closedReason === "versionchange")
      return setBlocked(
        "检测到数据库版本升级，已停止当前窗口写入，请导出当前内容后刷新",
        "versionchange",
        "version_upgraded",
      );
    return null;
  }

  /**
   * @param {{ pendingTxId?: string; pendingRev?: number; allowAhead?: boolean }} [pending]
   */
  async function reconnect(pending) {
    const hardStop = blockedError();
    if (hardStop) throw hardStop;
    if (reconnecting) return reconnecting;
    const task = (async () => {
      const previous = db;
      db = null;
      closeSilently(previous);
      /** @type {IDBDatabase} */
      let candidate;
      try {
        candidate = await openRaw(name, DB_VERSION, committedRevision === 0);
      } catch (err) {
        if (err && typeof err === "object" && "code" in err) {
          if (err.code === "database_missing") {
            recordDiagnostic(
              "unexpected_close",
              "reconnect",
              "database_missing",
            );
            throw setBlocked(
              err.message,
              "unexpected_close",
              "database_missing",
            );
          }
        }
        if (err?.name === "VersionError") {
          recordDiagnostic("versionchange", "reconnect", "version_error");
          throw setBlocked(
            "检测到更高版本数据库，已停止当前窗口写入，请导出当前内容后刷新",
            "versionchange",
            "version_upgraded",
          );
        }
        const kind = classifyError(err);
        recordDiagnostic(kind, "reconnect", err?.name || "open_failed");
        throw setBlocked(
          "无法恢复本地数据库连接，请立即导出当前内容",
          kind,
          "reconnect_failed",
        );
      }

      if (candidate.version !== DB_VERSION) {
        closeSilently(candidate);
        recordDiagnostic(
          "versionchange",
          "reconnect",
          `${DB_VERSION}!=${candidate.version}`,
        );
        throw setBlocked(
          "数据库结构版本不兼容，已停止写入，请导出当前内容后刷新",
          "versionchange",
          "version_mismatch",
        );
      }

      let metaRev;
      let metaInstanceId;
      let metaOwner;
      let metaLastTx;
      let metaEpoch;
      try {
        const tx = candidate.transaction("meta");
        const meta = tx.objectStore("meta");
        [metaRev, metaInstanceId, metaOwner, metaLastTx, metaEpoch] =
          await Promise.all([
            result(meta.get("rev")),
            result(meta.get("instanceId")),
            result(meta.get("owner")),
            result(meta.get("lastTx")),
            result(meta.get("epoch")),
          ]);
      } catch (err) {
        closeSilently(candidate);
        const kind = classifyError(err);
        recordDiagnostic(kind, "reconnect_verify", err?.name || "read_failed");
        throw setBlocked(
          "重连校验失败，已停止写入，请立即导出当前内容",
          kind,
          "verify_failed",
        );
      }

      if (metaOwner && metaOwner !== expectedOwner) {
        closeSilently(candidate);
        recordDiagnostic("unknown", "reconnect_verify", "owner_mismatch");
        throw setBlocked(
          "当前账号与本地数据库不匹配，已停止写入，请立即导出当前内容",
          "unknown",
          "owner_mismatch",
        );
      }
      if (instanceId && metaInstanceId !== instanceId) {
        closeSilently(candidate);
        recordDiagnostic(
          "unexpected_close",
          "reconnect_verify",
          "instance_mismatch",
        );
        throw setBlocked(
          "本地数据库身份已变化，已停止写入，请立即导出当前内容",
          "unexpected_close",
          "instance_mismatch",
        );
      }
      const actualRev = metaRev || 0;
      const actualEpoch = metaEpoch || 0;
      if (committedRevision > 0 && actualRev === 0) {
        closeSilently(candidate);
        recordDiagnostic(
          "unexpected_close",
          "reconnect_verify",
          "database_empty",
        );
        throw setBlocked(
          "本地数据库内容已丢失，已停止写入，请立即导出当前内容",
          "unexpected_close",
          "database_empty",
        );
      }
      if (actualRev < committedRevision) {
        closeSilently(candidate);
        recordDiagnostic(
          "revision_mismatch",
          "reconnect_verify",
          `${committedRevision}>${actualRev}`,
        );
        throw setBlocked(
          "本地数据库版本回退，已停止写入，请立即导出当前内容",
          "revision_mismatch",
          "revision_rollback",
        );
      }
      let alreadyCommitted = false;
      if (actualRev > committedRevision) {
        if (
          pending?.pendingTxId &&
          actualRev === pending.pendingRev + 1 &&
          metaLastTx === pending.pendingTxId
        ) {
          alreadyCommitted = true;
        } else if (!pending?.allowAhead) {
          closeSilently(candidate);
          recordDiagnostic(
            "revision_mismatch",
            "reconnect_verify",
            `${committedRevision}->${actualRev}`,
          );
          throw setBlocked(
            "版本冲突，请导出当前内容后刷新",
            "revision_mismatch",
            "revision_mismatch",
          );
        }
      }

      if (!instanceId && typeof metaInstanceId === "string" && metaInstanceId)
        instanceId = metaInstanceId;
      attach(candidate);
      recordDiagnostic("unexpected_close", "reconnect", "recovered");
      return { alreadyCommitted, actualRev, actualEpoch };
    })();
    reconnecting = task;
    try {
      return await task;
    } finally {
      if (reconnecting === task) reconnecting = null;
    }
  }

  /**
   * @template T
   * @param {string} stage
   * @param {(activeDb: IDBDatabase) => Promise<T>} run
   * @param {{ allowAhead?: boolean }} [opts]
   * @returns {Promise<T>}
   */
  async function withConnection(stage, run, opts = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const hardStop = blockedError();
      if (hardStop) throw hardStop;
      if (!db || reconnecting) await reconnect({ allowAhead: opts.allowAhead });
      try {
        return await run(db);
      } catch (err) {
        if (attempt === 0 && isClosingError(err) && !blockedError()) {
          recordDiagnostic("tx_abort", stage, err?.name || "closing");
          await reconnect({ allowAhead: opts.allowAhead });
          continue;
        }
        throw err;
      }
    }
    throw blockedError() || Error("本地数据库连接不可用");
  }

  const read = (storeName, key) =>
    withConnection(
      "read",
      (activeDb) =>
        result(activeDb.transaction(storeName).objectStore(storeName).get(key)),
      { allowAhead: true },
    );

  async function ensureIdentity() {
    if (instanceId || !db || blocked) return;
    const candidateId = crypto.randomUUID();
    const tx = db.transaction("meta", "readwrite", { durability: "strict" });
    const meta = tx.objectStore("meta");
    const existingId = meta.get("instanceId");
    const existingOwner = meta.get("owner");
    existingOwner.onsuccess = () => {
      if (existingOwner.result && existingOwner.result !== expectedOwner) {
        tx.abort();
        return;
      }
      const resolvedId =
        typeof existingId.result === "string" && existingId.result
          ? existingId.result
          : candidateId;
      instanceId = resolvedId;
      if (!existingId.result) meta.put(resolvedId, "instanceId");
      if (!existingOwner.result) meta.put(expectedOwner, "owner");
    };
    await finished(tx);
  }

  function needsNodeMigration(node) {
    return Boolean(
      node &&
      typeof node === "object" &&
      ("c" in node || (node.id !== "home" && !node.rank)),
    );
  }

  async function persistRankMigration(rawRows, validatedRows, repaired) {
    const candidateId = instanceId || crypto.randomUUID();
    const tx = db.transaction(
      ["nodes", "meta", "outbox", "history"],
      "readwrite",
      { durability: "strict" },
    );
    const nodesStore = tx.objectStore("nodes");
    const metaStore = tx.objectStore("meta");
    const outboxStore = tx.objectStore("outbox");
    const historyStore = tx.objectStore("history");
    const revReq = metaStore.get("rev");
    const epochReq = metaStore.get("epoch");
    const idReq = metaStore.get("instanceId");
    const ownerReq = metaStore.get("owner");
    const outboxKeysReq = outboxStore.getAllKeys();
    const outboxValsReq = outboxStore.getAll();
    const histKeysReq = historyStore.getAllKeys();
    const histValsReq = historyStore.getAll();
    let raced = false;

    histValsReq.onsuccess = () => {
      if (
        blocked ||
        (revReq.result || 0) !== revision ||
        (epochReq.result || 0) !== epoch
      ) {
        raced = true;
        tx.abort();
        return;
      }
      if (ownerReq.result && ownerReq.result !== expectedOwner) {
        tx.abort();
        return;
      }
      if (repaired) {
        metaStore.put(rawRows, "pre-rank-migration-" + revision);
      }
      const storedById = new Map();
      for (const x of validatedRows) {
        const stored = toStoredNode(x);
        storedById.set(stored.id, stored);
        nodesStore.put(stored, stored.id);
      }
      const resolvedId =
        typeof idReq.result === "string" && idReq.result
          ? idReq.result
          : candidateId;
      instanceId = resolvedId;
      if (!idReq.result) metaStore.put(resolvedId, "instanceId");
      if (!ownerReq.result) metaStore.put(expectedOwner, "owner");

      const outboxKeys = outboxKeysReq.result;
      const outboxVals = outboxValsReq.result;
      const hasLegacyOutbox = outboxVals.some(
        (batch) =>
          Array.isArray(batch) &&
          batch.some(([, node]) => needsNodeMigration(node)),
      );
      if (hasLegacyOutbox) {
        const cur = new Map(rawRows.map((r) => [r.id, r]));
        for (let i = outboxVals.length - 1; i >= 0; i--) {
          const batch = outboxVals[i];
          if (!Array.isArray(batch)) continue;
          for (const [id, before] of batch) {
            if (before) cur.set(id, before);
            else cur.delete(id);
          }
          let normMap = null;
          try {
            const res = upgradeLegacyRankNodes([...cur.values()], {
              allowMixed: true,
              hasOplog: true,
            });
            normMap = new Map(res.rows.map((r) => [r.id, toStoredNode(r)]));
          } catch {}
          const nextBatch = batch.map(([id, before]) => {
            if (!before) return [id, null];
            const normalized = normMap?.get(id);
            if (normalized) return [id, normalized];
            const fallbackRank =
              id === "home"
                ? ""
                : before.rank || storedById.get(id)?.rank || "V";
            return [id, toStoredNode({ ...before, rank: fallbackRank })];
          });
          outboxStore.put(nextBatch, outboxKeys[i]);
        }
      }

      const histKeys = histKeysReq.result;
      const histVals = histValsReq.result;
      const hasLegacyHistory = histVals.some(
        (entry) =>
          Array.isArray(entry?.before) &&
          entry.before.some(([, node]) => needsNodeMigration(node)),
      );
      if (hasLegacyHistory) {
        const cur = new Map(rawRows.map((r) => [r.id, r]));
        for (let i = histVals.length - 1; i >= 0; i--) {
          const entry = histVals[i];
          if (!Array.isArray(entry?.before)) continue;
          for (const [id, before] of entry.before) {
            if (before) cur.set(id, before);
            else cur.delete(id);
          }
          let normMap = null;
          try {
            const res = upgradeLegacyRankNodes([...cur.values()], {
              allowMixed: true,
              hasOplog: true,
            });
            normMap = new Map(res.rows.map((r) => [r.id, toStoredNode(r)]));
          } catch {
            break;
          }
          const nextBefore = entry.before.map(([id, before]) => [
            id,
            before
              ? (normMap.get(id) ??
                toStoredNode({
                  ...before,
                  rank:
                    id === "home"
                      ? ""
                      : before.rank || storedById.get(id)?.rank || "V",
                }))
              : before,
          ]);
          historyStore.put({ ...entry, before: nextBefore }, histKeys[i]);
        }
      }
    };
    try {
      await finished(tx);
      return true;
    } catch (err) {
      if (raced) return false;
      throw err;
    }
  }

  async function load() {
    for (let attempt = 0; attempt < 2; attempt++) {
      const tx = db.transaction(["meta", "nodes", "oplog"]);
      const meta = tx.objectStore("meta");
      const [rev, rows, metaInstanceId, metaOwner, metaEpoch, oplogCount] =
        await Promise.all([
          result(meta.get("rev")),
          result(tx.objectStore("nodes").getAll()),
          result(meta.get("instanceId")),
          result(meta.get("owner")),
          result(meta.get("epoch")),
          result(tx.objectStore("oplog").count()),
        ]);
      if (metaOwner && metaOwner !== expectedOwner) {
        recordDiagnostic("unknown", "load", "owner_mismatch");
        throw setBlocked(
          "当前账号与本地数据库不匹配，已停止读取",
          "unknown",
          "owner_mismatch",
        );
      }
      revision = rev || 0;
      committedRevision = revision;
      epoch = metaEpoch || 0;
      if (typeof metaInstanceId === "string" && metaInstanceId)
        instanceId = metaInstanceId;
      if (!revision && rows.length) throw Error("数据库缺少版本信息");
      if (!revision) return null;

      const upgraded = upgradeLegacyRankNodes(rows, {
        allowMixed: true,
        hasOplog: oplogCount > 0,
      });
      if (upgraded.migrated) {
        const persisted = await persistRankMigration(
          rows,
          upgraded.rows,
          upgraded.repaired,
        );
        if (!persisted && attempt === 0) continue;
      }
      if (!instanceId) await ensureIdentity();
      return upgraded.rows;
    }
    throw Error("本地数据库升级时发生并发变更，请刷新重试");
  }

  /**
   * Reads authoritative changes committed by other tabs since `sinceRev`.
   * Uses `oplog` when contiguous within retention window (O(changed nodes)),
   * automatically falling back to full snapshot when out of window or epoch changed.
   */
  async function readSince(sinceRev = committedRevision) {
    return withConnection(
      "read_since",
      async (activeDb) => {
        const tx = activeDb.transaction(["meta", "oplog", "nodes"]);
        const meta = tx.objectStore("meta");
        const [dbRevRaw, dbEpochRaw, dbLink, logEntries] = await Promise.all([
          result(meta.get("rev")),
          result(meta.get("epoch")),
          result(meta.get("link")),
          result(
            tx
              .objectStore("oplog")
              .getAll(IDBKeyRange.lowerBound(sinceRev + 1)),
          ),
        ]);
        const dbRev = dbRevRaw || 0;
        const dbEpoch = dbEpochRaw || 0;
        if (dbRev < sinceRev) {
          throw setBlocked(
            "本地数据库版本回退，已停止写入，请立即导出当前内容",
            "revision_mismatch",
            "revision_rollback",
          );
        }
        if (dbRev === sinceRev && dbEpoch === epoch) {
          return {
            mode: /** @type {const} */ ("noop"),
            rev: dbRev,
            epoch: dbEpoch,
            link: dbLink ?? null,
            ops: /** @type {Op[]} */ ([]),
            rows: null,
          };
        }
        const expectedCount = dbRev - sinceRev;
        const contiguous =
          dbEpoch === epoch &&
          logEntries.length === expectedCount &&
          logEntries.every(
            (entry, i) =>
              entry &&
              entry.seq === sinceRev + 1 + i &&
              Array.isArray(entry.ops),
          );
        if (contiguous) {
          /** @type {Op[]} */
          const ops = [];
          for (const entry of logEntries) {
            for (const op of entry.ops) ops.push(op);
          }
          return {
            mode: /** @type {const} */ ("ops"),
            rev: dbRev,
            epoch: dbEpoch,
            link: dbLink ?? null,
            ops,
            rows: null,
          };
        }
        const allNodes = await result(tx.objectStore("nodes").getAll());
        return {
          mode: /** @type {const} */ ("snapshot"),
          rev: dbRev,
          epoch: dbEpoch,
          link: dbLink ?? null,
          ops: /** @type {Op[]} */ ([]),
          rows: validate(allNodes),
        };
      },
      { allowAhead: true },
    );
  }

  function advanceRevision(nextRev, nextEpoch = epoch) {
    if (nextRev < committedRevision) return;
    revision = nextRev;
    committedRevision = nextRev;
    epoch = nextEpoch;
  }

  function executeCommitTransaction(
    activeDb,
    rev,
    txId,
    changes,
    label,
    reset,
    commitOptions,
  ) {
    const tx = activeDb.transaction(
      ["nodes", "meta", "history", "outbox", "oplog"],
      "readwrite",
      {
        durability: "strict",
      },
    );
    const meta = tx.objectStore("meta"),
      nodes = tx.objectStore("nodes"),
      history = tx.objectStore("history"),
      oplog = tx.objectStore("oplog");
    const link = meta.get("link"),
      req = meta.get("rev"),
      epochReq = meta.get("epoch");
    let conflict = false;
    let actualRev = 0;
    let actualEpoch = 0;

    const storedChanges = changes.map(([id, before, after]) => [
      id,
      before ? toStoredNode(before) : undefined,
      after ? toStoredNode(after) : undefined,
    ]);
    const ops = commitOptions?.ops ?? compileChangesToOps(storedChanges);

    epochReq.onsuccess = () => {
      actualRev = req.result || 0;
      actualEpoch = epochReq.result || 0;
      if (blocked || actualRev !== rev || actualEpoch !== epoch) {
        conflict = true;
        tx.abort();
        return;
      }
      if (!instanceId) instanceId = crypto.randomUUID();
      if (rev === 0) {
        meta.put(instanceId, "instanceId");
        meta.put(expectedOwner, "owner");
        meta.put(epoch, "epoch");
      }
      for (const [id, , x] of storedChanges)
        if (x) nodes.put(x, id);
        else nodes.delete(id);
      meta.put(rev + 1, "rev");
      meta.put(txId, "lastTx");

      const queue = tx.objectStore("outbox");
      if (reset) {
        queue.clear();
        meta.put(reset.link, "link");
        if (reset.base.length) {
          queue.put(
            reset.base.map(([id, node]) => [
              id,
              node ? toStoredNode(node) : null,
            ]),
            rev + 1,
          );
        }
      } else if (link.result && storedChanges.length) {
        queue.put(
          storedChanges.map(([id, before]) => [id, before ?? null]),
          rev + 1,
        );
      }

      if (rev) {
        const now = Date.now();
        history.put(
          {
            label,
            time: now,
            before: storedChanges.map(([id, x]) => [id, x]),
          },
          rev + 1,
        );
        history.delete(rev - 99);

        oplog.put(
          {
            seq: rev + 1,
            txId,
            source: commitOptions?.source || "local",
            label,
            time: now,
            ops,
          },
          rev + 1,
        );
        if (rev + 1 > OPLOG_RETENTION) {
          oplog.delete(IDBKeyRange.upperBound(rev + 1 - OPLOG_RETENTION));
        }
      }
    };
    return finished(tx).catch((err) => {
      if (conflict) {
        recordDiagnostic("revision_mismatch", "commit", `${rev}!=${actualRev}`);
        if (commitOptions?.allowStale) {
          throw storageError("本地数据已更新，正在同步最新变更", {
            kind: "revision_mismatch",
            code: "revision_mismatch",
            recoverable: true,
            expected: rev,
            actual: actualRev,
            epoch: actualEpoch,
          });
        }
        throw setBlocked(
          "版本冲突，请导出当前内容后刷新",
          "revision_mismatch",
          "revision_mismatch",
        );
      }
      throw err;
    });
  }

  // Each edit and its inverse share a transaction. Compare revisions inside
  // the write lock so a stale tab can never overwrite a newer document.
  /**
   * @param {any[]} changes
   * @param {string} label
   * @param {any} [reset]
   * @param {CommitOptions} [commitOptions]
   */
  function commit(changes, label, reset, commitOptions = {}) {
    const hardStop = blockedError();
    if (hardStop) return Promise.reject(hardStop);

    const rev = revision++;
    const txId = commitOptions.txId || crypto.randomUUID();
    const syncChanged = Boolean(reset);

    function finishCommit() {
      committedRevision = Math.max(committedRevision, rev + 1);
      options.onCommitted?.({
        rev: committedRevision,
        epoch,
        instanceId,
        syncChanged,
      });
    }

    async function recoverAndRetry(err) {
      if (err?.kind === "revision_mismatch") {
        revision = committedRevision;
        throw err;
      }
      const stop = blockedError();
      if (stop) {
        revision = committedRevision;
        throw stop;
      }
      if (isClosingError(err)) {
        const brokenDb = db;
        recordDiagnostic("tx_abort", "commit", err?.name || "closing");
        const task = recoveryTail.then(async () => {
          const innerStop = blockedError();
          if (innerStop) throw innerStop;
          if (!db || db === brokenDb || reconnecting) {
            const outcome = await reconnect({
              pendingTxId: txId,
              pendingRev: rev,
              allowAhead: Boolean(commitOptions.allowStale),
            });
            if (outcome.alreadyCommitted) {
              finishCommit();
              return;
            }
            if (commitOptions.allowStale && outcome.actualRev > rev) {
              throw storageError("本地数据已更新，正在同步最新变更", {
                kind: "revision_mismatch",
                code: "revision_mismatch",
                recoverable: true,
                expected: rev,
                actual: outcome.actualRev,
                epoch: outcome.actualEpoch,
              });
            }
          }
          await executeCommitTransaction(
            db,
            rev,
            txId,
            changes,
            label,
            reset,
            commitOptions,
          );
          finishCommit();
        });
        recoveryTail = task.catch(() => {});
        try {
          await task;
          return;
        } catch (retryErr) {
          revision = committedRevision;
          if (retryErr && typeof retryErr === "object" && "kind" in retryErr)
            throw retryErr;
          const kind = classifyError(retryErr);
          recordDiagnostic(kind, "commit_retry", retryErr?.name || "failed");
          const message =
            retryErr?.name === "QuotaExceededError"
              ? "浏览器存储空间不足，已停止写入"
              : retryErr?.message || "本地写入失败";
          throw setBlocked(message, kind, retryErr?.name || "commit_failed");
        }
      }
      revision = committedRevision;
      const kind = classifyError(err);
      recordDiagnostic(kind, "commit", err?.name || "abort");
      const message =
        err?.name === "QuotaExceededError"
          ? "浏览器存储空间不足，已停止写入"
          : err?.message || "本地写入失败";
      throw setBlocked(message, kind, err?.name || "tx_abort");
    }

    if (!db || reconnecting) {
      const task = recoveryTail.then(async () => {
        const innerStop = blockedError();
        if (innerStop) throw innerStop;
        if (!db || reconnecting) {
          const outcome = await reconnect({
            pendingTxId: txId,
            pendingRev: rev,
            allowAhead: Boolean(commitOptions.allowStale),
          });
          if (outcome.alreadyCommitted) {
            finishCommit();
            return;
          }
          if (commitOptions.allowStale && outcome.actualRev > rev) {
            throw storageError("本地数据已更新，正在同步最新变更", {
              kind: "revision_mismatch",
              code: "revision_mismatch",
              recoverable: true,
              expected: rev,
              actual: outcome.actualRev,
              epoch: outcome.actualEpoch,
            });
          }
        }
        await executeCommitTransaction(
          db,
          rev,
          txId,
          changes,
          label,
          reset,
          commitOptions,
        );
        finishCommit();
      });
      recoveryTail = task.catch(() => {});
      return task.catch((err) => {
        revision = committedRevision;
        if (err && typeof err === "object" && "kind" in err) throw err;
        const kind = classifyError(err);
        recordDiagnostic(kind, "commit", err?.name || "failed");
        throw setBlocked(
          err?.message || "本地写入失败",
          kind,
          err?.name || "commit_failed",
        );
      });
    }

    try {
      const pending = executeCommitTransaction(
        db,
        rev,
        txId,
        changes,
        label,
        reset,
        commitOptions,
      );
      return pending.then(
        () => finishCommit(),
        (err) => recoverAndRetry(err),
      );
    } catch (err) {
      return recoverAndRetry(err);
    }
  }

  async function backup() {
    await withConnection(
      "backup",
      async (activeDb) => {
        const tx = activeDb.transaction(
          ["nodes", "meta", "backup"],
          "readwrite",
        );
        const store = tx.objectStore("backup"),
          req = tx.objectStore("nodes").getAll(),
          rev = tx.objectStore("meta").get("rev");
        rev.onsuccess = () => {
          const key = rev.result;
          if (!key) return;
          store.put({ time: Date.now(), version: 3, rows: req.result }, key);
          const keys = store.getAllKeys();
          keys.onsuccess = () => {
            for (const k of keys.result
              .filter((k) => typeof k === "number")
              .slice(0, -3))
              store.delete(k);
          };
        };
        await finished(tx);
      },
      { allowAhead: true },
    );
  }

  async function migrationBackup(expected) {
    const key = "表格迁移前-" + expected;
    const rowsResult = await withConnection(
      "migration_backup",
      async (activeDb) => {
        const tx = activeDb.transaction(
          ["backup", "nodes", "meta"],
          "readwrite",
          {
            durability: "strict",
          },
        );
        const rows = tx.objectStore("nodes").getAll();
        const rev = tx.objectStore("meta").get("rev");
        rev.onsuccess = () => {
          if (rev.result !== expected || blocked) {
            tx.abort();
            return;
          }
          tx.objectStore("backup").put(
            { time: Date.now(), version: 3, rows: rows.result },
            key,
          );
        };
        await finished(tx);
        return rows.result;
      },
    );
    const copy = await read("backup", key);
    if (
      copy?.version !== 3 ||
      JSON.stringify(copy.rows) !== JSON.stringify(rowsResult)
    )
      throw Error("备份回读失败");
    return validate(copy.rows);
  }

  async function versions() {
    return withConnection(
      "versions",
      async (activeDb) => {
        const tx = activeDb.transaction(["history", "backup", "meta"]);
        const [keys, history, rev] = await Promise.all([
          result(tx.objectStore("backup").getAllKeys()),
          result(tx.objectStore("history").getAll()),
          result(tx.objectStore("meta").get("rev")),
        ]);
        if (rev !== revision) throw Error("版本变化，请刷新");
        return { keys, history, rev };
      },
      { allowAhead: true },
    );
  }

  // Only available from the failed-load screen. Keep the damaged payload
  // separately, and invalidate the inverse log from the old timeline.
  async function recover(key) {
    const snapshot = await read("backup", key);
    const rows = upgradeLegacyRankNodes(snapshot.rows, {
      allowMixed: true,
      hasOplog: true,
    }).rows.map(toStoredNode);
    await withConnection("recover", async (activeDb) => {
      const tx = activeDb.transaction(
        ["nodes", "meta", "history", "outbox", "oplog"],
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
        tx.objectStore("oplog").clear();
        meta.put(epoch + 1, "epoch");
        meta.put(revision + 1, "rev");
      };
      await finished(tx);
    });
  }

  async function queue() {
    return withConnection(
      "queue",
      async (activeDb) => {
        const tx = activeDb.transaction(["meta", "outbox"]);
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
      },
      { allowAhead: true },
    );
  }

  async function mark(expected, link, until) {
    await withConnection(
      "mark",
      async (activeDb) => {
        const tx = activeDb.transaction(["meta", "outbox"], "readwrite", {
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
          if (until)
            tx.objectStore("outbox").delete(IDBKeyRange.upperBound(until));
        };
        await finished(tx);
      },
      { allowAhead: true },
    );
    options.onCommitted?.({
      rev: committedRevision,
      epoch,
      instanceId,
      syncChanged: true,
    });
  }

  function close() {
    intentionalClosing = true;
    closedReason = "intentional_close";
    recordDiagnostic("intentional_close", "close");
    const target = db;
    db = null;
    closeSilently(target);
  }

  return {
    close,
    queue,
    mark,
    revision: () => revision,
    epoch: () => epoch,
    load,
    readSince,
    advanceRevision,
    commit,
    backup,
    versions,
    migrationBackup,
    read,
    recover,
    backupKeys: () =>
      withConnection(
        "backup_keys",
        (activeDb) =>
          result(
            activeDb.transaction("backup").objectStore("backup").getAllKeys(),
          ),
        { allowAhead: true },
      ),
    diagnostics: () => diagnostics.slice(),
    instanceId: () => instanceId,
  };
}
