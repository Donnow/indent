import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { sqlite } from "../src/node/sqlite.ts";
import { syncRepository } from "../src/storage/repository.ts";
import { createSqliteBackup } from "../src/node/backup.ts";

test("部署前与定时备份导出校验通过的 JSON 快照并按保留份数轮转", async () => {
  const dir = mkdtempSync(join(tmpdir(), "indent-backup-"));
  const db = sqlite();
  try {
    const repo = syncRepository(db);
    const state = await repo.head();
    const entries: [string, Record<string, unknown>][] = [
      ["home", { id: "home", p: null, c: ["a"], t: "首页" }],
      ["a", { id: "a", p: "home", c: [], t: "重要笔记" }],
    ];
    await repo.commit(state, entries, "op-backup-1", new Map(entries));

    const r1 = await createSqliteBackup(db, dir, {
      label: "pre-deploy",
      keep: 2,
      now: new Date("2026-12-20T00:00:01Z"),
    });
    const r2 = await createSqliteBackup(db, dir, {
      label: "pre-deploy",
      keep: 2,
      now: new Date("2026-12-20T00:00:02Z"),
    });
    const r3 = await createSqliteBackup(db, dir, {
      label: "pre-deploy",
      keep: 2,
      now: new Date("2026-12-20T00:00:03Z"),
    });

    assert.equal(r1.nodeCount, 2);
    assert.equal(r2.pruned.length, 0);
    assert.equal(r3.pruned.length, 1);

    const saved = JSON.parse(readFileSync(r3.file, "utf8"));
    assert.equal(saved.version, 2);
    assert.equal(saved.meta.rev, 1);
    assert.equal(saved.rows.length, 2);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
