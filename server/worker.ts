import { Hono } from "hono";
import { authorized } from "./auth.ts";
import type { Database } from "./sync/repository.ts";
import { syncResponse } from "./sync/route.ts";

type Bindings = {
  DB: Database;
  SYNC_TOKEN: string;
  ASSETS?: { fetch(request: Request): Promise<Response> };
};
const worker = new Hono<{ Bindings: Bindings }>();
worker.all("/api/sync", async (c) => {
  c.header("Cache-Control", "no-store");
  if (!authorized(c.req.header("authorization"), c.env.SYNC_TOKEN))
    return c.json({ error: "请检查同步密钥" }, 401);
  if (c.req.method !== "POST") return c.json({ error: "仅允许 POST" }, 405);
  return syncResponse(
    c.env.DB,
    await c.req.json<unknown>().catch((): null => null),
  );
});
worker.all("*", (c) => c.env.ASSETS?.fetch(c.req.raw) ?? c.notFound());
export default worker;
