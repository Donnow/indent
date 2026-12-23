import { Outline, migrate, validate } from "@indent/shared/domain/model.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
export {
  createAiReader,
  handleMcpRequest,
  type ReaderOptions,
  type AiReader,
} from "../ai/reader.ts";
import { assemble } from "@indent/shared/protocol/wire.js";
import type { Database } from "../storage/repository.ts";

export function loadOutlineFromJson(raw: string): Outline {
  const data = JSON.parse(raw);
  if (data?.version === 2 && Array.isArray(data.rows)) {
    return new Outline(validate(data.rows));
  }
  if (data?.root) {
    return new Outline(validate(migrate(data.root)));
  }
  throw Error("不支持的大纲 JSON 格式");
}

export async function loadOutlineFromSqlite(db: Database): Promise<Outline> {
  const { results } = await db
    .prepare("SELECT id, part, data FROM nodes ORDER BY id, part")
    .all();
  const entries = assemble(results);
  const rows: OutlineNode[] = [];
  for (const [, value] of entries) {
    if (value) rows.push(value as OutlineNode);
  }
  return new Outline(validate(rows));
}
