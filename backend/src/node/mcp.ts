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

const endpoint = process.env.INDENT_AI_URL;
if (endpoint) {
  const url = new URL(endpoint);
  if (
    url.protocol !== "https:" ||
    url.pathname !== "/api/ai" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    dbPath ||
    jsonPath ||
    !process.env.INDENT_AI_TOKEN ||
    !process.env.CF_ACCESS_CLIENT_ID ||
    !process.env.CF_ACCESS_CLIENT_SECRET
  )
    throw Error(
      "远程只读 MCP 需要独立的 HTTPS 地址、授权令牌和 Access 服务凭据",
    );
}
async function remote(input: string) {
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(30000),
    headers: {
      "content-type": "application/json",
      Authorization: "Bearer " + process.env.INDENT_AI_TOKEN,
      "CF-Access-Client-Id": process.env.CF_ACCESS_CLIENT_ID,
      "CF-Access-Client-Secret": process.env.CF_ACCESS_CLIENT_SECRET,
    },
    body: input,
  });
  if (!response.ok) throw Error("远程只读授权失败");
  return response.status === 204 ? null : response.json();
}
if (!endpoint && !jsonPath && !dbPath) {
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
    const res = endpoint
      ? await remote(trimmed).catch(() => ({
          jsonrpc: "2.0",
          id: req.id,
          error: { code: -32000, message: "远程服务不可用或授权已失效" },
        }))
      : await handleMcpRequest(reader, req);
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
