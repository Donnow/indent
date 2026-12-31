import { validate } from "./model.ts";
import { asText } from "./node-table.ts";
import { ranksBetween } from "./rank.ts";
function deepEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a).filter((k) => a[k] !== undefined);
  const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (const k of ka)
    if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqual(a[k], b[k]))
      return false;
  return true;
}
export const same = (a, b) => deepEqual(a, b);
const conflict = Symbol("conflict");
function pick(b, l, r) {
  if (same(l, r) || same(r, b)) return l;
  if (same(l, b)) return r;
  return conflict;
}
function span(base, next) {
  let i = 0,
    j = 0;
  while (i < base.length && base[i] === next[i]) i++;
  while (
    j < base.length - i &&
    j < next.length - i &&
    base[base.length - 1 - j] === next[next.length - 1 - j]
  )
    j++;
  return [i, base.length - j, next.slice(i, next.length - j)];
}
function text(base, local, remote) {
  if (![base, local, remote].every((s) => typeof s === "string"))
    return conflict;
  const chars = Array.from(base);
  const [a, b] = [local, remote]
    .map((s) => span(chars, Array.from(s)))
    .sort((x, y) => x[0] - y[0]);
  if (a[1] > b[0] || a[0] === b[0]) return conflict;
  return chars
    .slice(0, a[0])
    .concat(a[2], chars.slice(a[1], b[0]), b[2], chars.slice(b[1]))
    .join("");
}
// Preserve the order of existing children. Concurrent reordering needs review.
function children(base, left, right) {
  const original = new Set(base),
    l = new Set(left),
    r = new Set(right);
  const keep = base.filter((k) => l.has(k) && r.has(k)),
    survive = new Set(keep);
  const gaps = new Map();
  for (const seq of [right, left]) {
    let i = 0;
    for (const key of seq) {
      if (survive.has(key)) {
        if (keep[i++] !== key) return conflict;
      } else if (!original.has(key)) {
        if (!gaps.has(i)) gaps.set(i, new Set());
        gaps.get(i).add(key);
      }
    }
  }
  const result = [];
  for (let i = 0; i <= keep.length; i++) {
    if (gaps.has(i)) for (const id of gaps.get(i)) result.push(id);
    if (i < keep.length) result.push(keep[i]);
  }
  return result;
}
// Older clients have no layout marker. Detect a row or column that
// disappeared at one position and reappeared at another.
function moved(before, after) {
  const removed = new Set(),
    added = new Set();
  for (let i = 0; i < before.length; i++) {
    const a = JSON.stringify(before[i]),
      b = JSON.stringify(after[i]);
    if (a !== b) {
      removed.add(a);
      added.add(b);
    }
  }
  return [...added].some((key) => removed.has(key));
}
const columns = (cells) => cells[0].map((_, j) => cells.map((row) => row[j]));
function table(base, l, r) {
  if (
    !base ||
    !l ||
    !r ||
    [l, r].some(
      (g) =>
        g.layout !== base.layout ||
        g.cells.length !== base.cells.length ||
        g.widths.length !== base.widths.length,
    )
  )
    return conflict;
  if (base.layout === undefined) {
    const cols = columns(base.cells);
    for (const g of [l, r])
      if (moved(base.cells, g.cells) || moved(cols, columns(g.cells)))
        return conflict;
  }
  const out = base.layout === undefined ? {} : { layout: base.layout };
  for (const key of ["header", "align", "widths"]) {
    out[key] = pick(base[key], l[key], r[key]);
    if (out[key] === conflict) return conflict;
  }
  out.cells = base.cells.map((row, i) =>
    row.map((v, j) => pick(v, l.cells[i][j], r.cells[i][j])),
  );
  return out.cells.some((row) => row.includes(conflict)) ? conflict : out;
}
export function mergeNode(b, l, r, choice) {
  const result = pick(b, l, r);
  if (result !== conflict) return { value: result, fields: [] };
  if (
    !b ||
    !l ||
    !r ||
    l.kind !== r.kind ||
    (l.lang == null) !== (r.lang == null)
  )
    return { value: choice === "remote" ? r : l, fields: ["删除或类型变化"] };
  const out = { ...r },
    fields = [];
  for (const key of new Set([
    ...Object.keys(b),
    ...Object.keys(l),
    ...Object.keys(r),
  ])) {
    let v = pick(b[key], l[key], r[key]);
    if (v === conflict) {
      if (["t", "note"].includes(key)) v = text(b[key], l[key], r[key]);
      if (key === "c") v = children(b.c, l.c, r.c);
      if (key === "table") v = table(b.table, l.table, r.table);
      if (key === "fold") v = l.fold;
    }
    if (v === conflict) {
      fields.push(key);
      v = choice === "remote" ? r[key] : l[key];
    }
    if (v === undefined) delete out[key];
    else
      Object.defineProperty(out, key, {
        value: v,
        enumerable: true,
        configurable: true,
        writable: true,
      });
  }
  return { value: out, fields };
}
export function reconcile(local, base, delta, choice) {
  const conflicts = [],
    next = new Map(local),
    remote = new Map(local);
  const put = (m, id, x) => (x ? m.set(id, x) : m.delete(id));
  for (const [id, x] of base) put(remote, id, x);
  for (const [id, x] of delta) {
    put(remote, id, x);
    const l = local.get(id) ?? null;
    const { value, fields } = base.has(id)
      ? mergeNode(base.get(id), l, x, choice)
      : { value: x, fields: [] };
    if (fields.length) conflicts.push({ id, local: l, remote: x, fields });
    put(next, id, value);
  }
  validate([...remote.values()]);
  let structural = false;
  try {
    validate([...next.values()]);
  } catch {
    structural = true;
  }
  // Either resolution must be safe. A valid local ordering can still hide
  // incompatible parent/child changes on the remote side.
  if (
    conflicts.some(
      ({ local, remote, fields }) =>
        !local ||
        !remote ||
        fields.includes("p") ||
        fields.includes("c") ||
        fields.includes("view") ||
        (fields.includes("删除或类型变化") &&
          (local.p !== remote.p || !same(local.c, remote.c))),
    )
  )
    structural = true;
  const touched = new Set([...base.keys(), ...delta.keys()]);
  if (choice === "both" && !structural) {
    // Keep local conflicting fields on the original. Copy only the remote
    // content into a new node, never duplicate IDs or parent links.
    const copies = [];
    const home = next.get("home");
    let lastRank = null;
    for (const cid of home.c) {
      const r = next.get(cid)?.rank;
      if (r && (lastRank === null || r > lastRank)) lastRank = r;
    }
    const copyRanks = ranksBetween(lastRank, null, conflicts.length);
    conflicts.forEach((item, idx) => {
      const id = crypto.randomUUID();
      const copy = {
        ...item.remote,
        id,
        p: "home",
        rank: copyRanks[idx],
        c: [],
        star: false,
        done: false,
        note: ["同步冲突 · 远端副本", item.remote.note]
          .filter(Boolean)
          .join("\n"),
      };
      if (copy.property) {
        copy.t = asText(copy);
        delete copy.property;
      }
      if (copy.view) delete copy.view;
      next.set(id, copy);
      copies.push(id);
      touched.add(id);
    });
    next.set("home", { ...home, c: home.c.concat(copies) });
    touched.add("home");
    validate([...next.values()]);
  }
  const target = structural ? (choice === "local" ? local : remote) : next;
  const updates = [],
    rebased = [];
  for (const id of touched) {
    const value = target.get(id),
      original = remote.get(id);
    if (!same(local.get(id), value)) updates.push([id, local.get(id), value]);
    if (!same(value, original)) rebased.push([id, original ?? null]);
  }
  return { updates, rebased, conflicts, structural, remote };
}
