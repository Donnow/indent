import { validView, asText, bindRecord } from "./node-table.ts";
import { validGrid } from "./table-data.js";
import type { OutlineNode, NodeChange, Op, StoredNode } from "./outline.d.ts";
import { applyOpToMap, compileChangesToOps, toStoredNode } from "./ops.ts";
import {
  compareSibling,
  isValidRank,
  rankBetween,
  ranksBetween,
} from "./rank.ts";

type LegacyNode = Omit<OutlineNode, "c" | "p" | "rank"> & {
  c: LegacyNode[];
};

export interface Transaction {
  put(id: string, x?: OutlineNode | StoredNode): void;
  patch(id: string, props: Partial<OutlineNode>): void;
  splice(parent: string, start: number, count: number, ids?: string[]): void;
  detach(id: string): void;
  move(ids: string[], parentId: string, beforeId?: string): void;
  removeSubtrees(ids: string[]): string | undefined;
  insert(
    parent: string,
    index: number,
    rows: (OutlineNode | StoredNode)[],
  ): void;
}

export const make = (
  t = "",
  props: Partial<OutlineNode> = {},
): OutlineNode => ({
  id: crypto.randomUUID(),
  p: null,
  t,
  c: [],
  ...props,
});

export function migrate(root: LegacyNode): OutlineNode[] {
  const rows: OutlineNode[] = [];
  const stack: [LegacyNode, string | null, string][] = [[root, null, ""]];
  while (stack.length) {
    const [x, p, rank] = stack.pop()!;
    const childRanks = ranksBetween(null, null, x.c.length);
    rows.push({ ...x, p, rank, c: x.c.map((a) => a.id) });
    for (let i = x.c.length - 1; i >= 0; i--) {
      stack.push([x.c[i], x.id, childRanks[i]]);
    }
  }
  return rows;
}

function validateNode(id: string, x: Partial<OutlineNode>) {
  if (
    !x ||
    typeof id !== "string" ||
    !id ||
    x.id !== id ||
    (id === "home"
      ? x.p !== null
      : typeof x.p !== "string" || !x.p || x.p === id) ||
    (x.c !== undefined && !Array.isArray(x.c)) ||
    (x.rank !== undefined && !isValidRank(x.rank, id === "home")) ||
    typeof x.t !== "string" ||
    (x.kind != null &&
      !["table", "image", "quote", "math", "divider"].includes(x.kind)) ||
    (x.view !== undefined && !validView(x.view)) ||
    (x.property !== undefined &&
      (!x.property ||
        typeof x.property.id !== "string" ||
        !x.property.id ||
        x.property.id === "title" ||
        typeof x.property.name !== "string" ||
        !x.property.name.trim())) ||
    (x.kind === "table" && !validGrid(x.table)) ||
    (x.kind === "image" &&
      (typeof x.image !== "string" ||
        !/^data:image\/(png|jpe?g|gif|webp|avif);base64,[a-z\d+/=]+$/i.test(
          x.image,
        ))) ||
    (x.note != null && typeof x.note !== "string") ||
    (x.lang != null && typeof x.lang !== "string")
  )
    throw Error("节点格式或父子关系异常");
}

/**
 * Validates either v3 `(p, rank)` nodes or legacy v2 `(p, c[])` nodes.
 * Returns normalized `OutlineNode[]` with valid `rank` keys and derived sorted `c[]`.
 */
export function validate(rows: unknown[]): OutlineNode[] {
  const input = rows as Partial<OutlineNode>[];
  const map = new Map<string, Partial<OutlineNode>>();
  for (const x of input) {
    if (!x || typeof x !== "object" || typeof x.id !== "string" || !x.id)
      throw Error("节点格式或父子关系异常");
    if (map.has(x.id)) throw Error("节点编号重复");
    validateNode(x.id, x);
    map.set(x.id, x);
  }
  const home = map.get("home");
  if (!home) throw Error("节点格式或父子关系异常");

  // Group by parent pointer and verify explicit legacy `c[]` when present.
  const byParent = new Map<string, Partial<OutlineNode>[]>();
  for (const x of map.values()) {
    if (x.id === "home") continue;
    const parent = map.get(x.p!);
    if (!parent) throw Error("节点格式或父子关系异常");
    let list = byParent.get(x.p!);
    if (!list) {
      list = [];
      byParent.set(x.p!, list);
    }
    list.push(x);
  }

  // Assign deterministic ranks without mutating caller-owned input objects.
  const normalized = new Map<string, OutlineNode>();
  const childIdsByParent = new Map<string, string[]>();
  const derivedRanks = new Map<string, string>();

  for (const x of map.values()) {
    const id = x.id!;
    const actualChildren = byParent.get(id) ?? [];
    if (Array.isArray(x.c)) {
      if (x.c.length !== actualChildren.length)
        throw Error("节点格式或父子关系异常");
      const seen = new Set<string>();
      for (const cid of x.c) {
        if (seen.has(cid)) throw Error("节点格式或父子关系异常");
        seen.add(cid);
        const child = map.get(cid);
        if (!child || child.p !== id) throw Error("节点格式或父子关系异常");
      }
      // If any child lacks rank, derive ranks from legacy `c[]` order.
      const missingRank = x.c.some(
        (cid) => !map.get(cid)?.rank && !derivedRanks.has(cid),
      );
      if (missingRank) {
        const assigned = ranksBetween(null, null, x.c.length);
        x.c.forEach((cid, i) => {
          const child = map.get(cid)!;
          if (!child.rank && !derivedRanks.has(cid))
            derivedRanks.set(cid, assigned[i]);
        });
      }
      childIdsByParent.set(id, x.c.slice());
    } else {
      // Pure v3 `(p, rank)` input: require every non-root child to have a valid rank.
      for (const child of actualChildren) {
        if (!isValidRank(child.rank, false))
          throw Error("节点格式或父子关系异常");
      }
      actualChildren.sort((a, b) =>
        compareSibling(
          { rank: a.rank!, id: a.id! },
          { rank: b.rank!, id: b.id! },
        ),
      );
      childIdsByParent.set(
        id,
        actualChildren.map((child) => child.id!),
      );
    }
  }

  // DFS from home: detect cycles, orphans, and duplicate property names/IDs.
  const visited = new Set<string>();
  const stack: [string, string | null][] = [["home", null]];
  while (stack.length) {
    const [id, expectedParent] = stack.pop()!;
    if (visited.has(id)) throw Error("节点格式或父子关系异常");
    const raw = map.get(id);
    if (!raw || raw.p !== expectedParent) throw Error("节点格式或父子关系异常");
    visited.add(id);

    const kids = childIdsByParent.get(id) ?? [];
    if (kids.length > 1) {
      let names: Set<string> | undefined;
      let propIds: Set<string> | undefined;
      for (const key of kids) {
        const prop = map.get(key)?.property;
        if (prop) {
          names ??= new Set();
          propIds ??= new Set();
          if (names.has(prop.name) || propIds.has(prop.id))
            throw Error("同一条记录的属性重复");
          names.add(prop.name);
          propIds.add(prop.id);
        }
      }
    }

    const stored = toStoredNode({
      ...(raw as StoredNode),
      rank: id === "home" ? "" : raw.rank || derivedRanks.get(id)!,
    });
    normalized.set(id, { ...stored, c: kids });
    for (let i = kids.length - 1; i >= 0; i--) {
      stack.push([kids[i], id]);
    }
  }

  if (visited.size !== map.size) throw Error("存在孤立节点");
  return input.map((row) => normalized.get(row.id!)!);
}

export interface UpgradeLegacyResult {
  rows: OutlineNode[];
  migrated: boolean;
  repaired: boolean;
}

export function needsRankStorageMigration(rows: unknown[]): boolean {
  return rows.some((row) => {
    if (!row || typeof row !== "object") return false;
    const x = row as Partial<OutlineNode>;
    return "c" in x || (x.id !== "home" && !x.rank);
  });
}

/**
 * Validates rows and upgrades legacy v2 `(p, c[])` nodes to v3 `(p, rank)`.
 * When `allowMixed` is true, also losslessly repairs the mixed v3->v4 partial
 * write state (where some nodes were already written without `c[]` while
 * untouched siblings/parents still retain legacy `c[]` without `rank`).
 * Genuine corruption (missing root/parent, cycles, orphans, invalid fields,
 * duplicate IDs/properties) still throws.
 */
export function upgradeLegacyRankNodes(
  rows: unknown[],
  options: { allowMixed?: boolean; hasOplog?: boolean } = {},
): UpgradeLegacyResult {
  const migrated = needsRankStorageMigration(rows);
  try {
    return { rows: validate(rows), migrated, repaired: false };
  } catch (err) {
    if (!options.allowMixed || !rows.length) throw err;
    const input = rows as Partial<OutlineNode>[];
    let hasLegacyC = false;
    let hasV4Node = false;
    const byId = new Map<string, Partial<OutlineNode>>();
    for (const x of input) {
      if (!x || typeof x !== "object" || typeof x.id !== "string" || !x.id)
        throw err;
      if (byId.has(x.id)) throw err;
      if (x.c !== undefined && !Array.isArray(x.c)) throw err;
      byId.set(x.id, x);
      if (Array.isArray(x.c) && x.rank === undefined) hasLegacyC = true;
      if (!("c" in x) && typeof x.rank === "string") hasV4Node = true;
    }
    if (!hasLegacyC || (!hasV4Node && !options.hasOplog)) throw err;

    // Derive ranks from legacy `c[]` using the exact same `ranksBetween`
    // distribution that `validate()` produced in memory prior to partial writes.
    const derivedRanks = new Map<string, string>();
    for (const x of byId.values()) {
      if (!Array.isArray(x.c) || !x.c.length) continue;
      const assigned = ranksBetween(null, null, x.c.length);
      for (let i = 0; i < x.c.length; i++) {
        const cid = x.c[i];
        if (typeof cid !== "string") throw err;
        const child = byId.get(cid);
        if (child && child.p === x.id && !child.rank && !derivedRanks.has(cid))
          derivedRanks.set(cid, assigned[i]);
      }
    }

    // Any remaining rankless non-root children (e.g. parent was written in v4
    // stripping `c[]`, while untouched children still lacked `rank`) receive
    // deterministic Base-62 ranks under their parent.
    const missingByParent = new Map<string, string[]>();
    for (const x of input) {
      if (x.id === "home" || x.rank !== undefined || derivedRanks.has(x.id!))
        continue;
      if (typeof x.p !== "string" || !x.p) throw err;
      let list = missingByParent.get(x.p);
      if (!list) {
        list = [];
        missingByParent.set(x.p, list);
      }
      list.push(x.id!);
    }
    for (const ids of missingByParent.values()) {
      const assigned = ranksBetween(null, null, ids.length);
      ids.forEach((id, i) => derivedRanks.set(id, assigned[i]));
    }

    const normalized = input.map((x) => {
      if (x.id === "home") {
        return toStoredNode({ ...(x as StoredNode), rank: "" });
      }
      const rank =
        x.rank !== undefined ? x.rank : (derivedRanks.get(x.id!) ?? "");
      return toStoredNode({ ...(x as StoredNode), rank });
    });
    return { rows: validate(normalized), migrated: true, repaired: true };
  }
}

const normalizedText = (x: OutlineNode | StoredNode) =>
  (
    asText(x as OutlineNode) +
    "\n" +
    (x.note || "") +
    (x.kind === "table" && x.table
      ? "\n" + x.table.cells.map((row) => row.join("\n")).join("\n")
      : "")
  ).toLowerCase();

export class Outline {
  rows = new Map<string, OutlineNode>();
  stars = new Set<string>();
  index = new Map<string, Set<string>>();
  private children = new Map<string, string[]>();

  constructor(rows: unknown[]) {
    const validated = validate(rows);
    for (const x of validated) {
      this.children.set(x.id, x.c.slice());
      this.setIndexed(x.id, x);
    }
  }

  private setIndexed(id: string, x?: OutlineNode) {
    const old = this.rows.get(id);
    if (old === x) return;
    if (
      old?.t !== x?.t ||
      old?.note !== x?.note ||
      old?.property !== x?.property ||
      old?.table !== x?.table
    ) {
      if (old) {
        for (const k of new Set(normalizedText(old))) {
          const set = this.index.get(k);
          if (set) {
            set.delete(id);
            if (!set.size) this.index.delete(k);
          }
        }
      }
      if (x) {
        for (const k of new Set(normalizedText(x))) {
          let set = this.index.get(k);
          if (!set) {
            set = new Set();
            this.index.set(k, set);
          }
          set.add(id);
        }
      }
    }
    if (x?.star) this.stars.add(id);
    else this.stars.delete(id);
    if (x) this.rows.set(id, x);
    else this.rows.delete(id);
  }

  private detachFromParent(parentId: string | null, childId: string) {
    if (!parentId) return;
    const list = this.children.get(parentId);
    if (!list) return;
    const idx = list.indexOf(childId);
    if (idx < 0) return;
    const next = list.slice();
    next.splice(idx, 1);
    this.children.set(parentId, next);
    const parent = this.rows.get(parentId);
    if (parent) this.rows.set(parentId, { ...parent, c: next });
  }

  private attachToParent(parentId: string | null, child: OutlineNode) {
    if (!parentId) return;
    const list = this.children.get(parentId) ?? [];
    const next = list.includes(child.id)
      ? list.filter((id) => id !== child.id)
      : list.slice();
    // Binary insert by `(rank, id)` so single-node insertion stays O(log k) comparisons.
    let lo = 0;
    let hi = next.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const other = this.rows.get(next[mid])!;
      if (
        compareSibling(
          { rank: other.rank ?? "", id: other.id },
          { rank: child.rank ?? "", id: child.id },
        ) < 0
      )
        lo = mid + 1;
      else hi = mid;
    }
    next.splice(lo, 0, child.id);
    this.children.set(parentId, next);
    const parent = this.rows.get(parentId);
    if (parent) this.rows.set(parentId, { ...parent, c: next });
  }

  /**
   * Updates a single node and keeps derived parent `c[]` lists, star set, and
   * search index in sync. Structural parent updates run only when `(p, rank)`
   * or existence changes.
   */
  set(id: string, raw?: OutlineNode | StoredNode) {
    const old = this.rows.get(id);
    if (!raw) {
      if (!old) return;
      this.detachFromParent(old.p, id);
      this.children.delete(id);
      this.setIndexed(id, undefined);
      return;
    }
    const stored = toStoredNode(raw);
    const existingChildren = this.children.get(id) ?? [];
    const next: OutlineNode = { ...stored, c: existingChildren };
    if (!this.children.has(id)) this.children.set(id, existingChildren);

    const moved = !old || old.p !== next.p || old.rank !== next.rank;
    if (old && moved && old.p !== next.p) {
      this.detachFromParent(old.p, id);
    }
    this.setIndexed(id, next);
    if (moved) {
      this.attachToParent(next.p, next);
    }
  }

  storedRows(): StoredNode[] {
    return Array.from(this.rows.values(), (x) => toStoredNode(x));
  }

  storedMap(): Map<string, StoredNode> {
    const out = new Map<string, StoredNode>();
    for (const [id, x] of this.rows) out.set(id, toStoredNode(x));
    return out;
  }

  childrenOf(id: string): readonly string[] {
    return this.children.get(id) ?? [];
  }

  search(query: string) {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const result = new Set<string>();
    let candidates: Set<string> | undefined;
    for (const k of q) {
      const set = this.index.get(k);
      if (!set) return result;
      if (!candidates || set.size < candidates.size) candidates = set;
    }
    for (const id of candidates!) {
      if (normalizedText(this.rows.get(id)!).includes(q)) {
        for (
          let i: string | null = id;
          i && !result.has(i);
          i = this.rows.get(i)!.p
        )
          result.add(i);
      }
    }
    return result;
  }

  *walk(
    id: string,
    visible: (x: OutlineNode) => boolean = () => true,
    open: (x: OutlineNode) => boolean = () => true,
  ): Generator<[OutlineNode, number]> {
    const stack: [string, number][] = [[id, 0]];
    while (stack.length) {
      const [key, d] = stack.pop()!;
      const x = this.rows.get(key);
      if (!x || !visible(x)) continue;
      yield [x, d];
      if (open(x)) {
        const kids = x.c;
        for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], d + 1]);
      }
    }
  }

  /**
   * Executes a transactional mutation, returning changed nodes (persisted fields
   * only; unaffected parent nodes are never dirtied when child `(p, rank)` changes).
   */
  change(fn: (tx: Transaction) => void): NodeChange[] {
    const before = new Map<string, OutlineNode | undefined>();

    const recordBefore = (id: string) => {
      if (!before.has(id)) {
        const cur = this.rows.get(id);
        before.set(id, cur ? { ...cur, c: cur.c.slice() } : undefined);
      }
    };

    const put = (id: string, raw?: OutlineNode | StoredNode) => {
      if (raw !== undefined) {
        const candidate: StoredNode = {
          ...toStoredNode(raw),
          rank: id === "home" ? "" : raw.rank || this.rows.get(id)?.rank || "V",
        };
        validateNode(id, candidate);
        recordBefore(id);
        this.set(id, candidate);
      } else {
        recordBefore(id);
        this.set(id, undefined);
      }
    };

    const patch = (id: string, props: Partial<OutlineNode>) => {
      const cur = this.rows.get(id);
      if (!cur) throw Error("节点不存在");
      const next = { ...cur, ...props };
      put(id, next);
    };

    const allocateRanks = (
      parentId: string,
      siblings: string[],
      insertIndex: number,
      count: number,
    ): string[] => {
      const prevId = insertIndex > 0 ? siblings[insertIndex - 1] : null;
      const nextId =
        insertIndex < siblings.length ? siblings[insertIndex] : null;
      const prevRank = prevId ? this.rows.get(prevId)!.rank : null;
      const nextRank = nextId ? this.rows.get(nextId)!.rank : null;

      // Resolve rare equal-rank tie between concurrent siblings before inserting between them.
      if (prevRank !== null && nextRank !== null && prevRank >= nextRank) {
        let end = insertIndex;
        while (
          end < siblings.length &&
          this.rows.get(siblings[end])!.rank <= prevRank
        ) {
          end++;
        }
        const upper =
          end < siblings.length ? this.rows.get(siblings[end])!.rank : null;
        const spread = ranksBetween(prevRank, upper, end - insertIndex + count);
        for (let k = insertIndex; k < end; k++) {
          patch(siblings[k], {
            p: parentId,
            rank: spread[count + (k - insertIndex)],
          });
        }
        return spread.slice(0, count);
      }
      return ranksBetween(prevRank, nextRank, count);
    };

    const splice = (
      p: string,
      i: number,
      count: number,
      ids: string[] = [],
    ) => {
      const curKids = this.childrenOf(p).slice();
      const remaining = curKids.slice(0, i).concat(curKids.slice(i + count));
      if (!ids.length) return;
      const newRanks = allocateRanks(p, remaining, i, ids.length);
      ids.forEach((cid, k) => {
        if (this.rows.has(cid)) patch(cid, { p, rank: newRanks[k] });
      });
    };

    const detach = (_id: string) => {
      // With `(p, rank)` storage, detaching happens automatically when the node is deleted or moved.
    };

    const move = (ids: string[], parentId: string, beforeId?: string) => {
      if (!ids.length) return;
      const firstParentId = this.rows.get(ids[0])?.p;
      const source = firstParentId ? this.rows.get(firstParentId) : undefined;
      const target = this.rows.get(parentId);
      if (!source || !target) return;
      const start = source.c.indexOf(ids[0]);
      if (start < 0 || ids.some((id, index) => source.c[start + index] !== id))
        return;
      const moving = new Set(ids);
      if (
        beforeId !== undefined &&
        (moving.has(beforeId) || !target.c.includes(beforeId))
      )
        return;
      for (
        let ancestor: OutlineNode | undefined = target;
        ancestor;
        ancestor = ancestor.p ? this.rows.get(ancestor.p) : undefined
      ) {
        if (moving.has(ancestor.id)) return;
      }

      const remaining = target.c.filter((cid) => !moving.has(cid));
      const insertIndex =
        beforeId === undefined ? remaining.length : remaining.indexOf(beforeId);
      const newRanks = allocateRanks(
        parentId,
        remaining,
        insertIndex,
        ids.length,
      );
      ids.forEach((id, k) => {
        patch(id, { p: parentId, rank: newRanks[k] });
      });
      if (target.fold) patch(parentId, { fold: false });

      const get = (id: string) => this.rows.get(id)!;
      bindRecord(get(parentId), get(target.p!), get, { patch });
      for (const id of ids) bindRecord(get(id), get(parentId), get, { patch });
    };

    // Collect before modifying: overlapping selections must not delete a
    // descendant twice. Parent records do not need to be rewritten.
    const removeSubtrees = (ids: string[]) => {
      const removed = new Set<string>();
      const stack = [...ids];
      while (stack.length) {
        const id = stack.pop()!;
        if (removed.has(id)) continue;
        const node = this.rows.get(id);
        if (!node?.p) return;
        removed.add(id);
        for (const child of node.c) stack.push(child);
      }
      const parents = new Set<string>();
      for (const id of ids) {
        const parentId = this.rows.get(id)!.p!;
        if (!removed.has(parentId)) parents.add(parentId);
      }
      // Delete descendants before parents.
      const order: string[] = [];
      const visited = new Set<string>();
      const collect = (id: string) => {
        if (visited.has(id)) return;
        visited.add(id);
        const node = this.rows.get(id);
        if (node) for (const cid of node.c) if (removed.has(cid)) collect(cid);
        order.push(id);
      };
      for (const id of removed) collect(id);
      for (const id of order) put(id);
      return parents.values().next().value;
    };

    const insert = (
      p: string,
      index: number,
      incoming: (OutlineNode | StoredNode)[],
    ) => {
      if (!incoming.length) return;
      const parent = this.rows.get(p);
      if (!parent) throw Error("目标父节点不存在");
      const rootNodes = incoming.filter((x) => !x.p);
      const clamped = Math.max(0, Math.min(index, parent.c.length));
      const rootRanks = allocateRanks(p, parent.c, clamped, rootNodes.length);
      const rootRankById = new Map<string, string>();
      rootNodes.forEach((x, k) => rootRankById.set(x.id, rootRanks[k]));

      // Assign deterministic ranks for nested children in incoming order.
      const nestedBuckets = new Map<string, (OutlineNode | StoredNode)[]>();
      for (const x of incoming) {
        if (x.p) {
          let list = nestedBuckets.get(x.p);
          if (!list) {
            list = [];
            nestedBuckets.set(x.p, list);
          }
          list.push(x);
        }
      }
      const nestedRankById = new Map<string, string>();
      for (const children of nestedBuckets.values()) {
        const generated = ranksBetween(null, null, children.length);
        children.forEach((child, k) => {
          nestedRankById.set(child.id, child.rank || generated[k]);
        });
      }

      const rootIds: string[] = [];
      for (const x of incoming) {
        const isRoot = !x.p;
        if (isRoot) rootIds.push(x.id);
        const nextParent = isRoot ? p : x.p!;
        const nextRank = isRoot
          ? rootRankById.get(x.id)!
          : (nestedRankById.get(x.id) ?? x.rank) || rankBetween(null, null);
        put(x.id, { ...x, p: nextParent, rank: nextRank });
      }
      if (parent.fold) patch(p, { fold: false });
      const get = (id: string) => this.rows.get(id)!;
      if (rootIds.some((id) => get(id).property))
        bindRecord(get(p), get(get(p).p!), get, { patch });
      for (const id of rootIds) bindRecord(get(id), get(p), get, { patch });
    };

    try {
      fn({ put, patch, splice, detach, move, removeSubtrees, insert });
    } catch (err) {
      // Restore all mutated nodes back to pre-transaction snapshot cleanly.
      const deletedIds: string[] = [];
      const restoreNodes: [string, OutlineNode][] = [];
      for (const [id, x] of before) {
        if (!x) deletedIds.push(id);
        else restoreNodes.push([id, x]);
      }
      for (const id of deletedIds) this.set(id, undefined);
      for (const [id, x] of restoreNodes) this.set(id, x);
      throw err;
    }

    const out: NodeChange[] = [];
    for (const [id, prev] of before) {
      const next = this.rows.get(id);
      if (prev === next) continue;
      if (
        prev &&
        next &&
        JSON.stringify(toStoredNode(prev)) ===
          JSON.stringify(toStoredNode(next))
      )
        continue;
      out.push([id, prev, next]);
    }
    return out;
  }

  /**
   * Executes a transactional mutation and returns both node changes and
   * compiled semantic `Op[]` + exact `inverseOps`.
   */
  changeWithOps(fn: (tx: Transaction) => void): {
    changes: NodeChange[];
    ops: Op[];
    inverseOps: Op[];
  } {
    const changes = this.change(fn);
    if (!changes.length) return { changes, ops: [], inverseOps: [] };
    const storedChanges: [
      string,
      StoredNode | undefined,
      StoredNode | undefined,
    ][] = changes.map(([id, b, a]) => [
      id,
      b ? toStoredNode(b) : undefined,
      a ? toStoredNode(a) : undefined,
    ]);
    const ops = compileChangesToOps(storedChanges);
    // Compute exact inverse ops by running on a tiny local map of touched nodes.
    const scratch = new Map<string, StoredNode>();
    for (const [id, b] of storedChanges) {
      if (b) scratch.set(id, b);
    }
    const inverseOps: Op[] = [];
    for (const op of ops) {
      inverseOps.push(applyOpToMap(scratch, op).inverse);
    }
    inverseOps.reverse();
    return { changes, ops, inverseOps };
  }

  /**
   * Applies semantic `Op[]` directly to this live `Outline` (O(ops.length))
   * and returns node changes and exact inverse ops.
   */
  applyOps(ops: Op[]): { changes: NodeChange[]; inverseOps: Op[] } {
    if (!ops.length) return { changes: [], inverseOps: [] };
    const before = new Map<string, OutlineNode | undefined>();
    const scratch = new Map<string, StoredNode>();
    const inverseOps: Op[] = [];

    for (const op of ops) {
      const id = op.type === "create" ? op.node.id : op.id;
      if (!before.has(id)) {
        const cur = this.rows.get(id);
        before.set(id, cur ? { ...cur, c: cur.c.slice() } : undefined);
        if (cur) scratch.set(id, toStoredNode(cur));
      }
      const applied = applyOpToMap(scratch, op);
      inverseOps.push(applied.inverse);
      const next = scratch.get(id);
      if (next) validateNode(id, next);
      this.set(id, next);
    }
    inverseOps.reverse();

    const changes: NodeChange[] = [];
    for (const [id, prev] of before) {
      const next = this.rows.get(id);
      changes.push([id, prev, next]);
    }
    return { changes, inverseOps };
  }

  apply(changes: NodeChange[], side: 1 | 2) {
    return this.change(({ put }) => {
      if (side === 1) {
        for (let i = changes.length - 1; i >= 0; i--)
          put(changes[i][0], changes[i][1]);
      } else {
        for (let i = 0; i < changes.length; i++)
          put(changes[i][0], changes[i][2]);
      }
    });
  }
}
