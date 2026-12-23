import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { sqlite } from "./sqlite.ts";
import {
  createAiReader,
  handleMcpRequest,
  loadOutlineFromJson,
  loadOutlineFromSqlite,
} from "./aiReader.ts";

const jsonPath = process.env.INDENT_JSON;
const dbPath = process.env.INDENT_DB;
const scopeRootId = process.env.INDENT_SCOPE_ROOT || undefined;

if (!jsonPath && !dbPath) {
  process.stderr.write(
    "请通过 INDENT_JSON（导出备份路径）或 INDENT_DB（本地同步 SQLite 路径）指定只读数据源。\n",
  );
  process.exit(1);
}

const db = dbPath ? sqlite(dbPath) : null;
const reader = createAiReader(
  () =>
    jsonPath
      ? loadOutlineFromJson(readFileSync(jsonPath, "utf8"))
      : loadOutlineFromSqlite(db!),
  { scopeRootId },
);

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed);
    const res = await handleMcpRequest(reader, req);
    if (res) process.stdout.write(JSON.stringify(res) + "\n");
  } catch (err) {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32700,
          message: err instanceof Error ? err.message : "无效 JSON",
        },
      }) + "\n",
    );
  }
});
rl.on("close", () => {
  db?.close();
});
