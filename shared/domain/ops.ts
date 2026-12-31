import type {
  EditableFields,
  Op,
  OutlineNode,
  StoredNode,
  TextField,
} from "./outline.d.ts";
import { compareSibling, ranksBetween } from "./rank.ts";

export const EDITABLE_FIELD_KEYS = [
  "fold",
  "star",
  "bold",
  "task",
  "done",
  "lang",
  "kind",
  "table",
  "image",
  "property",
  "view",
] as const;

export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Strips derived memory-only fields (`c`) to produce a clean `StoredNode`.
 */
export function toStoredNode(node: OutlineNode | StoredNode): StoredNode {
  const out: StoredNode = {
    id: node.id,
    p: node.p,
    rank: node.rank ?? "",
    t: node.t,
  };
  if (node.note !== undefined) out.note = node.note;
  for (const key of EDITABLE_FIELD_KEYS) {
    const value = node[key];
    if (value !== undefined) {
      Object.defineProperty(out, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  }
  return out;
}

/**
 * Converts legacy v2 nodes (with `c[]`, without `rank`) or v3 nodes (with `rank`)
 * into canonical `StoredNode[]` with valid `rank` keys.
 */
export function normalizeStoredNodes(
  rows: (Partial<OutlineNode> & { id: string; p: string | null; t: string })[],
): StoredNode[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const ranks = new Map<string, string>();
  ranks.set("home", "");

  // Preserve explicit child order from legacy `c[]` when `rank` is missing.
  for (const row of rows) {
    if (Array.isArray(row.c) && row.c.length) {
      const missing = row.c.some((cid) => !byId.get(cid)?.rank);
      if (missing) {
        const assigned = ranksBetween(null, null, row.c.length);
        row.c.forEach((cid, index) => {
          const child = byId.get(cid);
          if (child && !child.rank) ranks.set(cid, assigned[index]);
        });
      }
    }
  }

  // Fallback for any non-root node still lacking a rank.
  const orphanBuckets = new Map<string, string[]>();
  for (const row of rows) {
    if (row.id === "home") continue;
    if (!row.rank && !ranks.has(row.id)) {
      const p = row.p ?? "home";
      let list = orphanBuckets.get(p);
      if (!list) {
        list = [];
        orphanBuckets.set(p, list);
      }
      list.push(row.id);
    }
  }
  for (const ids of orphanBuckets.values()) {
    const assigned = ranksBetween(null, null, ids.length);
    ids.forEach((id, i) => ranks.set(id, assigned[i]));
  }

  return rows.map((row) =>
    toStoredNode({
      ...row,
      rank: row.id === "home" ? "" : row.rank || ranks.get(row.id) || "V",
    } as StoredNode),
  );
}

/**
 * Computes a minimal UTF-16 splice diff between `before` and `after`,
 * keeping UTF-16 surrogate pairs intact.
 */
export function diffText(
  before: string,
  after: string,
): { pos: number; del: number; ins: string } | null {
  if (before === after) return null;
  let start = 0;
  const maxPrefix = Math.min(before.length, after.length);
  while (
    start < maxPrefix &&
    before.charCodeAt(start) === after.charCodeAt(start)
  ) {
    start++;
  }
  // Do not split a surrogate pair at the prefix boundary.
  if (
    start > 0 &&
    before.charCodeAt(start - 1) >= 0xd800 &&
    before.charCodeAt(start - 1) <= 0xdbff
  ) {
    start--;
  }
  let endB = before.length;
  let endA = after.length;
  while (
    endB > start &&
    endA > start &&
    before.charCodeAt(endB - 1) === after.charCodeAt(endA - 1)
  ) {
    endB--;
    endA--;
  }
  // Do not split a surrogate pair at the suffix boundary.
  if (
    endB < before.length &&
    before.charCodeAt(endB) >= 0xdc00 &&
    before.charCodeAt(endB) <= 0xdfff
  ) {
    endB++;
    endA++;
  }
  return {
    pos: start,
    del: endB - start,
    ins: after.slice(start, endA),
  };
}

export function applyTextSplice(
  text: string,
  pos: number,
  del: number,
  ins: string,
): string {
  if (pos < 0 || del < 0 || pos + del > text.length) {
    throw Error("文本操作范围无效");
  }
  return text.slice(0, pos) + ins + text.slice(pos + del);
}

export interface AppliedOp {
  inverse: Op;
  touchedId: string;
  structural: boolean;
}

/**
 * Applies one semantic `Op` to a `StoredNode` map and returns its exact inverse.
 */
export function applyOpToMap(
  nodes: Map<string, StoredNode>,
  op: Op,
): AppliedOp {
  switch (op.type) {
    case "create": {
      const node = toStoredNode(op.node);
      if (nodes.has(node.id)) throw Error("节点已存在: " + node.id);
      nodes.set(node.id, node);
      return {
        inverse: { type: "delete", id: node.id },
        touchedId: node.id,
        structural: true,
      };
    }
    case "delete": {
      const old = nodes.get(op.id);
      if (!old) throw Error("待删除节点不存在: " + op.id);
      nodes.delete(op.id);
      return {
        inverse: { type: "create", node: old },
        touchedId: op.id,
        structural: true,
      };
    }
    case "move": {
      const old = nodes.get(op.id);
      if (!old) throw Error("待移动节点不存在: " + op.id);
      if (old.p === null) throw Error("不能移动根节点");
      const next: StoredNode = { ...old, p: op.p, rank: op.rank };
      nodes.set(op.id, next);
      return {
        inverse: { type: "move", id: op.id, p: old.p, rank: old.rank },
        touchedId: op.id,
        structural: true,
      };
    }
    case "text": {
      const old = nodes.get(op.id);
      if (!old) throw Error("待编辑节点不存在: " + op.id);
      const current = old[op.field] ?? "";
      const hadField = old[op.field] !== undefined;
      const deleted = current.slice(op.pos, op.pos + op.del);
      const updated = applyTextSplice(current, op.pos, op.del, op.ins);
      const next: StoredNode = { ...old, [op.field]: updated };
      nodes.set(op.id, next);
      return {
        inverse:
          op.field === "note" && !hadField
            ? {
                type: "patch",
                id: op.id,
                fields: {
                  note: undefined,
                } as unknown as Partial<EditableFields>,
              }
            : {
                type: "text",
                id: op.id,
                field: op.field,
                pos: op.pos,
                del: op.ins.length,
                ins: deleted,
              },
        touchedId: op.id,
        structural: false,
      };
    }
    case "patch": {
      const old = nodes.get(op.id);
      if (!old) throw Error("待更新节点不存在: " + op.id);
      const next: StoredNode = { ...old };
      const oldFields: Record<string, unknown> = {};
      let structural = false;
      for (const [key, value] of Object.entries(op.fields)) {
        oldFields[key] = Reflect.get(old, key);
        if (
          key === "view" ||
          key === "property" ||
          key === "kind" ||
          key === "lang" ||
          key === "fold" ||
          key === "done"
        ) {
          structural = true;
        }
        if (value === undefined) {
          Reflect.deleteProperty(next, key);
        } else {
          Object.defineProperty(next, key, {
            value,
            enumerable: true,
            configurable: true,
            writable: true,
          });
        }
      }
      nodes.set(op.id, next);
      return {
        inverse: {
          type: "patch",
          id: op.id,
          fields: oldFields as Partial<EditableFields>,
        },
        touchedId: op.id,
        structural,
      };
    }
  }
}

export function applyOpsToMap(nodes: Map<string, StoredNode>, ops: Op[]): Op[] {
  const inverses: Op[] = [];
  for (const op of ops) {
    const applied = applyOpToMap(nodes, op);
    inverses.push(applied.inverse);
  }
  inverses.reverse();
  return inverses;
}

/**
 * Compiles a list of `[id, before, after]` node diffs into canonically ordered
 * semantic `Op[]` (creates parent-first, deletes child-first, field-level updates).
 */
export function compileChangesToOps(
  changes: [string, StoredNode | undefined, StoredNode | undefined][],
): Op[] {
  const created = new Map<string, StoredNode>();
  const deleted = new Map<string, StoredNode>();
  const updated: [StoredNode, StoredNode][] = [];

  for (const [id, rawBefore, rawAfter] of changes) {
    const before = rawBefore ? toStoredNode(rawBefore) : undefined;
    const after = rawAfter ? toStoredNode(rawAfter) : undefined;
    if (!before && after) created.set(id, after);
    else if (before && !after) deleted.set(id, before);
    else if (before && after && !sameValue(before, after))
      updated.push([before, after]);
  }

  const ops: Op[] = [];

  // 1. Creates in parent-before-child topological order.
  if (created.size) {
    const emitted = new Set<string>();
    const emitCreate = (node: StoredNode) => {
      if (emitted.has(node.id)) return;
      if (node.p && created.has(node.p)) emitCreate(created.get(node.p)!);
      emitted.add(node.id);
      ops.push({ type: "create", node });
    };
    const sortedCreates = [...created.values()].sort(compareSibling);
    for (const node of sortedCreates) emitCreate(node);
  }

  // 2. Updates: move, text diffs, and scalar/object field patches.
  for (const [before, after] of updated) {
    if (before.p !== after.p || before.rank !== after.rank) {
      if (after.p !== null) {
        ops.push({
          type: "move",
          id: after.id,
          p: after.p,
          rank: after.rank,
        });
      }
    }
    if (before.t !== after.t) {
      const diff = diffText(before.t, after.t);
      if (diff) ops.push({ type: "text", id: after.id, field: "t", ...diff });
    }
    const patchFields: Record<string, unknown> = {};
    if (before.note !== after.note) {
      if (before.note === undefined || after.note === undefined) {
        patchFields.note = after.note;
      } else {
        const diff = diffText(before.note, after.note);
        if (diff)
          ops.push({ type: "text", id: after.id, field: "note", ...diff });
      }
    }
    for (const key of EDITABLE_FIELD_KEYS) {
      if (!sameValue(before[key], after[key])) {
        patchFields[key] = after[key];
      }
    }
    if (Object.keys(patchFields).length) {
      ops.push({
        type: "patch",
        id: after.id,
        fields: patchFields as Partial<EditableFields>,
      });
    }
  }

  // 3. Deletes in child-before-parent topological order.
  if (deleted.size) {
    const childrenOfDeleted = new Map<string, string[]>();
    for (const node of deleted.values()) {
      if (node.p && deleted.has(node.p)) {
        let list = childrenOfDeleted.get(node.p);
        if (!list) {
          list = [];
          childrenOfDeleted.set(node.p, list);
        }
        list.push(node.id);
      }
    }
    const emitted = new Set<string>();
    const emitDelete = (id: string) => {
      if (emitted.has(id)) return;
      for (const cid of childrenOfDeleted.get(id) ?? []) emitDelete(cid);
      emitted.add(id);
      ops.push({ type: "delete", id });
    };
    for (const id of deleted.keys()) emitDelete(id);
  }

  return ops;
}

/**
 * Coalesces adjacent redundant ops in a pending queue (e.g. continuous typing
 * or repeated moves/patches on the same node) while preserving exact semantics.
 */
export function coalesceOps(ops: Op[]): Op[] {
  const out: Op[] = [];
  for (const op of ops) {
    const prev = out.at(-1);
    if (!prev) {
      out.push(op);
      continue;
    }
    if (
      prev.type === "create" &&
      op.type === "text" &&
      prev.node.id === op.id
    ) {
      const cur = prev.node[op.field] ?? "";
      out[out.length - 1] = {
        type: "create",
        node: {
          ...prev.node,
          [op.field]: applyTextSplice(cur, op.pos, op.del, op.ins),
        },
      };
      continue;
    }
    if (
      prev.type === "create" &&
      op.type === "patch" &&
      prev.node.id === op.id
    ) {
      const next: StoredNode = { ...prev.node };
      for (const [k, v] of Object.entries(op.fields)) {
        if (v === undefined) Reflect.deleteProperty(next, k);
        else
          Object.defineProperty(next, k, {
            value: v,
            enumerable: true,
            configurable: true,
            writable: true,
          });
      }
      out[out.length - 1] = { type: "create", node: next };
      continue;
    }
    if (prev.type === "move" && op.type === "move" && prev.id === op.id) {
      out[out.length - 1] = op;
      continue;
    }
    if (prev.type === "patch" && op.type === "patch" && prev.id === op.id) {
      out[out.length - 1] = {
        type: "patch",
        id: prev.id,
        fields: { ...prev.fields, ...op.fields },
      };
      continue;
    }
    if (
      prev.type === "text" &&
      op.type === "text" &&
      prev.id === op.id &&
      prev.field === op.field
    ) {
      // Adjacent append typing: `prev` inserted ending at `op.pos` with `op.del === 0`.
      if (op.del === 0 && op.pos === prev.pos + prev.ins.length) {
        out[out.length - 1] = {
          ...prev,
          ins: prev.ins + op.ins,
        };
        continue;
      }
      // Adjacent backspace inside newly inserted range.
      if (
        op.ins === "" &&
        op.pos >= prev.pos &&
        op.pos + op.del <= prev.pos + prev.ins.length
      ) {
        const rel = op.pos - prev.pos;
        const ins = prev.ins.slice(0, rel) + prev.ins.slice(rel + op.del);
        if (prev.del === 0 && ins === "") {
          out.pop();
        } else {
          out[out.length - 1] = { ...prev, ins };
        }
        continue;
      }
    }
    out.push(op);
  }
  return out;
}

export function opTouchedId(op: Op): string {
  return op.type === "create" ? op.node.id : op.id;
}

export function isTextOp(
  op: Op,
): op is Extract<Op, { type: "text"; field: TextField }> {
  return op.type === "text";
}
