import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { Database } from "../storage/repository.ts";

interface SqliteStatement {
  bind(...values: unknown[]): SqliteStatement;
  first(): Record<string, unknown> | null;
  all(): { results: Record<string, unknown>[] };
  run(): unknown;
}

export interface SqliteDatabase extends Database {
  prepare(sql: string): SqliteStatement;
  close(): void;
}

export function sqlite(file = ":memory:"): SqliteDatabase {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
  db.exec(readFileSync(new URL("../../schema.sql", import.meta.url), "utf8"));
  return {
    close: () => db.close(),
    prepare(sql: string) {
      const stmt = db.prepare(sql);
      let args: unknown[] = [];
      const bound: SqliteStatement = {
        bind(...values: unknown[]) {
          args = values;
          return bound;
        },
        first: () =>
          (stmt.get(...(args as never[])) as Record<string, unknown>) ?? null,
        all: () => ({
          results: stmt.all(...(args as never[])) as Record<string, unknown>[],
        }),
        run: () => stmt.run(...(args as never[])),
      };
      return bound;
    },
    batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const stmt of statements as unknown as SqliteStatement[])
          stmt.run();
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}
