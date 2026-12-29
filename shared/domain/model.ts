import { validView, asText, bindRecord } from "./node-table.ts";
import { validGrid } from "./table-data.js";
import type { OutlineNode, NodeChange } from "./outline.d.ts";
type LegacyNode = Omit<OutlineNode, "c" | "p"> & { c: LegacyNode[] };
export interface Transaction {
  put(id: string, x?: OutlineNode): void;
  patch(id: string, props: Partial<OutlineNode>): void;
  splice(parent: string, start: number, count: number, ids?: string[]): void;
  detach(id: string): void;
  move(ids: string[], parentId: string, beforeId?: string): void;
  removeSubtrees(ids: string[]): string | undefined;
  insert(parent: string, index: number, rows: OutlineNode[]): void;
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
export function migrate(root: LegacyNode) {
  const rows: OutlineNode[] = [],
    stack: [LegacyNode, string | null][] = [[root, null]];
  while (stack.length) {
    const [x, p] = stack.pop();
    rows.push({ ...x, p, c: x.c.map((a) => a.id) });
    for (let i = x.c.length - 1; i >= 0; i--) stack.push([x.c[i], x.id]);
  }
  return rows;
}
function validateNode(id: string, x: OutlineNode) {
  if (
    !x ||
    typeof id !== "string" ||
    !id ||
    x.id !== id ||
    (id === "home"
      ? x.p !== null
      : typeof x.p !== "string" || !x.p || x.p === id) ||
    !Array.isArray(x.c) ||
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
export function validate(rows: unknown[]): OutlineNode[] {
  const nodes = rows as OutlineNode[];
  const map = new Map(nodes.map((x) => [x.id, x]));
  if (map.size !== rows.length) throw Error("节点编号重复");
  const stack = [["home", null]];
  while (stack.length) {
    const [id, p] = stack.pop(),
      x = map.get(id);
    validateNode(id, x);
    if (x.p !== p) throw Error("节点格式或父子关系异常");
    if (x.c.length > 1) {
      let names: Set<string>;
      let propIds: Set<string>;
      for (const key of x.c) {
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
    map.delete(id);
    for (const child of x.c) stack.push([child, id]);
  }
  if (map.size) throw Error("存在孤立节点");
  return nodes;
}
const normalized = (x: OutlineNode) =>
  (
    asText(x) +
    "\n" +
    (x.note || "") +
    (x.kind === "table"
      ? "\n" + x.table.cells.map((row) => row.join("\n")).join("\n")
      : "")
  ).toLowerCase();
export class Outline {
  rows = new Map<string, OutlineNode>();
  stars = new Set<string>();
  index = new Map<string, Set<string>>();
  constructor(rows: unknown[]) {
    for (const x of validate(rows)) this.set(x.id, x);
  }
  set(id: string, x?: OutlineNode) {
    const old = this.rows.get(id);
    if (old === x) return;
    if (
      old?.t !== x?.t ||
      old?.note !== x?.note ||
      old?.property !== x?.property ||
      old?.table !== x?.table
    ) {
      if (old)
        for (const k of new Set(normalized(old))) {
          const set = this.index.get(k);
          set.delete(id);
          if (!set.size) this.index.delete(k);
        }
      if (x)
        for (const k of new Set(normalized(x))) {
          if (!this.index.has(k)) this.index.set(k, new Set());
          this.index.get(k).add(id);
        }
    }
    if (x?.star) this.stars.add(id);
    else this.stars.delete(id);
    if (x) this.rows.set(id, x);
    else this.rows.delete(id);
  }
  search(query: string) {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const result = new Set<string>();
    let candidates: Set<string>;
    for (const k of q) {
      const set = this.index.get(k);
      if (!set) return result;
      if (!candidates || set.size < candidates.size) candidates = set;
    }
    for (const id of candidates)
      if (normalized(this.rows.get(id)).includes(q)) {
        for (let i = id; i && !result.has(i); i = this.rows.get(i).p)
          result.add(i);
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
      const [key, d] = stack.pop(),
        x = this.rows.get(key);
      if (!visible(x)) continue;
      yield [x, d];
      if (open(x))
        for (let i = x.c.length - 1; i >= 0; i--) stack.push([x.c[i], d + 1]);
    }
  }
  change(fn: (tx: Transaction) => void): NodeChange[] {
    const before = new Map<string, OutlineNode>();
    const put = (id: string, x?: OutlineNode) => {
      if (x !== undefined) validateNode(id, x);
      if (!before.has(id)) before.set(id, this.rows.get(id));
      this.set(id, x);
    };
    const patch = (id: string, props: Partial<OutlineNode>) =>
      put(id, { ...this.rows.get(id), ...props });
    const splice = (
      p: string,
      i: number,
      count: number,
      ids: string[] = [],
    ) => {
      const c = this.rows.get(p).c;
      patch(p, { c: c.slice(0, i).concat(ids, c.slice(i + count)) });
    };
    const detach = (id: string) => {
      const { p } = this.rows.get(id);
      splice(p, this.rows.get(p).c.indexOf(id), 1);
    };
    const move = (ids: string[], parentId: string, beforeId?: string) => {
      const source = this.rows.get(this.rows.get(ids[0])?.p);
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
        let ancestor = target;
        ancestor;
        ancestor = this.rows.get(ancestor.p)
      ) {
        if (moving.has(ancestor.id)) return;
      }
      splice(source.id, start, ids.length);
      const siblings = this.rows.get(parentId).c;
      splice(
        parentId,
        beforeId === undefined ? siblings.length : siblings.indexOf(beforeId),
        0,
        ids,
      );
      for (const id of ids) patch(id, { p: parentId });
      patch(parentId, { fold: false });
      const get = (id: string) => this.rows.get(id);
      bindRecord(get(parentId), get(target.p), get, { patch });
      for (const id of ids) bindRecord(get(id), get(parentId), get, { patch });
    };
    // Collect before modifying: overlapping selections must not delete a
    // descendant twice, and each surviving parent is rewritten only once.
    const removeSubtrees = (ids: string[]) => {
      const removed = new Set<string>();
      const stack = [...ids];
      while (stack.length) {
        const id = stack.pop();
        if (removed.has(id)) continue;
        const node = this.rows.get(id);
        if (!node?.p) return;
        removed.add(id);
        for (const child of node.c) stack.push(child);
      }
      const parents = new Set<string>();
      for (const id of ids) {
        const parentId = this.rows.get(id).p;
        if (!removed.has(parentId)) parents.add(parentId);
      }
      for (const parentId of parents) {
        const parent = this.rows.get(parentId);
        patch(parentId, { c: parent.c.filter((id) => !removed.has(id)) });
      }
      for (const id of removed) put(id);
      return parents.values().next().value;
    };
    const insert = (p: string, i: number, rows: OutlineNode[]) => {
      const roots = [];
      for (const x of rows) {
        if (!x.p) roots.push(x.id);
        put(x.id, { ...x, p: x.p || p });
      }
      splice(p, i, 0, roots);
      patch(p, { fold: false });
      const get = (id: string) => this.rows.get(id);
      if (roots.some((id) => get(id).property))
        bindRecord(get(p), get(get(p).p), get, { patch });
      for (const id of roots) bindRecord(get(id), get(p), get, { patch });
    };
    try {
      fn({ put, patch, splice, detach, move, removeSubtrees, insert });
    } catch (err) {
      for (const [id, x] of before) this.set(id, x);
      throw err;
    }
    return [...before].map(([id, x]) => [id, x, this.rows.get(id)]);
  }
  apply(changes: NodeChange[], side: 1 | 2) {
    return this.change(({ put }) => {
      for (const c of changes) put(c[0], c[side]);
    });
  }
}
