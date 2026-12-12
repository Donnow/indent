import { validate } from "../shared/model.js";
const encoder = new TextEncoder();
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = encoder.encode(a),
    y = encoder.encode(b);
  const len = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < len; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const fail = (status, message) => {
  throw Object.assign(Error(message), { status });
};
export async function head(db) {
  return db
    .prepare(
      "SELECT id, coalesce((select max(rev) from commits),0) rev FROM workspace",
    )
    .first();
}
// Data rows can exceed a SQL cell limit, especially embedded images and
// imported root lists. Split each JSON string independently, preserving UTF-16.
export function* parts(entries) {
  for (const [id, row] of entries) {
    const data = JSON.stringify(row);
    for (let i = 0; i < data.length;) {
      let end = i + 120000;
      if (
        end < data.length &&
        data.charCodeAt(end - 1) >= 0xd800 &&
        data.charCodeAt(end - 1) <= 0xdbff
      )
        end--;
      yield [id, i, data.slice(i, end)];
      i = end;
    }
  }
}
function statements(db, entries, rev, op) {
  const out = [
    db
      .prepare("INSERT INTO commits(rev,op,created) VALUES (?,?,?)")
      .bind(rev, op, Date.now()),
  ];
  let chunk = [],
    length = 0;
  function flush() {
    if (!chunk.length) return;
    out.push(
      db
        .prepare(
          "DELETE FROM nodes WHERE id IN (SELECT json_extract(value,'$[0]') FROM json_each(?) WHERE json_extract(value,'$[1]')=0)",
        )
        .bind(
          JSON.stringify(chunk.filter((v) => !v[1]).map(([id]) => [id, 0])),
        ),
    );
    out.push(
      db
        .prepare(
          "INSERT INTO nodes SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),? FROM json_each(?)",
        )
        .bind(rev, JSON.stringify(chunk)),
    );
    chunk = [];
    length = 0;
  }
  for (const part of parts(entries)) {
    const size = JSON.stringify(part).length;
    if (length + size > 350000) flush();
    chunk.push(part);
    length += size;
  }
  flush();
  return out;
}
import { assemble } from "../shared/wire.js";
export { assemble };
async function page(db, since, offset) {
  // Bound responses by both bytes and count.
  const { results } = await db
    .prepare(
      "SELECT id,part,data FROM nodes WHERE rev>? ORDER BY rev,id,part LIMIT 1000 OFFSET ?",
    )
    .bind(since, offset)
    .all();
  let n = 0,
    bytes = 0;
  for (const record of results) {
    bytes += record.data.length;
    n++;
    if (bytes > 500000) break;
  }
  return {
    parts: results.slice(0, n),
    next: n === 1000 || n < results.length ? offset + n : null,
  };
}
let cache;
async function snapshot(db, state) {
  if (cache?.id === state.id && cache.rev === state.rev) return cache.rows;
  let offset = 0;
  const chunks = [];
  do {
    const p = await page(db, 0, offset);
    chunks.push(...p.parts);
    offset = p.next;
  } while (offset !== null);
  if ((await head(db)).rev !== state.rev) fail(409, "同步版本变化");
  const rows = assemble(chunks);
  for (const [id, x] of rows) if (x === null) rows.delete(id);
  cache = { ...state, rows };
  return rows;
}
export async function api(request, db, token) {
  try {
    if (
      !token ||
      token.length < 32 ||
      !safeEqual(request.headers.get("authorization"), "Bearer " + token)
    )
      return json({ error: "请检查同步密钥" }, 401);
    if (request.method !== "POST") return json({ error: "仅允许 POST" }, 405);
    let body;
    try {
      body = await request.json();
    } catch {
      fail(400, "请求格式无效");
    }
    if (!body || typeof body !== "object" || Array.isArray(body))
      fail(400, "无效请求");
    const { action, id, cursor, op, entries, offset = 0, rev } = body;
    const state = await head(db);
    if (action === "head") return json(state);
    if (id !== state.id) fail(412, "同步库已更换，请重新连接");
    if (action === "receipt" || action === "push") {
      if (typeof op !== "string" || !/^[a-f0-9-]{36}$/.test(op))
        fail(400, "无效操作编号");
      const receipt = await db
        .prepare("SELECT rev FROM commits WHERE op=?")
        .bind(op)
        .first();
      if (receipt || action === "receipt")
        return json({ ack: receipt?.rev ?? null });
    }
    if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > state.rev)
      fail(412, "远端版本回退，已停止同步");
    if (action === "pull") {
      if (rev != null && rev !== state.rev) fail(409, "同步版本变化");
      if (!Number.isSafeInteger(offset) || offset < 0)
        fail(400, "分页位置无效");
      const result = await page(db, cursor, offset);
      if ((await head(db)).rev !== state.rev) fail(409, "同步版本变化");
      return json({ ...state, ...result });
    }
    if (action !== "push" || !Array.isArray(entries) || !entries.length)
      fail(400, "无效请求");
    if (cursor !== state.rev) fail(409, "同步版本变化");
    const old = await snapshot(db, state);
    const next = new Map(old),
      seen = new Set();
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 2)
        fail(422, "节点编号异常");
      const [key, x] = entry;
      if (
        typeof key !== "string" ||
        !key ||
        key.length > 256 ||
        seen.has(key) ||
        (x !== null &&
          (typeof x !== "object" || Array.isArray(x) || x.id !== key))
      )
        fail(422, "节点编号异常");
      seen.add(key);
      if (x === null) next.delete(key);
      else next.set(key, x);
    }
    try {
      validate([...next.values()]);
    } catch {
      fail(422, "拒绝无效树结构");
    }
    const ack = cursor + 1;
    // The unique next revision is the compare-and-swap guard for the entire batch.
    try {
      await db.batch(statements(db, entries, ack, op));
    } catch (err) {
      if ((await head(db)).rev !== cursor) fail(409, "同步版本变化");
      throw err;
    }
    cache = { id, rev: ack, rows: next };
    return json({ ack });
  } catch (e) {
    if (!e.status) console.error("sync failed", e.name);
    return json(
      { error: e.status ? e.message : "同步服务异常" },
      e.status || 500,
    );
  }
}
