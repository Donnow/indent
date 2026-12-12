import { validGrid } from "./table-data.js";
/**
 * @param {string} [t]
 * @param {Partial<import("../types/outline.d.ts").OutlineNode>} [props]
 * @returns {import("../types/outline.d.ts").OutlineNode}
 */
export const make = (t = "", props = {}) => ({
  id: crypto.randomUUID(),
  p: null,
  t,
  c: [],
  ...props,
});
export function migrate(root) {
  const rows = [],
    stack = [[root, null]];
  while (stack.length) {
    const [x, p] = stack.pop();
    rows.push({ ...x, p, c: x.c.map((a) => a.id) });
    for (let i = x.c.length - 1; i >= 0; i--) stack.push([x.c[i], x.id]);
  }
  return rows;
}
function validateNode(id, x) {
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
export function validate(rows) {
  const map = new Map(rows.map((x) => [x.id, x]));
  if (map.size !== rows.length) throw Error("节点编号重复");
  const stack = [["home", null]];
  while (stack.length) {
    const [id, p] = stack.pop(),
      x = map.get(id);
    validateNode(id, x);
    if (x.p !== p) throw Error("节点格式或父子关系异常");
    map.delete(id);
    for (const child of x.c) stack.push([child, id]);
  }
  if (map.size) throw Error("存在孤立节点");
  return rows;
}
const normalized = (x) =>
  (
    x.t +
    "\n" +
    (x.note || "") +
    (x.kind === "table"
      ? "\n" + x.table.cells.map((row) => row.join("\n")).join("\n")
      : "")
  ).toLowerCase();
export class Outline {
  rows = new Map();
  stars = new Set();
  index = new Map();
  constructor(rows) {
    for (const x of validate(rows)) this.set(x.id, x);
  }
  set(id, x) {
    const old = this.rows.get(id);
    if (old === x) return;
    if (old?.t !== x?.t || old?.note !== x?.note || old?.table !== x?.table) {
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
  search(query) {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const result = new Set();
    let candidates;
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
  *walk(id, visible = (_x) => true, open = (_x) => true) {
    const stack = [[id, 0]];
    while (stack.length) {
      const [key, d] = stack.pop(),
        x = this.rows.get(key);
      if (!visible(x)) continue;
      yield [x, d];
      if (open(x))
        for (let i = x.c.length - 1; i >= 0; i--) stack.push([x.c[i], d + 1]);
    }
  }
  change(fn) {
    const before = new Map();
    const put = (id, x) => {
      if (x !== undefined) validateNode(id, x);
      if (!before.has(id)) before.set(id, this.rows.get(id));
      this.set(id, x);
    };
    const patch = (id, props) => put(id, { ...this.rows.get(id), ...props });
    const splice = (p, i, count, ids = []) => {
      const c = this.rows.get(p).c;
      patch(p, { c: c.slice(0, i).concat(ids, c.slice(i + count)) });
    };
    const detach = (id) => {
      const { p } = this.rows.get(id);
      splice(p, this.rows.get(p).c.indexOf(id), 1);
    };
    const drop = (id) => {
      for (const [x] of this.walk(id)) put(x.id);
    };
    const insert = (p, i, rows) => {
      const roots = [];
      for (const x of rows) {
        if (!x.p) roots.push(x.id);
        put(x.id, { ...x, p: x.p || p });
      }
      splice(p, i, 0, roots);
      patch(p, { fold: false });
    };
    try {
      fn({ put, patch, splice, detach, drop, insert });
    } catch (err) {
      for (const [id, x] of before) this.set(id, x);
      throw err;
    }
    return [...before].map(([id, x]) => [id, x, this.rows.get(id)]);
  }
  apply(changes, side) {
    return this.change(({ put }) => {
      for (const c of changes) put(c[0], c[side]);
    });
  }
}
