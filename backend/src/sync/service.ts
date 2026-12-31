import { validate } from "@indent/shared/domain/model.ts";
import { toStoredNode } from "@indent/shared/domain/ops.ts";
import type { Entry } from "@indent/shared/protocol/parts.ts";
import { Conflict, type SyncRepository } from "./storage.ts";

import type { Command } from "./schema.ts";

export async function hasChanges(
  repository: Pick<SyncRepository, "head">,
  cursor: number,
) {
  return (await repository.head()).rev !== cursor;
}

export class WorkspaceChanged extends Error {}
export class CursorAhead extends Error {}
export class InvalidBatch extends Error {}

export async function executeSync(
  repository: SyncRepository,
  command: Command,
) {
  const state = await repository.head();
  if (command.action === "head") return state;
  if (command.id !== state.id)
    throw new WorkspaceChanged("同步库已更换，请重新连接");

  // A replay of a committed push still has the old cursor.
  if (command.action === "receipt" || command.action === "push") {
    const ack = await repository.receipt(command.op);
    if (ack !== null || command.action === "receipt") return { ack };
  }
  if (command.cursor > state.rev)
    throw new CursorAhead("远端版本回退，已停止同步");

  if (command.action === "pull") {
    if (command.rev != null && command.rev !== state.rev) throw new Conflict();
    const page = await repository.page(command.cursor, command.offset);
    const latest = await repository.head();
    if (latest.rev !== state.rev || latest.id !== state.id)
      throw new Conflict();
    return { ...state, ...page };
  }

  if (command.cursor !== state.rev) throw new Conflict();
  const rows = new Map(await repository.snapshot(state));
  if (
    command.protocol !== 2 &&
    [...rows.values()].some(
      (x) => x && typeof x === "object" && "rank" in x && !("c" in x),
    )
  )
    throw new InvalidBatch("此库已使用协议 v2 排序模型，请升级客户端后同步");
  if (
    !command.nodeViews &&
    [...rows.values()].some(
      (x) => x && typeof x === "object" && ("view" in x || "property" in x),
    )
  )
    throw new InvalidBatch("此库已使用节点视图，请升级客户端后同步");
  const seen = new Set<string>();
  for (const [id] of command.entries) {
    if (seen.has(id)) throw new InvalidBatch("节点编号异常");
    seen.add(id);
  }

  let commitEntries: Entry[] = command.entries;
  if (
    command.protocol === 2 &&
    rows.size > 0 &&
    [...rows.values()].some((x) => x && typeof x === "object" && "c" in x)
  ) {
    let upgraded;
    try {
      upgraded = validate([...rows.values()]).map(toStoredNode);
    } catch {
      throw new InvalidBatch("现有同步库结构异常，请先导出备份");
    }
    rows.clear();
    const extra: Entry[] = [];
    for (const node of upgraded) {
      const record: Record<string, unknown> = { ...node };
      rows.set(node.id, record);
      if (!seen.has(node.id)) extra.push([node.id, record]);
    }
    commitEntries = [...extra, ...command.entries];
  }

  for (const [id, node] of command.entries) {
    if (node === null) rows.delete(id);
    else rows.set(id, node);
  }
  try {
    validate([...rows.values()]);
  } catch {
    throw new InvalidBatch("拒绝无效树结构");
  }
  const ack = await repository.commit(state, commitEntries, command.op, rows);
  return { ack };
}
