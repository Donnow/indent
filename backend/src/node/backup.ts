import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { validate } from "@indent/shared/domain/model.ts";
import { toStoredNode } from "@indent/shared/domain/ops.ts";
import { assemble } from "@indent/shared/protocol/wire.js";
import type { Database } from "../storage/repository.ts";
import { sqlite } from "./sqlite.ts";

export interface BackupResult {
  file: string;
  rev: number;
  workspaceId: string;
  nodeCount: number;
  sha256: string;
  pruned: string[];
}

export async function createSqliteBackup(
  db: Database,
  outDir: string,
  options: { label?: string; keep?: number; now?: Date } = {},
): Promise<BackupResult> {
  const keep = options.keep ?? 14;
  const label = (options.label || "snapshot").replace(/[^a-zA-Z0-9_-]/g, "-");
  const stamp = (options.now || new Date())
    .toISOString()
    .replaceAll(":", "-")
    .replace(/\.\d+Z$/, "Z");

  const meta = await db
    .prepare(
      "SELECT id, coalesce((select max(rev) from commits), 0) rev FROM workspace",
    )
    .first();
  if (typeof meta?.id !== "string" || typeof meta.rev !== "number") {
    throw Error("无效同步库：缺少 workspace 元数据");
  }

  const { results } = await db
    .prepare("SELECT id, part, data FROM nodes ORDER BY id, part")
    .all();
  const entries = assemble(results);
  const rows: unknown[] = [];
  for (const [, value] of entries) {
    if (value) rows.push(value);
  }
  const validated = validate(rows);
  if (!validated.length) throw Error("备份校验失败：节点为空");

  const payload = JSON.stringify(
    {
      version: 3,
      meta: {
        workspaceId: meta.id,
        rev: meta.rev,
        exportedAt: (options.now || new Date()).toISOString(),
        label,
      },
      rows: validated.map(toStoredNode),
    },
    null,
    2,
  );
  const sha256 = createHash("sha256").update(payload).digest("hex");

  mkdirSync(outDir, { recursive: true });
  const baseName = `indent-${label}-v${meta.rev}-${stamp}.json`;
  const target = join(outDir, baseName);
  const temp = target + ".tmp";
  writeFileSync(temp, payload, "utf8");
  renameSync(temp, target);

  const existing = readdirSync(outDir)
    .filter((f) => f.startsWith(`indent-${label}-`) && f.endsWith(".json"))
    .sort();
  const pruned: string[] = [];
  while (existing.length > keep) {
    const oldest = existing.shift()!;
    unlinkSync(join(outDir, oldest));
    pruned.push(oldest);
  }

  return {
    file: target,
    rev: meta.rev,
    workspaceId: meta.id,
    nodeCount: validated.length,
    sha256,
    pruned,
  };
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);

if (isMain) {
  const dbPath = process.argv[2] || process.env.INDENT_DB;
  const outDir = process.argv[3] || process.env.INDENT_BACKUP_DIR || "backups";
  const label = process.env.INDENT_BACKUP_LABEL || "pre-deploy";
  const keep = Number(process.env.INDENT_BACKUP_KEEP || 14);
  if (!dbPath) {
    process.stderr.write(
      "用法: node backend/src/node/backup.ts <sync.sqlite> [backup-dir]\n",
    );
    process.exit(1);
  }
  const db = sqlite(dbPath);
  try {
    const result = await createSqliteBackup(db, outDir, { label, keep });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } finally {
    db.close();
  }
}
