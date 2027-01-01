import type { Outline, Transaction } from "@indent/shared/domain/model.ts";
import type {
  NodeChange,
  Op,
  OutlineNode,
  StoredNode,
  SyncLink,
  TxBatch,
} from "@indent/shared/domain/outline.d.ts";
import {
  applyOpsToMap,
  coalesceOps,
  compileChangesToOps,
  sameValue,
  toStoredNode,
} from "@indent/shared/domain/ops.ts";
import {
  rebaseAgainstSnapshot,
  rebaseTransactions,
  type ConflictChoice,
  type RebaseConflict,
} from "@indent/shared/domain/rebase.ts";
import { createHistory } from "./history.ts";
import {
  createSyncWriter,
  type Database,
  type Reset,
  type Previous,
} from "./applyRemote.ts";

export interface FailureDetail {
  kind?: string;
  code?: string;
}

export interface ExternalUpdate {
  touchedIds: Set<string>;
  structural: boolean;
  remoteOps: Op[];
}

export interface LocalConflictState {
  targetRev: number;
  targetEpoch: number;
  conflicts: RebaseConflict[];
  structural: boolean;
  localRows: StoredNode[];
  remoteRows: StoredNode[];
}

export interface SessionDatabase extends Database {
  revision?: () => number;
  epoch?: () => number;
  readSince?: (sinceRev?: number) => Promise<{
    mode: "noop" | "ops" | "snapshot";
    rev: number;
    epoch: number;
    link: SyncLink | null;
    ops: Op[];
    rows: OutlineNode[] | null;
  }>;
  advanceRevision?: (nextRev: number, nextEpoch?: number) => void;
  commit(
    changes: NodeChange[],
    label: string,
    reset?: Reset,
    options?: {
      ops?: Op[];
      txId?: string;
      source?: "local" | "remote" | "recovery";
      allowStale?: boolean;
    },
  ): Promise<void>;
}

interface SessionEvents {
  bookmark(): { current: string; focus?: string; field?: string; pos?: number };
  status(state: { pending: number; failure: string }): void;
  committed(source: "local" | "remote"): void;
  failed(message: string, detail?: FailureDetail): void;
  isComposing?: () => boolean;
  externalApplied?: (update: ExternalUpdate) => void;
  syncLinkChanged?: (link: SyncLink | null) => void;
  conflictChanged?: (conflict: LocalConflictState | null) => void;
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

interface PendingTx extends TxBatch {
  changes: NodeChange[];
  inverseOps: Op[];
  resolve: (ok: boolean) => void;
}

interface HeldConflict {
  baseRev: number;
  baseEpoch: number;
  targetRev: number;
  targetEpoch: number;
  confirmedBase: Map<string, StoredNode>;
  remoteOps: Op[];
  remoteSnapshot: Map<string, StoredNode> | null;
  localTxs: PendingTx[];
  conflicts: RebaseConflict[];
  structural: boolean;
  localRows: StoredNode[];
  remoteRows: StoredNode[];
}

const MAX_STALE_RETRIES = 8;

function isStructuralOps(ops: Op[]): boolean {
  for (const op of ops) {
    if (op.type === "create" || op.type === "delete" || op.type === "move")
      return true;
    if (op.type === "patch") {
      for (const key of Object.keys(op.fields)) {
        if (
          key === "view" ||
          key === "property" ||
          key === "kind" ||
          key === "lang" ||
          key === "fold" ||
          key === "done"
        )
          return true;
      }
    }
  }
  return false;
}

function toNodeChanges(
  beforeMap: Map<string, StoredNode>,
  afterMap: Map<string, StoredNode>,
): NodeChange[] {
  const changes: NodeChange[] = [];
  const ids = new Set([...beforeMap.keys(), ...afterMap.keys()]);
  for (const id of ids) {
    const b = beforeMap.get(id);
    const a = afterMap.get(id);
    if (!sameValue(b, a)) {
      changes.push([
        id,
        b ? { ...b, c: [] } : undefined,
        a ? { ...a, c: [] } : undefined,
      ]);
    }
  }
  return changes;
}

export function createEditSession(
  model: Outline,
  db: SessionDatabase,
  events: SessionEvents,
  options: SessionOptions = {},
) {
  const debounceMs = options.debounceMs ?? 400;
  const history = createHistory();
  const remote = createSyncWriter();
  const supportsCatchUp =
    typeof db.readSince === "function" &&
    typeof db.advanceRevision === "function";

  let pending = 0;
  let failure = "";
  let queued: QueuedBatch | null = null;
  let inFlight: PendingTx | null = null;
  const backlog: PendingTx[] = [];
  let heldConflict: HeldConflict | null = null;
  let deferredCatchUp = false;
  let catchingUp: Promise<void> | null = null;

  function reportStatus() {
    events.status({
      pending:
        pending + (queued ? 1 : 0) + backlog.length + (heldConflict ? 1 : 0),
      failure,
    });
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
    while (backlog.length) {
      backlog.shift()!.resolve(false);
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

  function snapshotQueuedAsTx(): PendingTx | null {
    if (!queued) return null;
    const changes: NodeChange[] = [];
    for (const [id, [before, after]] of queued.changes) {
      if (before !== after) changes.push([id, before, after]);
    }
    if (!changes.length) return null;
    const storedChanges: [
      string,
      StoredNode | undefined,
      StoredNode | undefined,
    ][] = changes.map(([id, b, a]) => [
      id,
      b ? toStoredNode(b) : undefined,
      a ? toStoredNode(a) : undefined,
    ]);
    const ops = coalesceOps(compileChangesToOps(storedChanges));
    const scratch = new Map<string, StoredNode>();
    for (const [id, b] of storedChanges) if (b) scratch.set(id, b);
    const inverseOps = applyOpsToMap(scratch, ops);
    return {
      txId: crypto.randomUUID(),
      label: queued.label,
      ops,
      inverseOps,
      changes,
      resolve: queued.resolve,
    };
  }

  function clearQueuedSilently() {
    if (!queued) return;
    if (queued.timer !== undefined) clearTimeout(queued.timer);
    queued = null;
  }

  function publishConflict(next: HeldConflict | null) {
    heldConflict = next;
    events.conflictChanged?.(
      next
        ? {
            targetRev: next.targetRev,
            targetEpoch: next.targetEpoch,
            conflicts: next.conflicts,
            structural: next.structural,
            localRows: next.localRows,
            remoteRows: next.remoteRows,
          }
        : null,
    );
    reportStatus();
  }

  function applyMapDiffToModel(targetMap: Map<string, StoredNode>): {
    touchedIds: Set<string>;
    structural: boolean;
  } {
    const touchedIds = new Set<string>();
    const currentMap = model.storedMap();
    const diff: [string, StoredNode | undefined, StoredNode | undefined][] = [];
    const ids = new Set([...currentMap.keys(), ...targetMap.keys()]);
    for (const id of ids) {
      const a = currentMap.get(id);
      const b = targetMap.get(id);
      if (!sameValue(a, b)) {
        touchedIds.add(id);
        diff.push([id, a, b]);
      }
    }
    if (!diff.length) return { touchedIds, structural: false };
    const compiled = compileChangesToOps(diff);
    model.applyOps(compiled);
    return { touchedIds, structural: isStructuralOps(compiled) };
  }

  function buildConfirmedBase(localTxs: PendingTx[]): Map<string, StoredNode> {
    const base = model.storedMap();
    for (let i = localTxs.length - 1; i >= 0; i--) {
      applyOpsToMap(base, localTxs[i].inverseOps);
    }
    return base;
  }

  async function commitPendingTx(tx: PendingTx, attempt = 0): Promise<boolean> {
    if (failure) {
      tx.resolve(false);
      return false;
    }
    if (heldConflict) {
      heldConflict.localTxs.push(tx);
      heldConflict.localRows = model.storedRows();
      reportStatus();
      return false;
    }
    inFlight = tx;
    pending++;
    reportStatus();
    let staleErr: unknown = null;
    try {
      if (supportsCatchUp) {
        await db.commit(tx.changes, tx.label, undefined, {
          ops: tx.ops,
          txId: tx.txId,
          source: "local",
          allowStale: true,
        });
      } else {
        await db.commit(tx.changes, tx.label);
      }
    } catch (err) {
      if (
        supportsCatchUp &&
        err &&
        typeof err === "object" &&
        "code" in err &&
        err.code === "revision_mismatch" &&
        "recoverable" in err &&
        err.recoverable &&
        attempt < MAX_STALE_RETRIES
      ) {
        staleErr = err;
      } else {
        inFlight = null;
        fail(err?.message || "本地写入失败", {
          kind: err?.kind,
          code: err?.code,
        });
        tx.resolve(false);
        return false;
      }
    } finally {
      pending--;
      reportStatus();
    }

    if (staleErr) {
      // Keep `tx` at the head of unconfirmed local work and rebase against DB.
      const rebasedOk = await rebaseAndRetry(tx, attempt + 1);
      return rebasedOk;
    }

    inFlight = null;
    events.committed("local");
    tx.resolve(true);
    return true;
  }

  async function rebaseAndRetry(
    failedTx: PendingTx,
    nextAttempt: number,
  ): Promise<boolean> {
    // Gather all unconfirmed local txs in exact chronological order.
    const queuedTx = snapshotQueuedAsTx();
    clearQueuedSilently();
    const localTxs: PendingTx[] = [failedTx, ...backlog.splice(0)];
    if (queuedTx) localTxs.push(queuedTx);
    inFlight = null;

    const ok = await runCatchUpWithLocals(localTxs, nextAttempt);
    return ok;
  }

  async function runCatchUpWithLocals(
    localTxs: PendingTx[],
    attempt = 0,
  ): Promise<boolean> {
    if (!supportsCatchUp || failure) {
      for (const tx of localTxs) tx.resolve(false);
      return false;
    }
    const read = await db.readSince!();
    events.syncLinkChanged?.(read.link);

    if (read.mode === "noop") {
      // Re-submit pending txs if any.
      let allOk = true;
      for (const tx of localTxs) {
        const res = await commitPendingTx(tx, attempt);
        if (!res) allOk = false;
      }
      return allOk;
    }

    // Fast path: no local unconfirmed edits and contiguous oplog (O(ops.length)).
    if (!localTxs.length && read.mode === "ops") {
      const { changes } = model.applyOps(read.ops);
      db.advanceRevision!(read.rev, read.epoch);
      history.rebase(read.ops);
      const touchedIds = new Set(changes.map(([id]) => id));
      if (touchedIds.size) {
        events.externalApplied?.({
          touchedIds,
          structural: isStructuralOps(read.ops),
          remoteOps: read.ops,
        });
      }
      return true;
    }

    const confirmedBase = buildConfirmedBase(localTxs);
    const remoteSnapshot =
      read.mode === "snapshot" && read.rows
        ? new Map(read.rows.map((r) => [r.id, toStoredNode(r)]))
        : null;

    const rebased = remoteSnapshot
      ? rebaseAgainstSnapshot(confirmedBase, remoteSnapshot, localTxs)
      : rebaseTransactions(confirmedBase, read.ops, localTxs);

    const effectiveRemoteOps = remoteSnapshot
      ? compileChangesToOps(
          toNodeChanges(confirmedBase, remoteSnapshot).map(([id, b, a]) => [
            id,
            b ? toStoredNode(b) : undefined,
            a ? toStoredNode(a) : undefined,
          ]),
        )
      : read.ops;

    if (rebased.conflicts.length) {
      // Preserve local draft in memory and authoritative state in IDB.
      publishConflict({
        baseRev: db.revision?.() ?? 0,
        baseEpoch: db.epoch?.() ?? 0,
        targetRev: read.rev,
        targetEpoch: read.epoch,
        confirmedBase,
        remoteOps: effectiveRemoteOps,
        remoteSnapshot,
        localTxs,
        conflicts: rebased.conflicts,
        structural: rebased.structural,
        localRows: model.storedRows(),
        remoteRows: [...rebased.remoteNodes.values()],
      });
      return false;
    }

    // No conflict: advance model and DB revision, rebase undo stack, then commit rebased local txs.
    const { touchedIds, structural } = applyMapDiffToModel(rebased.nodes);
    db.advanceRevision!(read.rev, read.epoch);
    history.rebase(effectiveRemoteOps);
    if (touchedIds.size) {
      events.externalApplied?.({
        touchedIds,
        structural: structural || isStructuralOps(effectiveRemoteOps),
        remoteOps: effectiveRemoteOps,
      });
    }

    if (!rebased.rebasedTxs.length) {
      for (const tx of localTxs) tx.resolve(true);
      return true;
    }

    // Commit combined rebased local ops on top of `rebased.remoteNodes`.
    const combinedOps = coalesceOps(rebased.rebasedTxs.flatMap((t) => t.ops));
    const changes = toNodeChanges(rebased.remoteNodes, rebased.nodes);
    const scratch = new Map(rebased.remoteNodes);
    const inverseOps = applyOpsToMap(scratch, combinedOps);
    const label = rebased.rebasedTxs.at(-1)?.label || "编辑";
    const mergedTx: PendingTx = {
      txId: crypto.randomUUID(),
      label,
      ops: combinedOps,
      inverseOps,
      changes,
      resolve: (ok) => {
        for (const tx of localTxs) tx.resolve(ok);
      },
    };
    return commitPendingTx(mergedTx, attempt);
  }

  async function catchUp(): Promise<void> {
    if (!supportsCatchUp || failure) return;
    if (events.isComposing?.()) {
      deferredCatchUp = true;
      return;
    }
    if (catchingUp) return catchingUp;
    const run = (async () => {
      deferredCatchUp = false;
      if (heldConflict) {
        // Refresh conflict view if the other window advanced further.
        const latest = await db.readSince!(heldConflict.baseRev);
        events.syncLinkChanged?.(latest.link);
        if (
          latest.rev !== heldConflict.targetRev ||
          latest.epoch !== heldConflict.targetEpoch
        ) {
          const remoteSnapshot =
            latest.mode === "snapshot" && latest.rows
              ? new Map(latest.rows.map((r) => [r.id, toStoredNode(r)]))
              : null;
          const rechecked = remoteSnapshot
            ? rebaseAgainstSnapshot(
                heldConflict.confirmedBase,
                remoteSnapshot,
                heldConflict.localTxs,
              )
            : rebaseTransactions(
                heldConflict.confirmedBase,
                latest.ops,
                heldConflict.localTxs,
              );
          if (!rechecked.conflicts.length) {
            const txs = heldConflict.localTxs;
            publishConflict(null);
            await runCatchUpWithLocals(txs, 0);
          } else {
            publishConflict({
              ...heldConflict,
              targetRev: latest.rev,
              targetEpoch: latest.epoch,
              remoteOps: latest.ops,
              remoteSnapshot,
              conflicts: rechecked.conflicts,
              structural: rechecked.structural,
              localRows: model.storedRows(),
              remoteRows: [...rechecked.remoteNodes.values()],
            });
          }
        }
        return;
      }
      if (inFlight) return;
      const queuedTx = snapshotQueuedAsTx();
      clearQueuedSilently();
      const localTxs = [...backlog.splice(0)];
      if (queuedTx) localTxs.push(queuedTx);
      await runCatchUpWithLocals(localTxs, 0);
    })();
    catchingUp = run;
    try {
      await run;
    } catch (err) {
      if (
        err &&
        typeof err === "object" &&
        "recoverable" in err &&
        !err.recoverable
      ) {
        fail(err instanceof Error ? err.message : String(err), {
          kind: "kind" in err ? String(err.kind) : undefined,
          code: "code" in err ? String(err.code) : undefined,
        });
      }
    } finally {
      if (catchingUp === run) catchingUp = null;
    }
  }

  async function resolveConflict(choice: ConflictChoice): Promise<boolean> {
    if (!heldConflict || !supportsCatchUp) return false;
    const snap = heldConflict;
    const latest = await db.readSince!(snap.baseRev);
    if (latest.rev !== snap.targetRev || latest.epoch !== snap.targetEpoch) {
      await catchUp();
      throw Error("另一窗口内容已更新，已重新比对，请再次确认");
    }

    const resolved = snap.remoteSnapshot
      ? rebaseAgainstSnapshot(
          snap.confirmedBase,
          snap.remoteSnapshot,
          snap.localTxs,
          {
            choice,
          },
        )
      : rebaseTransactions(snap.confirmedBase, snap.remoteOps, snap.localTxs, {
          choice,
        });

    const targetMap =
      snap.structural && choice === "local"
        ? new Map(snap.localRows.map((r) => [r.id, r]))
        : snap.structural && choice === "remote"
          ? resolved.remoteNodes
          : resolved.nodes;

    const changes = toNodeChanges(resolved.remoteNodes, targetMap);
    const ops = compileChangesToOps(
      changes.map(([id, b, a]) => [
        id,
        b ? toStoredNode(b) : undefined,
        a ? toStoredNode(a) : undefined,
      ]),
    );

    db.advanceRevision!(snap.targetRev, snap.targetEpoch);
    if (changes.length) {
      await db.commit(changes, "解决多窗口冲突", undefined, {
        ops,
        source: "local",
        allowStale: true,
      });
    }

    const { touchedIds, structural } = applyMapDiffToModel(targetMap);
    history.rebase(snap.remoteOps);
    const finishedTxs = snap.localTxs;
    publishConflict(null);
    for (const tx of finishedTxs) tx.resolve(true);
    if (touchedIds.size) {
      events.externalApplied?.({
        touchedIds,
        structural: structural || true,
        remoteOps: snap.remoteOps,
      });
    }
    if (changes.length) events.committed("local");
    return true;
  }

  function persist(
    changes: NodeChange[],
    label: string,
    ops?: Op[],
    inverseOps?: Op[],
  ): Promise<boolean> {
    remote.interrupt();
    if (failure) return Promise.resolve(false);
    const storedChanges: [
      string,
      StoredNode | undefined,
      StoredNode | undefined,
    ][] = changes.map(([id, b, a]) => [
      id,
      b ? toStoredNode(b) : undefined,
      a ? toStoredNode(a) : undefined,
    ]);
    const txOps = ops ?? compileChangesToOps(storedChanges);
    let txInverse = inverseOps;
    if (!txInverse) {
      const scratch = new Map<string, StoredNode>();
      for (const [id, b] of storedChanges) if (b) scratch.set(id, b);
      txInverse = applyOpsToMap(scratch, txOps);
    }
    let resolve!: (ok: boolean) => void;
    const promise = new Promise<boolean>((r) => {
      resolve = r;
    });
    const tx: PendingTx = {
      txId: crypto.randomUUID(),
      label,
      ops: txOps,
      inverseOps: txInverse,
      changes,
      resolve,
    };
    void commitPendingTx(tx, 0);
    return promise;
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
    if (queued && queued.group !== group) void flush();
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
    const { changes, ops, inverseOps } = model.changeWithOps(mutate);
    if (!changes.length) return;
    history.record({
      ...events.bookmark(),
      changes,
      ops,
      inverseOps,
      label,
      group,
    });
    if (heldConflict) {
      heldConflict.localTxs.push({
        txId: crypto.randomUUID(),
        label,
        ops,
        inverseOps,
        changes,
        resolve: () => {},
      });
      heldConflict.localRows = model.storedRows();
      reportStatus();
      return { saved: Promise.resolve(false) };
    }
    if (group && debounceMs > 0 && !failure)
      return { saved: enqueue(changes, label, group) };
    if (queued) void flush();
    return { saved: persist(changes, label, ops, inverseOps) };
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
    const { item, changes, ops, inverseOps } = result;
    const saved = persist(
      changes,
      (forward ? "重做" : "撤销") + item.label,
      ops,
      inverseOps,
    );
    return { item, changes, saved };
  }

  async function applyRemote(
    changes: NodeChange[],
    reset: Reset,
    previous?: Previous,
  ) {
    if (queued) await flush();
    if (failure) throw Error(failure);
    if (heldConflict) throw Error("请先处理本机多窗口冲突");
    pending++;
    reportStatus();
    try {
      await remote.commit(db, changes, reset, previous);
      if (changes.length) {
        const storedChanges: [
          string,
          StoredNode | undefined,
          StoredNode | undefined,
        ][] = changes.map(([id, b, a]) => [
          id,
          b ? toStoredNode(b) : undefined,
          a ? toStoredNode(a) : undefined,
        ]);
        const remoteOps = compileChangesToOps(storedChanges);
        model.applyOps(remoteOps);
        history.rebase(remoteOps);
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
    if (pending || queued || failure || heldConflict)
      throw Error("请等待本地保存完成");
    if (!(await persist(changes, "旧表升级 v1"))) throw Error(failure);
    model.apply(changes, 2);
    history.clear();
  }

  function endGroup() {
    history.endGroup();
    if (queued) void flush();
  }

  function endComposition() {
    if (deferredCatchUp) {
      deferredCatchUp = false;
      void catchUp();
    }
  }

  return {
    model,
    edit,
    deleteSubtrees,
    upgrade,
    restore,
    applyRemote,
    catchUp,
    resolveConflict,
    hasConflict: () => heldConflict !== null,
    getConflict: (): LocalConflictState | null =>
      heldConflict
        ? {
            targetRev: heldConflict.targetRev,
            targetEpoch: heldConflict.targetEpoch,
            conflicts: heldConflict.conflicts,
            structural: heldConflict.structural,
            localRows: heldConflict.localRows,
            remoteRows: heldConflict.remoteRows,
          }
        : null,
    flush,
    endGroup,
    endComposition,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    interrupt: remote.interrupt,
    reportFault,
  };
}
export type EditSession = ReturnType<typeof createEditSession>;
