import { Hono } from "hono";
import { z } from "zod";
import { safeEqual } from "./auth.ts";
import {
  Conflict,
  syncRepository,
  type Database,
  type Entry,
} from "./sync/repository.ts";
import {
  executeSync,
  InvalidBatch,
  WorkspaceChanged,
  CursorAhead,
} from "./sync/service.ts";
type Bindings = {
  DB: Database;
  SYNC_TOKEN: string;
  ASSETS?: { fetch(request: Request): Promise<Response> };
};
const operation = z.string().regex(/^[a-f0-9-]{36}$/);
const cursor = z.number().int().nonnegative();
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("head") }),
  z.object({ action: z.literal("receipt"), id: z.string(), op: operation }),
  z.object({
    action: z.literal("pull"),
    id: z.string(),
    cursor,
    offset: cursor.default(0),
    rev: cursor.nullish(),
  }),
  z.object({
    action: z.literal("push"),
    id: z.string(),
    cursor,
    op: operation,
    entries: z.array(z.unknown()).min(1),
  }),
]);

const worker = new Hono<{ Bindings: Bindings }>();
worker.use("/api/sync", async (c, next) => {
  c.header("Cache-Control", "no-store");
  const token = c.env.SYNC_TOKEN;
  if (
    !token ||
    token.length < 32 ||
    !safeEqual(c.req.header("authorization"), "Bearer " + token)
  )
    return c.json({ error: "请检查同步密钥" }, 401);
  if (c.req.method !== "POST") return c.json({ error: "仅允许 POST" }, 405);
  await next();
});
worker.post("/api/sync", async (c) => {
  const result = command.safeParse(
    await c.req.json<unknown>().catch((): null => null),
  );
  if (!result.success) return c.json({ error: "请求格式无效" }, 400);
  const body = result.data;
  const repository = syncRepository(c.env.DB);
  if (body.action === "push") {
    if (!body.entries.every(validEntry))
      return c.json({ error: "节点编号异常" }, 422);
    return c.json(
      await executeSync(repository, { ...body, entries: body.entries }),
    );
  }
  return c.json(await executeSync(repository, body));
});
function validEntry(value: unknown): value is Entry {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [key, x] = value;
  return (
    typeof key === "string" &&
    key.length > 0 &&
    key.length <= 256 &&
    (x === null || (typeof x === "object" && !Array.isArray(x) && x.id === key))
  );
}
worker.onError((err, c) => {
  if (err instanceof InvalidBatch) return c.json({ error: err.message }, 422);
  if (err instanceof WorkspaceChanged || err instanceof CursorAhead)
    return c.json({ error: err.message }, 412);
  if (err instanceof Conflict) return c.json({ error: "同步版本变化" }, 409);
  console.error("sync failed", err.name);
  return c.json({ error: "同步服务异常" }, 500);
});
worker.all("*", (c) => c.env.ASSETS?.fetch(c.req.raw) ?? c.notFound());
export default worker;
export async function api(request: Request, db: Database, token: string) {
  return worker.fetch(request, { DB: db, SYNC_TOKEN: token });
}
