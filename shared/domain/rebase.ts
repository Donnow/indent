import type {
  EditableFields,
  Op,
  StoredNode,
  TableGrid,
  TextField,
  TxBatch,
} from "./outline.d.ts";
import {
  applyOpToMap,
  applyOpsToMap,
  applyTextSplice,
  coalesceOps,
  compileChangesToOps,
  sameValue,
  toStoredNode,
} from "./ops.ts";
import { rankBetween } from "./rank.ts";

export type ConflictKind =
  | "text"
  | "field"
  | "table"
  | "view"
  | "property"
  | "delete_edit"
  | "move"
  | "cycle";

export type ConflictChoice = "local" | "remote" | "both";

export interface RebaseConflict {
  id: string;
  kind: ConflictKind;
  field?: string;
  local: StoredNode | null;
  remote: StoredNode | null;
  reason: string;
}

export interface RebasedTx {
  txId: string;
  label: string;
  ops: Op[];
}

export interface RebaseResult {
  /** Authoritative state after applying `remoteOps` only. */
  remoteNodes: Map<string, StoredNode>;
  /** Final state after applying `remoteOps` + rebased `localTxs`. */
  nodes: Map<string, StoredNode>;
  /** Rebased local transactions ready to commit on top of `remoteNodes`. */
  rebasedTxs: RebasedTx[];
  /** Unresolved conflicts (empty when automatically merged or resolved). */
  conflicts: RebaseConflict[];
  /** True if conflicts require whole-tree review (e.g. unresolvable cycle). */
  structural: boolean;
  /** IDs whose effective value changed relative to local pre-rebase state. */
  touchedIds: Set<string>;
}

type TextOp = Extract<Op, { type: "text" }>;

const TABLE_CONFLICT = Symbol("table_conflict");

function pickValue<T>(base: T, local: T, remote: T): T | typeof TABLE_CONFLICT {
  if (sameValue(local, remote) || sameValue(remote, base)) return local;
  if (sameValue(local, base)) return remote;
  return TABLE_CONFLICT;
}

function movedRows(before: string[][], after: string[][]): boolean {
  const removed = new Set<string>();
  const added = new Set<string>();
  for (let i = 0; i < before.length; i++) {
    const a = JSON.stringify(before[i]);
    const b = JSON.stringify(after[i]);
    if (a !== b) {
      removed.add(a);
      added.add(b);
    }
  }
  return [...added].some((key) => removed.has(key));
}

function columnsOf(cells: string[][]): string[][] {
  return cells[0].map((_, j) => cells.map((row) => row[j]));
}

function mergeTableGrid(
  base: TableGrid | undefined,
  local: TableGrid | undefined,
  remote: TableGrid | undefined,
): TableGrid | typeof TABLE_CONFLICT {
  if (
    !base ||
    !local ||
    !remote ||
    [local, remote].some(
      (g) =>
        g.layout !== base.layout ||
        g.cells.length !== base.cells.length ||
        g.widths.length !== base.widths.length,
    )
  )
    return TABLE_CONFLICT;
  if (base.layout === undefined) {
    const cols = columnsOf(base.cells);
    for (const g of [local, remote]) {
      if (movedRows(base.cells, g.cells) || movedRows(cols, columnsOf(g.cells)))
        return TABLE_CONFLICT;
    }
  }
  const out: Partial<TableGrid> =
    base.layout === undefined ? {} : { layout: base.layout };
  for (const key of ["header", "align", "widths"] as const) {
    const picked = pickValue(base[key], local[key], remote[key]);
    if (picked === TABLE_CONFLICT) return TABLE_CONFLICT;
    Reflect.set(out, key, picked);
  }
  const cells = base.cells.map((row, i) =>
    row.map((v, j) => pickValue(v, local.cells[i][j], remote.cells[i][j])),
  );
  if (cells.some((row) => row.includes(TABLE_CONFLICT))) return TABLE_CONFLICT;
  out.cells = cells as string[][];
  return out as TableGrid;
}

/**
 * Transforms a single local text splice against one authoritative remote text
 * splice applied to the same `(id, field)`. Returns `null` on overlap or
 * concurrent same-position insertion.
 */
export function transformTextOp(local: TextOp, remote: TextOp): TextOp | null {
  const lStart = local.pos;
  const lEnd = local.pos + local.del;
  const rStart = remote.pos;
  const rEnd = remote.pos + remote.del;
  const delta = remote.ins.length - remote.del;

  // Same-point concurrent insertion is ambiguous and must be surfaced as conflict.
  if (lStart === rStart && local.del === 0 && remote.del === 0) return null;

  // Remote is strictly before local.
  if (rEnd <= lStart && !(rStart === lStart && remote.del === 0)) {
    return { ...local, pos: lStart + delta };
  }
  // Local is strictly before remote.
  if (lEnd <= rStart && !(lStart === rStart && local.del === 0)) {
    return local;
  }
  return null;
}

function createsCycle(
  nodes: Map<string, StoredNode>,
  movingId: string,
  targetParentId: string,
): boolean {
  for (
    let cur: StoredNode | undefined = nodes.get(targetParentId);
    cur;
    cur = cur.p ? nodes.get(cur.p) : undefined
  ) {
    if (cur.id === movingId) return true;
  }
  return false;
}

function hasDuplicateProperty(
  nodes: Map<string, StoredNode>,
  parentId: string,
  candidateId: string,
  prop: { id: string; name: string },
): boolean {
  for (const node of nodes.values()) {
    if (node.p !== parentId || node.id === candidateId || !node.property)
      continue;
    if (node.property.id === prop.id || node.property.name === prop.name)
      return true;
  }
  return false;
}

function lastChildRank(
  nodes: Map<string, StoredNode>,
  parentId: string,
): string | null {
  let max: string | null = null;
  for (const node of nodes.values()) {
    if (node.p === parentId && (max === null || node.rank > max)) {
      max = node.rank;
    }
  }
  return max;
}

function asPropertyText(node: StoredNode): string {
  return node.property ? node.property.name + "：" + node.t : node.t;
}

function makeConflictCopy(
  nodes: Map<string, StoredNode>,
  source: StoredNode,
  prefix: string,
): StoredNode {
  const id = crypto.randomUUID();
  const rank = rankBetween(lastChildRank(nodes, "home"), null);
  const copy: StoredNode = {
    ...toStoredNode(source),
    id,
    p: "home",
    rank,
    star: false,
    done: false,
    note: [prefix, source.note].filter(Boolean).join("\n"),
  };
  if (copy.property) {
    copy.t = asPropertyText(copy);
    delete copy.property;
  }
  if (copy.view) delete copy.view;
  return copy;
}

/**
 * WorkFlowy-style rebase engine shared by same-machine multi-window catch-up
 * and multi-device cloud sync.
 *
 * Given `confirmed` (common ancestor snapshot), authoritative `remoteOps`, and
 * unconfirmed `localTxs`, computes the authoritative state, rebases non-conflicting
 * local ops, and isolates conflicts without silently discarding either side.
 */
export function rebaseTransactions(
  confirmed: Map<string, StoredNode>,
  remoteOps: Op[],
  localTxs: TxBatch[],
  options: { choice?: ConflictChoice } = {},
): RebaseResult {
  const choice = options.choice;

  // Build local-only end state (for conflict display and diff calculation).
  const localNodes = new Map<string, StoredNode>();
  for (const [id, node] of confirmed) localNodes.set(id, toStoredNode(node));
  for (const tx of localTxs) {
    for (const op of tx.ops) {
      applyOpToMap(localNodes, op);
    }
  }

  // Build authoritative remote state while indexing remote effects.
  const remoteNodes = new Map<string, StoredNode>();
  for (const [id, node] of confirmed) remoteNodes.set(id, toStoredNode(node));

  const remoteDeleted = new Set<string>();
  const remoteTouched = new Set<string>();
  const remoteMoved = new Set<string>();
  const remoteTextOps = new Map<string, TextOp[]>();
  const remotePatchedFields = new Map<string, Set<string>>();
  const remoteAddedUnder = new Set<string>();

  for (const op of remoteOps) {
    applyOpToMap(remoteNodes, op);
    switch (op.type) {
      case "create":
        remoteTouched.add(op.node.id);
        if (op.node.p) remoteAddedUnder.add(op.node.p);
        break;
      case "delete":
        remoteDeleted.add(op.id);
        remoteTouched.add(op.id);
        break;
      case "move":
        remoteMoved.add(op.id);
        remoteTouched.add(op.id);
        remoteAddedUnder.add(op.p);
        break;
      case "text": {
        remoteTouched.add(op.id);
        const key = `${op.id}:${op.field}`;
        let list = remoteTextOps.get(key);
        if (!list) {
          list = [];
          remoteTextOps.set(key, list);
        }
        list.push(op);
        break;
      }
      case "patch": {
        remoteTouched.add(op.id);
        let set = remotePatchedFields.get(op.id);
        if (!set) {
          set = new Set();
          remotePatchedFields.set(op.id, set);
        }
        for (const k of Object.keys(op.fields)) set.add(k);
        break;
      }
    }
  }

  // Rebase local transactions on top of `remoteNodes`.
  const working = new Map<string, StoredNode>();
  for (const [id, node] of remoteNodes) working.set(id, toStoredNode(node));

  const rebasedTxs: RebasedTx[] = [];
  const conflicts: RebaseConflict[] = [];
  const conflictKeys = new Set<string>();
  const recoveredAncestors = new Map<string, string>();

  function recordConflict(item: RebaseConflict) {
    const key = `${item.id}:${item.kind}:${item.field ?? ""}`;
    if (!conflictKeys.has(key)) {
      conflictKeys.add(key);
      conflicts.push(item);
    }
  }

  for (const tx of localTxs) {
    const outOps: Op[] = [];

    for (const op of tx.ops) {
      if (op.type === "create") {
        const node = toStoredNode(op.node);
        const targetParent = node.p
          ? (recoveredAncestors.get(node.p) ?? node.p)
          : null;
        if (targetParent && !working.has(targetParent)) {
          if (choice === "remote") continue;
          if (choice === "both" || choice === "local") {
            const rescued = makeConflictCopy(
              working,
              node,
              "冲突保留 · 原父节点已被删除",
            );
            // Keep original ID if unoccupied so child creates can reattach.
            const restored: StoredNode = working.has(node.id)
              ? rescued
              : { ...rescued, id: node.id };
            recoveredAncestors.set(node.id, restored.id);
            const createOp: Op = { type: "create", node: restored };
            applyOpToMap(working, createOp);
            outOps.push(createOp);
            continue;
          }
          recordConflict({
            id: node.id,
            kind: "delete_edit",
            local: localNodes.get(node.id) ?? node,
            remote: null,
            reason: "父节点已被另一端删除",
          });
          continue;
        }
        const adjusted =
          targetParent !== node.p ? { ...node, p: targetParent } : node;
        if (
          adjusted.p &&
          adjusted.property &&
          hasDuplicateProperty(
            working,
            adjusted.p,
            adjusted.id,
            adjusted.property,
          )
        ) {
          if (choice === "remote") continue;
          if (choice === "both") {
            const copy = makeConflictCopy(
              working,
              adjusted,
              "同步冲突 · 同名属性副本",
            );
            const createOp: Op = { type: "create", node: copy };
            applyOpToMap(working, createOp);
            outOps.push(createOp);
            continue;
          }
          if (choice === "local") {
            // Demote conflicting remote property node to plain text so local wins cleanly.
            for (const existing of working.values()) {
              if (
                existing.p === adjusted.p &&
                existing.property &&
                (existing.property.name === adjusted.property.name ||
                  existing.property.id === adjusted.property.id)
              ) {
                const demote: Op = {
                  type: "patch",
                  id: existing.id,
                  fields: { property: undefined },
                };
                const textOp: Op = {
                  type: "text",
                  id: existing.id,
                  field: "t",
                  pos: 0,
                  del: 0,
                  ins: existing.property.name + "：",
                };
                applyOpToMap(working, textOp);
                applyOpToMap(working, demote);
                outOps.push(textOp, demote);
              }
            }
            const createOp: Op = { type: "create", node: adjusted };
            applyOpToMap(working, createOp);
            outOps.push(createOp);
            continue;
          }
          recordConflict({
            id: adjusted.id,
            kind: "property",
            field: "property",
            local: localNodes.get(adjusted.id) ?? adjusted,
            remote: working.get(adjusted.p) ?? null,
            reason: "同一记录并发创建了同名属性",
          });
          continue;
        }
        const createOp: Op = { type: "create", node: adjusted };
        applyOpToMap(working, createOp);
        outOps.push(createOp);
        continue;
      }

      if (op.type === "delete") {
        const cur = working.get(op.id);
        if (!cur) continue; // Already deleted remotely (idempotent).
        const hasSurvivingChildren = [...working.values()].some(
          (n) => n.p === op.id,
        );
        const modifiedRemotely =
          remoteTouched.has(op.id) ||
          remoteAddedUnder.has(op.id) ||
          hasSurvivingChildren;
        if (modifiedRemotely) {
          if (choice === "remote" || choice === "both") continue;
          if (choice === "local") {
            // Delete the node and any remote descendants created under it.
            const toRemove = new Set<string>();
            const stack = [op.id];
            while (stack.length) {
              const id = stack.pop()!;
              if (toRemove.has(id) || !working.has(id)) continue;
              toRemove.add(id);
              for (const n of working.values()) {
                if (n.p === id) stack.push(n.id);
              }
            }
            const changes: [string, StoredNode | undefined, undefined][] = [
              ...toRemove,
            ].map((id): [string, StoredNode | undefined, undefined] => [
              id,
              working.get(id),
              undefined,
            ]);
            const delOps = compileChangesToOps(changes);
            for (const d of delOps) {
              applyOpToMap(working, d);
              outOps.push(d);
            }
            continue;
          }
          recordConflict({
            id: op.id,
            kind: "delete_edit",
            local: null,
            remote: cur,
            reason: "该节点已被另一端修改或新增子项",
          });
          continue;
        }
        applyOpToMap(working, op);
        outOps.push(op);
        continue;
      }

      if (op.type === "move") {
        const cur = working.get(op.id);
        const targetParent = recoveredAncestors.get(op.p) ?? op.p;
        if (!cur || !working.has(targetParent)) {
          if (choice === "remote") continue;
          if (choice === "both" || choice === "local") {
            if (!cur) {
              const localVersion = localNodes.get(op.id);
              if (localVersion) {
                const rescued = makeConflictCopy(
                  working,
                  localVersion,
                  "冲突保留 · 另一端已删除",
                );
                const createOp: Op = { type: "create", node: rescued };
                applyOpToMap(working, createOp);
                outOps.push(createOp);
              }
            } else {
              const rank = rankBetween(lastChildRank(working, "home"), null);
              const moveOp: Op = { type: "move", id: op.id, p: "home", rank };
              applyOpToMap(working, moveOp);
              outOps.push(moveOp);
            }
            continue;
          }
          recordConflict({
            id: op.id,
            kind: "delete_edit",
            local: localNodes.get(op.id) ?? null,
            remote: cur ?? null,
            reason: "移动目标或节点已被另一端删除",
          });
          continue;
        }
        if (createsCycle(working, op.id, targetParent)) {
          if (choice === "remote") continue;
          recordConflict({
            id: op.id,
            kind: "cycle",
            field: "p",
            local: localNodes.get(op.id) ?? null,
            remote: cur,
            reason: "并发移动会产生父子循环",
          });
          continue;
        }
        if (
          remoteMoved.has(op.id) &&
          (cur.p !== targetParent || cur.rank !== op.rank)
        ) {
          if (choice === "remote") continue;
          if (choice === "local" || choice === "both") {
            const moveOp: Op = {
              type: "move",
              id: op.id,
              p: targetParent,
              rank: op.rank,
            };
            applyOpToMap(working, moveOp);
            outOps.push(moveOp);
            continue;
          }
          recordConflict({
            id: op.id,
            kind: "move",
            field: "p",
            local: localNodes.get(op.id) ?? null,
            remote: cur,
            reason: "两端同时移动了同一节点",
          });
          continue;
        }
        const moveOp: Op = {
          type: "move",
          id: op.id,
          p: targetParent,
          rank: op.rank,
        };
        applyOpToMap(working, moveOp);
        outOps.push(moveOp);
        continue;
      }

      if (op.type === "text") {
        const cur = working.get(op.id);
        if (!cur) {
          if (choice === "remote") continue;
          const localVersion = localNodes.get(op.id);
          if ((choice === "both" || choice === "local") && localVersion) {
            const rescued = makeConflictCopy(
              working,
              localVersion,
              "冲突保留 · 另一端已删除",
            );
            const restored: StoredNode = working.has(localVersion.id)
              ? rescued
              : { ...rescued, id: localVersion.id };
            recoveredAncestors.set(localVersion.id, restored.id);
            const createOp: Op = { type: "create", node: restored };
            applyOpToMap(working, createOp);
            outOps.push(createOp);
            continue;
          }
          recordConflict({
            id: op.id,
            kind: "delete_edit",
            field: op.field,
            local: localVersion ?? null,
            remote: null,
            reason: "编辑中的节点已被另一端删除",
          });
          continue;
        }
        const rOps = remoteTextOps.get(`${op.id}:${op.field}`) ?? [];
        let transformed: TextOp | null = op;
        for (const rOp of rOps) {
          transformed = transformTextOp(transformed, rOp);
          if (!transformed) break;
        }
        if (transformed) {
          // Guard against out-of-range if note was deleted/recreated remotely.
          const currentText = cur[op.field] ?? "";
          if (transformed.pos + transformed.del <= currentText.length) {
            applyOpToMap(working, transformed);
            outOps.push(transformed);
            continue;
          }
        }
        // Text overlap conflict.
        const localNode = localNodes.get(op.id) ?? cur;
        if (choice === "remote") continue;
        if (choice === "local" || choice === "both") {
          if (choice === "both") {
            const copy = makeConflictCopy(working, cur, "同步冲突 · 远端副本");
            const createOp: Op = { type: "create", node: copy };
            applyOpToMap(working, createOp);
            outOps.push(createOp);
          }
          const curText = cur[op.field] ?? "";
          const targetText = localNode[op.field] ?? "";
          if (curText !== targetText) {
            const replaceOp: Op = {
              type: "text",
              id: op.id,
              field: op.field,
              pos: 0,
              del: curText.length,
              ins: targetText,
            };
            applyOpToMap(working, replaceOp);
            outOps.push(replaceOp);
          }
          continue;
        }
        recordConflict({
          id: op.id,
          kind: "text",
          field: op.field,
          local: localNode,
          remote: cur,
          reason: "同一段文本发生了重叠修改",
        });
        continue;
      }

      if (op.type === "patch") {
        const cur = working.get(op.id);
        if (!cur) {
          if (choice === "remote") continue;
          const localVersion = localNodes.get(op.id);
          if ((choice === "both" || choice === "local") && localVersion) {
            const rescued = makeConflictCopy(
              working,
              localVersion,
              "冲突保留 · 另一端已删除",
            );
            const restored: StoredNode = working.has(localVersion.id)
              ? rescued
              : { ...rescued, id: localVersion.id };
            recoveredAncestors.set(localVersion.id, restored.id);
            const createOp: Op = { type: "create", node: restored };
            applyOpToMap(working, createOp);
            outOps.push(createOp);
            continue;
          }
          recordConflict({
            id: op.id,
            kind: "delete_edit",
            local: localVersion ?? null,
            remote: null,
            reason: "修改的节点已被另一端删除",
          });
          continue;
        }
        const rFields = remotePatchedFields.get(op.id);
        const safeFields: Record<string, unknown> = {};
        const baseNode = confirmed.get(op.id);
        const localNode = localNodes.get(op.id) ?? cur;

        for (const [key, value] of Object.entries(op.fields)) {
          if (key === "fold") {
            safeFields[key] = value;
            continue;
          }
          const remoteValue = Reflect.get(cur, key);
          if (!rFields?.has(key) || sameValue(value, remoteValue)) {
            if (
              key === "property" &&
              value &&
              cur.p &&
              hasDuplicateProperty(
                working,
                cur.p,
                cur.id,
                value as { id: string; name: string },
              )
            ) {
              if (choice === "remote") continue;
              if (choice === "both") {
                const copy = makeConflictCopy(
                  working,
                  localNode,
                  "同步冲突 · 属性副本",
                );
                const createOp: Op = { type: "create", node: copy };
                applyOpToMap(working, createOp);
                outOps.push(createOp);
                continue;
              }
              if (choice !== "local") {
                recordConflict({
                  id: op.id,
                  kind: "property",
                  field: "property",
                  local: localNode,
                  remote: cur,
                  reason: "同一记录出现同名属性",
                });
                continue;
              }
            }
            safeFields[key] = value;
            continue;
          }
          if (key === "table") {
            const merged = mergeTableGrid(
              baseNode?.table,
              value as TableGrid | undefined,
              cur.table,
            );
            if (merged !== TABLE_CONFLICT) {
              safeFields.table = merged;
              continue;
            }
          }
          if (choice === "remote") continue;
          if (choice === "local" || choice === "both") {
            if (choice === "both" && ["note", "table", "image"].includes(key)) {
              const copy = makeConflictCopy(
                working,
                cur,
                "同步冲突 · 远端副本",
              );
              const createOp: Op = { type: "create", node: copy };
              applyOpToMap(working, createOp);
              outOps.push(createOp);
            }
            safeFields[key] = value;
            continue;
          }
          const kind: ConflictKind =
            key === "table"
              ? "table"
              : key === "view"
                ? "view"
                : key === "property"
                  ? "property"
                  : "field";
          recordConflict({
            id: op.id,
            kind,
            field: key,
            local: localNode,
            remote: cur,
            reason:
              key === "view"
                ? "两端同时修改了视图配置"
                : key === "table"
                  ? "两端修改了同一表格单元格或结构"
                  : "两端同时修改了同一字段",
          });
        }
        if (Object.keys(safeFields).length) {
          const patchOp: Op = {
            type: "patch",
            id: op.id,
            fields: safeFields as Partial<EditableFields>,
          };
          applyOpToMap(working, patchOp);
          outOps.push(patchOp);
        }
      }
    }

    const compacted = coalesceOps(outOps);
    if (compacted.length) {
      rebasedTxs.push({ txId: tx.txId, label: tx.label, ops: compacted });
    }
  }

  const structural = conflicts.some(
    (c) => c.kind === "cycle" || c.kind === "view",
  );

  // Compute net visual delta between local pre-rebase state and final state.
  const touchedIds = new Set<string>();
  const allIds = new Set([...localNodes.keys(), ...working.keys()]);
  for (const id of allIds) {
    if (!sameValue(localNodes.get(id), working.get(id))) touchedIds.add(id);
  }

  return {
    remoteNodes,
    nodes: working,
    rebasedTxs,
    conflicts,
    structural,
    touchedIds,
  };
}

/**
 * Snapshot fallback rebase when the remote/local oplog window has been compacted.
 */
export function rebaseAgainstSnapshot(
  confirmed: Map<string, StoredNode>,
  remoteSnapshot: Map<string, StoredNode>,
  localTxs: TxBatch[],
  options: { choice?: ConflictChoice } = {},
): RebaseResult {
  const diffChanges: [
    string,
    StoredNode | undefined,
    StoredNode | undefined,
  ][] = [];
  const ids = new Set([...confirmed.keys(), ...remoteSnapshot.keys()]);
  for (const id of ids) {
    const a = confirmed.get(id);
    const b = remoteSnapshot.get(id);
    if (!sameValue(a, b)) diffChanges.push([id, a, b]);
  }
  const remoteOps = compileChangesToOps(diffChanges);
  return rebaseTransactions(confirmed, remoteOps, localTxs, options);
}

export interface ScopedHistoryFrame {
  ops: Op[];
  inverseOps: Op[];
  label: string;
  group: string;
  current: string;
  focus?: string;
  field?: string;
  pos?: number;
}

/**
 * Maintains a window-local undo/redo stack when external `remoteOps` arrive.
 * Frames on disjoint nodes or disjoint fields remain intact; non-overlapping
 * text frames shift their offsets; only frames whose modified field was
 * overwritten or deleted by another window are invalidated.
 */
export function rebaseHistoryStack<T extends ScopedHistoryFrame>(
  stack: T[],
  remoteOps: Op[],
): T[] {
  if (!stack.length || !remoteOps.length) return stack;

  const remoteDeleted = new Set<string>();
  const remoteMoved = new Set<string>();
  const remotePatched = new Map<string, Set<string>>();
  const remoteTexts = new Map<string, TextOp[]>();

  for (const op of remoteOps) {
    if (op.type === "delete") remoteDeleted.add(op.id);
    else if (op.type === "move") remoteMoved.add(op.id);
    else if (op.type === "patch") {
      let set = remotePatched.get(op.id);
      if (!set) {
        set = new Set();
        remotePatched.set(op.id, set);
      }
      for (const k of Object.keys(op.fields)) set.add(k);
    } else if (op.type === "text") {
      const key = `${op.id}:${op.field}`;
      let list = remoteTexts.get(key);
      if (!list) {
        list = [];
        remoteTexts.set(key, list);
      }
      list.push(op);
    }
  }

  const kept: T[] = [];
  for (const frame of stack) {
    let valid = true;
    const nextInverse: Op[] = [];
    const nextOps: Op[] = [];

    for (const inv of frame.inverseOps) {
      if (inv.type === "create") {
        // Re-creating a deleted node is invalid if its parent was deleted remotely.
        if (inv.node.p && remoteDeleted.has(inv.node.p)) {
          valid = false;
          break;
        }
        nextInverse.push(inv);
      } else if (inv.type === "delete") {
        // Undoing a local creation is unsafe if another window modified or added under it.
        if (
          remoteDeleted.has(inv.id) ||
          remoteMoved.has(inv.id) ||
          remotePatched.has(inv.id) ||
          remoteTexts.has(`${inv.id}:t`) ||
          remoteTexts.has(`${inv.id}:note`) ||
          remoteOps.some(
            (r) =>
              (r.type === "create" && r.node.p === inv.id) ||
              (r.type === "move" && r.p === inv.id),
          )
        ) {
          valid = false;
          break;
        }
        nextInverse.push(inv);
      } else if (inv.type === "move") {
        if (
          remoteDeleted.has(inv.id) ||
          remoteDeleted.has(inv.p) ||
          remoteMoved.has(inv.id)
        ) {
          valid = false;
          break;
        }
        nextInverse.push(inv);
      } else if (inv.type === "patch") {
        if (remoteDeleted.has(inv.id)) {
          valid = false;
          break;
        }
        const rSet = remotePatched.get(inv.id);
        if (rSet && Object.keys(inv.fields).some((k) => rSet.has(k))) {
          valid = false;
          break;
        }
        nextInverse.push(inv);
      } else if (inv.type === "text") {
        if (remoteDeleted.has(inv.id)) {
          valid = false;
          break;
        }
        const rOps = remoteTexts.get(`${inv.id}:${inv.field}`) ?? [];
        let shifted: TextOp | null = inv;
        for (const rOp of rOps) {
          shifted = transformTextOp(shifted, rOp);
          if (!shifted) break;
        }
        if (!shifted) {
          valid = false;
          break;
        }
        nextInverse.push(shifted);
      }
    }

    if (!valid) continue;

    for (const fwd of frame.ops) {
      if (fwd.type === "text") {
        const rOps = remoteTexts.get(`${fwd.id}:${fwd.field}`) ?? [];
        let shifted: TextOp | null = fwd;
        for (const rOp of rOps) {
          shifted = transformTextOp(shifted, rOp);
          if (!shifted) break;
        }
        if (!shifted) {
          valid = false;
          break;
        }
        nextOps.push(shifted);
      } else {
        nextOps.push(fwd);
      }
    }

    if (valid) {
      kept.push({ ...frame, ops: nextOps, inverseOps: nextInverse });
    }
  }
  return kept;
}

export { applyOpsToMap, applyTextSplice };
export type { TextField };
