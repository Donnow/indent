import { Hono } from "hono";
import { z } from "zod";
import { safeEqual } from "./auth.ts";
import {
  head,
  page,
  snapshot,
  persist,
  Conflict,
  type Database,
  type Entry,
} from "./sync/repository.ts";
import { validate } from "../shared/domain/model.ts";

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
  const body = result.data,
    db = c.env.DB,
    state = await head(db);
  if (body.action === "head") return c.json(state);
  if (body.id !== state.id)
    return c.json({ error: "同步库已更换，请重新连接" }, 412);
  if (body.action === "receipt" || body.action === "push") {
    const receipt = await db
      .prepare("SELECT rev FROM commits WHERE op=?")
      .bind(body.op)
      .first();
    if (receipt || body.action === "receipt")
      return c.json({ ack: receipt?.rev ?? null });
  }
  if (body.cursor > state.rev)
    return c.json({ error: "远端版本回退，已停止同步" }, 412);
  if (body.action === "pull") {
    if (body.rev != null && body.rev !== state.rev) throw new Conflict();
    const data = await page(db, body.cursor, body.offset);
    if ((await head(db)).rev !== state.rev) throw new Conflict();
    return c.json({ ...state, ...data });
  }
  if (body.cursor !== state.rev) throw new Conflict();
  const rows = new Map(await snapshot(db, state)),
    seen = new Set<string>();
  for (const entry of body.entries) {
    if (!validEntry(entry) || seen.has(entry[0]))
      return c.json({ error: "节点编号异常" }, 422);
    const [key, x] = entry;
    seen.add(key);
    if (x === null) rows.delete(key);
    else rows.set(key, x);
  }
  try {
    validate([...rows.values()]);
  } catch {
    return c.json({ error: "拒绝无效树结构" }, 422);
  }
  return c.json({
    ack: await persist(db, state, body.entries as Entry[], body.op, rows),
  });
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
  if (err instanceof Conflict) return c.json({ error: "同步版本变化" }, 409);
  console.error("sync failed", err.name);
  return c.json({ error: "同步服务异常" }, 500);
});
worker.all("*", (c) => c.env.ASSETS?.fetch(c.req.raw) ?? c.notFound());
export default worker;
export async function api(request: Request, db: Database, token: string) {
  return worker.fetch(request, { DB: db, SYNC_TOKEN: token });
}
