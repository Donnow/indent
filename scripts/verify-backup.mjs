import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { assemble } from "../shared/protocol/wire.js";
import { validate } from "../shared/domain/model.ts";
export function verify(sql) {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=OFF;");
    db.exec(sql);
    if (
      db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").get()
    )
      throw Error("数据库完整性异常");
    for (const name of [
      "accounts",
      "devices",
      "grants",
      "fragments",
      "revisions",
    ]) {
      if (
        !db
          .prepare(
            "SELECT name FROM sqlite_master WHERE name=? AND type='table'",
          )
          .get(name)
      )
        throw Error("备份缺表");
    }
    const accounts = db.prepare("SELECT id FROM accounts").all();
    for (const { id } of accounts) {
      const { rev, count } = db
        .prepare(
          "SELECT COALESCE(max(rev),0) rev, count(*) count FROM revisions WHERE owner=?",
        )
        .get(id);
      if (rev !== count) throw Error("提交历史不连续");
      const parts = db
        .prepare(
          "SELECT id,part,data,rev FROM fragments WHERE owner=? ORDER BY id,part",
        )
        .all(id);
      if (parts.some((p) => p.rev > rev || p.rev < 1))
        throw Error("分片版本不匹配");
      const rows = assemble(parts);
      for (const [key, row] of rows)
        if (row !== null && row.id !== key) throw Error("节点编号不匹配");
      if (rev || parts.length)
        validate([...rows.values()].filter((x) => x !== null));
    }
    return accounts.length;
  } finally {
    db.close();
  }
}
if (import.meta.main) {
  try {
    verify(readFileSync(process.argv[2], "utf8"));
    console.log("SQL 试恢复及逐账号树结构校验通过");
  } catch {
    console.error("备份试恢复失败，停止发布");
    process.exitCode = 1;
  }
}
