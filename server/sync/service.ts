import { validate } from "../../shared/domain/model.ts";
import { Conflict, type Entry, type SyncRepository } from "./repository.ts";

type Command =
  | { action: "head" }
  | { action: "receipt"; id: string; op: string }
  | {
      action: "pull";
      id: string;
      cursor: number;
      offset: number;
      rev?: number | null;
    }
  | {
      action: "push";
      id: string;
      cursor: number;
      op: string;
      entries: Entry[];
    };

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
  const seen = new Set<string>();
  for (const [id, node] of command.entries) {
    if (seen.has(id)) throw new InvalidBatch("节点编号异常");
    seen.add(id);
    if (node === null) rows.delete(id);
    else rows.set(id, node);
  }
  try {
    validate([...rows.values()]);
  } catch {
    throw new InvalidBatch("拒绝无效树结构");
  }
  const ack = await repository.commit(state, command.entries, command.op, rows);
  return { ack };
}
