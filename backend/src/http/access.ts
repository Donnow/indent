import { authorized } from "../auth.ts";

export function checkAccess(
  request: Request,
  headers: Headers,
  token: string,
  origin?: string,
) {
  if (origin) {
    const requestOrigin = request.headers.get("origin");
    if (requestOrigin && requestOrigin !== origin)
      return new Response(null, { status: 403, headers });
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Headers", "content-type,authorization");
    headers.set("Access-Control-Allow-Methods", "POST,OPTIONS");
    headers.set("Vary", "Origin");
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers });
  }

  if (!authorized(request.headers.get("authorization"), token))
    return Response.json({ error: "请检查同步密钥" }, { status: 401, headers });
  if (request.method !== "POST")
    return Response.json({ error: "仅允许 POST" }, { status: 405, headers });
}
