import { command } from "./schema.ts";
import { watchResponse } from "../http/watch.ts";
import { Conflict, type SyncRepository } from "./storage.ts";
import {
  executeSync,
  hasChanges,
  InvalidBatch,
  WorkspaceChanged,
  CursorAhead,
} from "./service.ts";
import type { ChangeNotifier } from "../notifier.ts";

export interface SyncRouteOptions {
  notifier?: ChangeNotifier;
  signal?: AbortSignal;
}

export async function syncResponse(
  repository: SyncRepository,
  input: unknown,
  options: SyncRouteOptions = {},
) {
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
  const parsed = result.data;
  if (parsed.action === "watch") {
    if (!options.notifier)
      return Response.json(
        { error: "当前服务不支持实时通知" },
        { status: 400 },
      );
    return watchResponse(
      () => hasChanges(repository, parsed.cursor),
      options.notifier,
      options.signal,
    );
  }
  try {
    const payload = await executeSync(repository, parsed);
    if (parsed.action === "head")
      return Response.json({
        ...payload,
        protocol: 2,
        ...(options.notifier ? { live: true } : {}),
      });
    if (parsed.action === "pull")
      return Response.json({ ...payload, protocol: 2, nodeViews: 1 });
    if (parsed.action === "push") options.notifier?.notify();
    return Response.json(payload);
  } catch (err) {
    if (err instanceof InvalidBatch)
      return Response.json({ error: err.message }, { status: 422 });
    if (err instanceof WorkspaceChanged || err instanceof CursorAhead)
      return Response.json({ error: err.message }, { status: 412 });
    if (err instanceof Conflict)
      return Response.json({ error: "同步版本变化" }, { status: 409 });
    console.error("sync failed", err instanceof Error ? err.name : "Unknown");
    return Response.json({ error: "同步服务异常" }, { status: 500 });
  }
}
