#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { sqlite } from "./sqlite.ts";
import {
  createAiReader,
  handleMcpRequest,
  loadOutlineFromJson,
  loadOutlineFromSqlite,
  type AiReader,
  type JsonRpcRequest,
} from "./aiReader.ts";

export interface RemoteBridgeOptions {
  endpoint: string;
  token: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface RemoteBridgeError {
  code: number;
  message: string;
  httpStatus?: number;
}

export function validateRemoteConfig(env: {
  INDENT_AI_URL?: string;
  INDENT_AI_TOKEN?: string;
  INDENT_DB?: string;
  INDENT_JSON?: string;
}): RemoteBridgeOptions | null {
  const endpoint = env.INDENT_AI_URL;
  if (!endpoint) return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw Error("INDENT_AI_URL 不是合法的 HTTPS 地址");
  }
  if (
    url.protocol !== "https:" ||
    url.pathname !== "/api/ai" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw Error(
      "远程只读 MCP 要求 INDENT_AI_URL 为不含凭据与查询参数的 HTTPS /api/ai 地址",
    );
  }
  if (env.INDENT_DB || env.INDENT_JSON) {
    throw Error(
      "远程模式（INDENT_AI_URL）不能与本地数据源（INDENT_DB / INDENT_JSON）同时设置",
    );
  }
  if (!env.INDENT_AI_TOKEN) {
    throw Error("远程只读 MCP 需要通过 INDENT_AI_TOKEN 提供授权令牌");
  }
  return { endpoint: url.href, token: env.INDENT_AI_TOKEN };
}

function extractServerError(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const record = body as Record<string, unknown>;
  if (typeof record.error === "string" && record.error.trim()) {
    return record.error.trim();
  }
  if (
    record.error &&
    typeof record.error === "object" &&
    typeof (record.error as Record<string, unknown>).message === "string"
  ) {
    return String((record.error as Record<string, unknown>).message).trim();
  }
  return "";
}

export function classifyHttpError(
  status: number,
  body?: unknown,
): RemoteBridgeError {
  const detail = extractServerError(body);
  if (status === 401) {
    return {
      code: -32001,
      httpStatus: 401,
      message: `HTTP 401 未授权：${detail || "授权令牌无效、已撤销、已过期或云端 AI 入口未启用"}`,
    };
  }
  if (status === 403) {
    return {
      code: -32003,
      httpStatus: 403,
      message: `HTTP 403 拒绝访问：${detail || "请求来源或授权范围被服务端拒绝"}`,
    };
  }
  if (status === 400) {
    return {
      code: -32600,
      httpStatus: 400,
      message: `HTTP 400 请求无效：${detail || "JSON-RPC 请求格式错误"}`,
    };
  }
  if (status === 405 || status === 415) {
    return {
      code: -32600,
      httpStatus: status,
      message: `HTTP ${status} 协议不匹配：${detail || "请确认 INDENT_AI_URL 指向 POST /api/ai 且反代透传 application/json"}`,
    };
  }
  if (status === 413) {
    return {
      code: -32600,
      httpStatus: 413,
      message: "HTTP 413 请求体过大：超出 64 KiB 限制",
    };
  }
  if (status === 429) {
    return {
      code: -32004,
      httpStatus: 429,
      message: `HTTP 429 请求过于频繁：${detail || "请稍后重试"}`,
    };
  }
  if (status >= 500) {
    return {
      code: -32002,
      httpStatus: status,
      message: `HTTP ${status} 远程服务异常：${detail || "云端服务暂不可用"}`,
    };
  }
  return {
    code: -32002,
    httpStatus: status,
    message: `HTTP ${status} 请求失败${detail ? `：${detail}` : ""}`,
  };
}

export function classifyTransportError(
  err: unknown,
  timeoutMs = 30000,
): RemoteBridgeError {
  if (err && typeof err === "object") {
    const e = err as {
      name?: string;
      message?: string;
      cause?: { code?: string; message?: string };
    };
    if (e.name === "TimeoutError" || e.name === "AbortError") {
      return {
        code: -32004,
        message: `网络超时（${Math.round(timeoutMs / 1000)}s）：无法在限定时间内连通远程 /api/ai 服务`,
      };
    }
    const rawMsg = e.message || "";
    if (/redirect/i.test(rawMsg)) {
      return {
        code: -32002,
        message: "远程地址发生重定向，已按安全策略拒绝",
      };
    }
    const code = e.cause?.code || "";
    if (code) {
      return {
        code: -32002,
        message: `网络连接失败（${code}）：无法连通远程 /api/ai 服务`,
      };
    }
  }
  return {
    code: -32002,
    message: "网络连接失败：无法连通远程 /api/ai 服务，请检查网络、域名或证书",
  };
}

export async function forwardMcpHttp(
  input: string,
  options: RemoteBridgeOptions,
): Promise<
  | { ok: true; response: Record<string, unknown> | null }
  | { ok: false; error: RemoteBridgeError }
> {
  const timeoutMs = options.timeoutMs ?? 30000;
  const fetchFn = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(options.endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        Authorization: "Bearer " + options.token,
      },
      body: input,
    });
  } catch (err) {
    return { ok: false, error: classifyTransportError(err, timeoutMs) };
  }

  if (response.status === 202 || response.status === 204) {
    return { ok: true, response: null };
  }

  const contentType = response.headers.get("content-type") || "";
  const isJson = contentType.toLowerCase().includes("application/json");
  let parsed: unknown = null;
  if (isJson) {
    try {
      parsed = await response.json();
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    return { ok: false, error: classifyHttpError(response.status, parsed) };
  }

  if (!parsed || typeof parsed !== "object") {
    return {
      ok: false,
      error: {
        code: -32700,
        httpStatus: response.status,
        message: "远程响应不是合法的 JSON-RPC 负载",
      },
    };
  }
  return { ok: true, response: parsed as Record<string, unknown> };
}

export async function handleStdioLine(
  line: string,
  deps: { reader?: AiReader; remote?: RemoteBridgeOptions },
): Promise<Record<string, unknown> | null> {
  const trimmed = line.trim();
  if (!trimmed) return null;

  let req: unknown;
  try {
    req = JSON.parse(trimmed);
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32700,
        message: err instanceof Error ? err.message : "无效 JSON",
      },
    };
  }

  if (!req || typeof req !== "object" || Array.isArray(req)) {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "无效的 JSON-RPC 2.0 请求对象" },
    };
  }

  const rpc = req as JsonRpcRequest;
  const responseId = rpc.id === undefined ? null : rpc.id;

  if (deps.remote) {
    const result = await forwardMcpHttp(trimmed, deps.remote);
    if (result.ok) return result.response;
    const bridgeErr = (result as { ok: false; error: RemoteBridgeError }).error;
    if (rpc.id === undefined && rpc.method?.startsWith("notifications/")) {
      return null;
    }
    return {
      jsonrpc: "2.0",
      id: responseId,
      error: {
        code: bridgeErr.code,
        message: bridgeErr.message,
        ...(bridgeErr.httpStatus != null
          ? { data: { httpStatus: bridgeErr.httpStatus } }
          : {}),
      },
    };
  }

  if (!deps.reader) {
    return {
      jsonrpc: "2.0",
      id: responseId,
      error: { code: -32000, message: "未配置本地或远程数据源" },
    };
  }
  return handleMcpRequest(deps.reader, rpc);
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);

if (isMain) {
  const jsonPath = process.env.INDENT_JSON;
  const dbPath = process.env.INDENT_DB;
  const scopeRootId = process.env.INDENT_SCOPE_ROOT || undefined;

  const remoteConfig = validateRemoteConfig(process.env);
  if (!remoteConfig && !jsonPath && !dbPath) {
    process.stderr.write(
      "请通过 INDENT_AI_URL + INDENT_AI_TOKEN（远程云端）、INDENT_JSON（导出备份路径）或 INDENT_DB（本地同步 SQLite 路径）指定只读数据源。\n",
    );
    process.exit(1);
  }

  const db = !remoteConfig && dbPath ? sqlite(dbPath) : null;
  const reader = !remoteConfig
    ? createAiReader(
        () =>
          jsonPath
            ? loadOutlineFromJson(readFileSync(jsonPath, "utf8"))
            : loadOutlineFromSqlite(db!),
        { scopeRootId },
      )
    : undefined;

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const res = await handleStdioLine(line, {
      reader,
      remote: remoteConfig ?? undefined,
    });
    if (res) process.stdout.write(JSON.stringify(res) + "\n");
  });
  rl.on("close", () => {
    db?.close();
  });
}
