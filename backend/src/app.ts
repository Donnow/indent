import { Hono } from "hono";
import { checkAccess } from "./http/access.ts";
import type { SyncRepository } from "./sync/storage.ts";
import { readJsonBody, PayloadTooLarge } from "./http/body.ts";
import { syncResponse } from "./sync/route.ts";
import type { ChangeNotifier } from "./notifier.ts";

export interface SyncAppOptions {
  repository?: SyncRepository;
  token?: string;
  origin?: string;
  maxBodyBytes?: number;
  notifier?: ChangeNotifier;
}

export function createSyncApp(options: SyncAppOptions = {}) {
  const app = new Hono<{ Bindings: SyncAppOptions }>();

  app.all("/api/sync", async (c) => {
    const { repository, token, origin, maxBodyBytes, notifier } = {
      ...c.env,
      ...options,
    };
    const extraHeaders = new Headers({ "Cache-Control": "no-store" });
    const denied = checkAccess(c.req.raw, extraHeaders, token ?? "", origin);
    if (denied) return denied;
    if (!repository)
      return Response.json(
        { error: "同步存储未配置" },
        { status: 500, headers: extraHeaders },
      );

    let body: unknown;
    try {
      body = await readJsonBody(c.req.raw, maxBodyBytes);
    } catch (err) {
      if (err instanceof PayloadTooLarge) {
        return Response.json(
          { error: "请求体过大" },
          {
            status: 413,
            headers: extraHeaders,
          },
        );
      }
      throw err;
    }

    const reply = await syncResponse(repository, body, {
      notifier,
      signal: c.req.raw.signal,
    });
    const headers = new Headers(reply.headers);
    for (const [k, v] of extraHeaders) headers.set(k, v);
    return new Response(reply.body, { status: reply.status, headers });
  });

  return app;
}
