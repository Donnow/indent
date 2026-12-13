import { z } from "zod";
import {
  Conflict,
  syncRepository,
  type Database,
  type Entry,
} from "./repository.ts";
import {
  executeSync,
  InvalidBatch,
  WorkspaceChanged,
  CursorAhead,
} from "./service.ts";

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
    entries: z.array(z.custom<Entry>(validEntry)).min(1),
  }),
]);

// Both transports authenticate before reading the body. The local adapter
// also supports an independent, long-lived "watch" request.
export async function syncResponse(db: Database, input: unknown) {
  const result = command.safeParse(input);
  if (!result.success) {
    const invalidEntry = result.error.issues.some(
      (issue) =>
        issue.path[0] === "entries" && typeof issue.path[1] === "number",
    );
    return invalidEntry
      ? Response.json({ error: "节点编号异常" }, { status: 422 })
      : Response.json({ error: "请求格式无效" }, { status: 400 });
  }
  try {
    return Response.json(await executeSync(syncRepository(db), result.data));
  } catch (err) {
    if (err instanceof InvalidBatch)
      return Response.json({ error: err.message }, { status: 422 });
    if (err instanceof WorkspaceChanged || err instanceof CursorAhead)
      return Response.json({ error: err.message }, { status: 412 });
    if (err instanceof Conflict)
      return Response.json({ error: "同步版本变化" }, { status: 409 });
    console.error("sync failed", err.name);
    return Response.json({ error: "同步服务异常" }, { status: 500 });
  }
}
