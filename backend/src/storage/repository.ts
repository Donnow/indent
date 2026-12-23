import {
  Conflict,
  type Revision,
  type SyncRepository,
} from "../sync/storage.ts";
import { parts, type Entry } from "@indent/shared/protocol/parts.ts";
import { assemble } from "@indent/shared/protocol/wire.js";
type MaybeAsync<T> = T | Promise<T>;
interface Statement {
  bind(...values: unknown[]): Statement;
  first(): MaybeAsync<Record<string, unknown> | null>;
  all(): MaybeAsync<{ results: Record<string, unknown>[] }>;
}
export interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): unknown;
}

async function head(db: Database, owner?: string): Promise<Revision> {
  if (owner !== undefined) {
    const row = await db
      .prepare("SELECT coalesce(max(rev),0) rev FROM revisions WHERE owner=?")
      .bind(owner)
      .first();
    if (!owner || typeof row?.rev !== "number") throw Error("无效账号");
    return { id: owner, rev: row.rev };
  }
  const row = await db
    .prepare(
      "SELECT id, coalesce((select max(rev) from commits),0) rev FROM workspace",
    )
    .first();
  if (typeof row?.id !== "string" || typeof row.rev !== "number")
    throw Error("无效同步库");
  return { id: row.id, rev: row.rev };
}
function statements(
  db: Database,
  entries: Entry[],
  rev: number,
  op: string,
  owner?: string,
) {
  const cloud = owner !== undefined;
  const scope = cloud ? [owner] : [];
  const out = [
    db
      .prepare(
        cloud
          ? "INSERT INTO revisions(owner,rev,op,created) VALUES (?,?,?,?)"
          : "INSERT INTO commits(rev,op,created) VALUES (?,?,?)",
      )
      .bind(...scope, rev, op, Date.now()),
  ];
  let chunk: [string, number, string][] = [],
    length = 0;
  function flush() {
    if (!chunk.length) return;
    out.push(
      db
        .prepare(
          (cloud
            ? "DELETE FROM fragments WHERE owner=? AND "
            : "DELETE FROM nodes WHERE ") +
            "id IN (SELECT json_extract(value,'$[0]') FROM json_each(?) WHERE json_extract(value,'$[1]')=0)",
        )
        .bind(
          ...scope,
          JSON.stringify(chunk.filter((v) => !v[1]).map(([id]) => [id, 0])),
        ),
    );
    out.push(
      db
        .prepare(
          (cloud
            ? "INSERT INTO fragments SELECT ?,"
            : "INSERT INTO nodes SELECT ") +
            "json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),? FROM json_each(?)",
        )
        .bind(...scope, rev, JSON.stringify(chunk)),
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

const snapshots = new WeakMap<
  Database,
  Revision & { rows: Map<string, unknown> }
>();
export function syncRepository(db: Database, owner?: string): SyncRepository {
  const cloud = owner !== undefined;
  const scope = cloud ? [owner] : [];
  async function receipt(operationId: string) {
    const row = await db
      .prepare(
        cloud
          ? "SELECT rev FROM revisions WHERE owner=? AND op=?"
          : "SELECT rev FROM commits WHERE op=?",
      )
      .bind(...scope, operationId)
      .first();
    if (!row) return null;
    if (typeof row.rev !== "number") throw Error("无效回执");
    return row.rev;
  }
  async function page(since: number, offset: number) {
    // Bound responses by both bytes and count.
    const { results } = await db
      .prepare(
        "SELECT id,part,data FROM " +
          (cloud ? "fragments WHERE owner=? AND " : "nodes WHERE ") +
          "rev>? ORDER BY rev,id,part LIMIT 1000 OFFSET ?",
      )
      .bind(...scope, since, offset)
      .all();
    let n = 0,
      bytes = 0;
    for (const record of results) {
      if (typeof record.data !== "string") throw Error("无效数据分片");
      bytes += record.data.length;
      n++;
      if (bytes > 500000) break;
    }
    return {
      parts: results.slice(0, n),
      next: n === 1000 || n < results.length ? offset + n : null,
    };
  }
  async function snapshot(state: Revision) {
    const cache = snapshots.get(db);
    if (cache?.id === state.id && cache.rev === state.rev) return cache.rows;
    let offset = 0;
    const chunks = [];
    do {
      const p = await page(0, offset);
      chunks.push(...p.parts);
      offset = p.next;
    } while (offset !== null);
    if ((await head(db, owner)).rev !== state.rev) throw new Conflict();
    const rows = assemble(chunks);
    for (const [id, x] of rows) if (x === null) rows.delete(id);
    snapshots.set(db, { ...state, rows });
    return rows;
  }

  async function commit(
    state: Revision,
    entries: Entry[],
    op: string,
    rows: Map<string, unknown>,
  ) {
    const ack = state.rev + 1;
    try {
      await db.batch(statements(db, entries, ack, op, owner));
    } catch (error) {
      if ((await head(db, owner)).rev !== state.rev) throw new Conflict();
      throw error;
    }
    snapshots.set(db, { id: state.id, rev: ack, rows });
    return ack;
  }

  return { head: () => head(db, owner), receipt, page, snapshot, commit };
}
