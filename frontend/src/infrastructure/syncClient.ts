import { cloud, authHeaders } from "./account.ts";
import { assemble } from "@indent/shared/protocol/wire.js";
import type { SyncLink } from "@indent/shared/domain/outline.d.ts";

type Endpoint = Pick<SyncLink, "url" | "id" | "cursor">;

export function syncURL(raw: string) {
  const url = new URL(raw, location.origin);
  const local =
    url.hostname === "127.0.0.1" &&
    url.protocol === "http:" &&
    location.hostname === "127.0.0.1";
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/api/sync" ||
    (!local && url.origin !== location.origin)
  )
    throw Error("只允许本站 /api/sync 或本机同步服务");
  return url.href;
}

function post(url: string, secret: string, body: unknown, signal: AbortSignal) {
  return fetch(syncURL(url), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(cloud ? authHeaders() : { Authorization: "Bearer " + secret }),
    },
    credentials: "same-origin",
    redirect: cloud ? "manual" : "error",
    cache: "no-store",
    body: JSON.stringify(body),
    signal,
  });
}

export async function request(
  signal: AbortSignal,
  url: string,
  secret: string,
  body: { action: string; [key: string]: unknown },
) {
  const res = await post(
    url,
    secret,
    body,
    AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  );
  if (
    cloud &&
    ([0, 401, 403].includes(res.status) ||
      res.headers.get("content-type")?.includes("text/html"))
  )
    throw Object.assign(Error("登录过期，请重新登录"), { auth: true });
  if (!res.ok) {
    const msg = (await res.json().catch((): null => null))?.error;
    throw Object.assign(
      Error(
        typeof msg === "string"
          ? msg
          : res.status === 401
            ? "请检查同步密钥"
            : "请求失败 " + res.status,
      ),
      {
        retry: res.status === 409 || res.status >= 500,
        auth: res.status === 401,
      },
    );
  }
  const data = await res.json();
  if (body.action === "head" || body.action === "pull") {
    if (
      typeof data?.id !== "string" ||
      !data.id ||
      !Number.isSafeInteger(data.rev) ||
      data.rev < 0
    )
      throw Error("同步服务响应无效");
  } else if (
    !(body.action === "receipt" && data?.ack === null) &&
    (!Number.isSafeInteger(data?.ack) || data.ack < 1)
  )
    throw Error("缺少写入回执");
  return data;
}

export async function pull(
  signal: AbortSignal,
  config: Endpoint,
  secret: string,
  expected?: number,
) {
  const parts = [];
  let nodeViews: boolean;
  let protocol = 1;
  let offset = 0,
    rev = expected;
  do {
    const data = await request(signal, config.url, secret, {
      action: "pull",
      id: config.id,
      cursor: config.cursor,
      rev,
      offset,
    });
    if (
      data.id !== config.id ||
      data.rev < config.cursor ||
      (rev != null && rev !== data.rev)
    )
      throw Error("同步响应版本无效");
    if (
      !Array.isArray(data.parts) ||
      data.parts.length > 1000 ||
      (data.next !== null &&
        (!Number.isSafeInteger(data.next) ||
          data.next <= offset ||
          data.next !== offset + data.parts.length))
    )
      throw Error("同步分页位置无效");
    for (const part of data.parts) {
      if (
        typeof part?.id !== "string" ||
        !part.id ||
        !Number.isSafeInteger(part.part) ||
        typeof part.data !== "string"
      )
        throw Error("同步分片无效");
      parts.push(part);
    }
    nodeViews = data.nodeViews === 1;
    if (typeof data.protocol === "number") protocol = data.protocol;
    rev = data.rev;
    offset = data.next;
  } while (offset !== null);
  const delta = assemble(parts);
  for (const [id, node] of delta)
    if (node !== null && node?.id !== id) throw Error("同步节点编号异常");
  return { rev, delta, nodeViews, protocol };
}

export async function watchChanges(
  config: Endpoint,
  secret: string,
  signal: AbortSignal,
  refresh: () => void,
) {
  const response = await post(
    config.url,
    secret,
    { action: "watch", cursor: config.cursor },
    signal,
  );
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return;
  }
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value.length) refresh();
    }
  } finally {
    reader.releaseLock();
  }
}
