export const cloud = import.meta.env.VITE_PRIVATE_CLOUD === "1";
export interface Device {
  id: string;
  label: string;
  expires: number;
}
export interface UserSummary {
  id: string;
  username: string;
  email: string;
  role: "admin" | "user";
  enabled: 0 | 1;
}
export interface Account extends Omit<UserSummary, "enabled"> {
  device: string;
  devices: Device[];
  aiEnabled: boolean;
  grants: (Device & { root: string; used: number | null })[];
}
export interface AiConnectionResult {
  ok: boolean;
  status?: number;
  protocolVersion?: string;
  nodeCount?: number;
  scopeTitle?: string;
  latencyMs?: number;
  text: string;
}
let owner = "";
export const accountId = () => owner;
export const dbName = () =>
  owner ? "indent-private-" + owner : "wf-outline-1212";
export const prefKey = () =>
  owner ? "indent-view-" + owner : "wf-outline-view-v2";
export const offlineKey = "indent-offline-v1";
export function allowOffline(id: string) {
  localStorage.setItem(
    offlineKey,
    JSON.stringify({ id, until: Date.now() + 86400000 }),
  );
}
export function forgetOffline() {
  localStorage.removeItem(offlineKey);
}
export function acceptAccount(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("账号标识无效");
  owner = id;
}
export function trustedOffline() {
  if (navigator.onLine) return "";
  try {
    const grant = JSON.parse(localStorage.getItem(offlineKey));
    return grant?.until > Date.now() ? String(grant.id) : "";
  } catch {
    return "";
  }
}
export const authHeaders = () => ({ "X-Indent-Account": owner });
export async function accountRequest<T = Account>(
  action: string,
  fields: Record<string, unknown> = {},
): Promise<T> {
  const response = await fetch("/api/account", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
    redirect: "manual",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ ...fields, action }),
  });
  const isJson = response.headers
    .get("Content-Type")
    ?.includes("application/json");
  if (!response.ok || !isJson) {
    let message =
      response.status === 403
        ? "当前账号或权限不匹配"
        : response.status === 429
          ? "尝试过于频繁，请稍后再试"
          : "需要重新登录或检查网络";
    if (isJson) {
      const body = await response.json().catch((): null => null);
      if (typeof body?.error === "string" && body.error) message = body.error;
    }
    throw Object.assign(Error(message), {
      auth: (response.ok && !isJson) || [0, 401, 403].includes(response.status),
    });
  }
  const data = await response.json();
  if (action === "me" && owner && data.id !== owner)
    throw Object.assign(Error("账号已切换"), { auth: true });
  return data;
}

function parseAiErrorMessage(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const record = body as Record<string, unknown>;
  if (typeof record.error === "string" && record.error.trim())
    return record.error.trim();
  if (
    record.error &&
    typeof record.error === "object" &&
    typeof (record.error as Record<string, unknown>).message === "string"
  )
    return String((record.error as Record<string, unknown>).message).trim();
  return "";
}

function classifyAiHttpFailure(
  status: number,
  body: unknown,
): AiConnectionResult {
  const detail = parseAiErrorMessage(body);
  if (status === 401)
    return {
      ok: false,
      status,
      text: `✕ HTTP 401 Unauthorized · ${detail || "令牌无效、已撤销或账号密码变更导致旧授权失效（请重新签发并替换配置中的 Token）"}`,
    };
  if (status === 403)
    return {
      ok: false,
      status,
      text: `✕ HTTP 403 Forbidden · ${detail || "请求超出授权范围或被服务端拒绝"}`,
    };
  if (status === 405 || status === 415)
    return {
      ok: false,
      status,
      text: `✕ HTTP ${status} · ${detail || "请检查反向代理是否透传 POST /api/ai 与 JSON 请求头"}`,
    };
  if (status >= 500)
    return {
      ok: false,
      status,
      text: `✕ HTTP ${status} 服务端异常 · ${detail || "无法连通 /api/ai，请检查域名与反向代理设置"}`,
    };
  return {
    ok: false,
    status,
    text: `✕ HTTP ${status} · ${detail || "连接校验失败"}`,
  };
}

async function postAiRpc(
  token: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch,
) {
  const response = await fetchImpl("/api/ai", {
    method: "POST",
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify(payload),
  });
  if (response.type === "opaqueredirect" || response.status === 0) {
    return {
      ok: false as const,
      result: {
        ok: false,
        text: "✕ 连接被重定向或阻断 · 已按安全策略拦截",
      },
    };
  }
  const isJson = response.headers
    .get("Content-Type")
    ?.toLowerCase()
    .includes("application/json");
  const body = isJson ? await response.json().catch((): null => null) : null;
  if (!response.ok) {
    return {
      ok: false as const,
      result: classifyAiHttpFailure(response.status, body),
    };
  }
  return {
    ok: true as const,
    status: response.status,
    body: body as Record<string, unknown> | null,
  };
}

export async function testAiConnection(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AiConnectionResult> {
  const started = performance.now();
  try {
    const init = await postAiRpc(
      token,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "indent-web-diagnostics", version: "0.2.0" },
        },
      },
      fetchImpl,
    );
    if (!init.ok) return init.result;
    const initResult = init.body?.result as
      { protocolVersion?: string } | undefined;
    if (!initResult?.protocolVersion) {
      return {
        ok: false,
        status: init.status,
        text: "✕ 协议响应异常 · 服务端未返回有效的 MCP initialize 结果",
      };
    }

    const pagesRes = await postAiRpc(
      token,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "list_pages", arguments: { maxDepth: 10 } },
      },
      fetchImpl,
    );
    if (!pagesRes.ok) return pagesRes.result;
    const callResult = pagesRes.body?.result as
      { isError?: boolean; content?: { text?: string }[] } | undefined;
    const textPayload = callResult?.content?.[0]?.text || "";
    if (callResult?.isError) {
      return {
        ok: false,
        status: 403,
        text: `✕ 授权范围不可读 · ${textPayload || "目标节点尚未同步至云端或已超出授权子树范围"}`,
      };
    }

    let nodeCount = 0;
    let scopeTitle = "授权子树";
    try {
      const pages = JSON.parse(textPayload);
      if (Array.isArray(pages)) {
        nodeCount = pages.length;
        if (typeof pages[0]?.title === "string" && pages[0].title)
          scopeTitle = pages[0].title;
      }
    } catch {
      // Keep fallback count when server returns non-JSON summary.
    }
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    return {
      ok: true,
      status: 200,
      protocolVersion: initResult.protocolVersion,
      nodeCount,
      scopeTitle,
      latencyMs,
      text: `✓ 连接正常 · protocolVersion: ${initResult.protocolVersion} · 授权子树「${scopeTitle}」可读 ${nodeCount} 个节点 · 延迟 ${latencyMs}ms`,
    };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError")
    ) {
      return {
        ok: false,
        text: "✕ 网络超时 · 无法在限定时间内连通 /api/ai，请检查域名与反向代理设置",
      };
    }
    return {
      ok: false,
      text: "✕ 网络连接失败 · 无法连通 /api/ai，请检查网络连接",
    };
  }
}
