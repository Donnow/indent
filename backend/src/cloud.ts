// Deliberately separate from the local Bearer-token Worker.
import type { Settings } from "./cloud/access.ts";
import { userRequest, aiRequest, reject } from "./cloud/accounts.ts";
import type { Database } from "./storage/repository.ts";
import { readJsonBody, PayloadTooLarge } from "./http/body.ts";
export interface Bindings extends Settings {
  DB: Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
}
async function route(request: Request, env: Bindings) {
  const url = new URL(request.url);
  if (url.origin !== env.APP_ORIGIN || url.protocol !== "https:" || !env.DB)
    return reject();
  if (!url.pathname.startsWith("/api/")) {
    if (!["GET", "HEAD"].includes(request.method)) return reject();
    return env.ASSETS.fetch(
      new Request(request.url, { method: request.method }),
    );
  }
  const contentType = request.headers
    .get("Content-Type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (url.pathname === "/api/ai") {
    if (request.method !== "POST") {
      return new Response(
        JSON.stringify({
          error: "仅支持 POST /api/ai（Streamable HTTP JSON-RPC 2.0）",
        }),
        {
          status: 405,
          headers: {
            "Content-Type": "application/json",
            Allow: "POST",
          },
        },
      );
    }
    if (contentType !== "application/json")
      return reject(415, "请使用 Content-Type: application/json");
    return aiRequest(env.DB, env, request, await readJsonBody(request, 65536));
  }
  if (request.method !== "POST" || contentType !== "application/json")
    return reject(405);
  if (
    request.headers.get("Origin") !== env.APP_ORIGIN ||
    !["/api/account", "/api/sync"].includes(url.pathname)
  )
    return reject();
  const sync = url.pathname === "/api/sync";
  return userRequest(
    env.DB,
    request,
    sync ? undefined : await readJsonBody(request, 8192),
    sync,
    env.AI_ENABLED === "true",
  );
}
export async function cloud(request: Request, env: Bindings) {
  const response = await route(request, env).catch((err) =>
    reject(err instanceof PayloadTooLarge ? 413 : 500),
  );
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set(
    "Content-Security-Policy",
    "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:",
  );
  return new Response(response.body, { status: response.status, headers });
}
export default {
  fetch: (request: Request, env: Bindings) => cloud(request, env),
};
