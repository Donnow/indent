import assert from "node:assert/strict";
import { test } from "vitest";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { sqlite } from "../src/node/sqlite.ts";
import { syncRepository } from "../src/storage/repository.ts";
import {
  createAiReader,
  handleMcpRequest,
  loadOutlineFromJson,
  loadOutlineFromSqlite,
} from "../src/node/aiReader.ts";

const SAMPLE_ROWS: OutlineNode[] = [
  { id: "home", p: null, c: ["pub", "priv"], t: "我的工作区" },
  { id: "pub", p: "home", c: ["t1", "t2", "img"], t: "公开知识库", star: true },
  {
    id: "t1",
    p: "pub",
    c: [],
    t: "整理 MCP 方案",
    note: "支持只读子树检索",
    task: true,
    done: false,
  },
  { id: "t2", p: "pub", c: [], t: "完成品牌更名", task: true, done: true },
  {
    id: "img",
    p: "pub",
    c: [],
    t: "流程图",
    kind: "image",
    image:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  },
  { id: "priv", p: "home", c: ["diary"], t: "私密日记" },
  { id: "diary", p: "priv", c: [], t: "绝密内容", task: true, done: false },
];

test("MCP 只读服务支持从 JSON 与 SQLite 读取大纲并自动省略图片数据", async () => {
  const fromJson = loadOutlineFromJson(
    JSON.stringify({ version: 2, rows: SAMPLE_ROWS }),
  );
  assert.equal(fromJson.rows.size, SAMPLE_ROWS.length);

  const db = sqlite();
  try {
    const repo = syncRepository(db);
    const state = await repo.head();
    const entries = SAMPLE_ROWS.map(
      (row): [string, Record<string, unknown>] => [row.id, { ...row }],
    );
    await repo.commit(state, entries, "op-1", new Map(entries));
    const reader = createAiReader(() => loadOutlineFromSqlite(db));

    const init = await handleMcpRequest(reader, {
      id: 1,
      method: "initialize",
    });
    assert.ok(init && "result" in init);

    const list = await handleMcpRequest(reader, {
      id: 2,
      method: "tools/list",
    });
    assert.equal((list!.result as { tools: unknown[] }).tools.length, 4);

    const sub = await handleMcpRequest(reader, {
      id: 3,
      method: "tools/call",
      params: { name: "get_subtree", arguments: { nodeId: "pub" } },
    });
    const text = (sub!.result as { content: { text: string }[] }).content[0]
      .text;
    assert.match(text, /<outline id="pub" path="我的工作区 \/ 公开知识库"/);
    assert.match(text, /\[图片: 流程图\]/);
    assert.doesNotMatch(text, /iVBORw0KGgo/);

    const todos = await handleMcpRequest(reader, {
      id: 4,
      method: "tools/call",
      params: { name: "list_todos", arguments: { filter: "open" } },
    });
    const todoList = JSON.parse(
      (todos!.result as { content: { text: string }[] }).content[0].text,
    );
    assert.equal(todoList.length, 2);
  } finally {
    db.close();
  }
});

test("配置 scopeRootId 后严格隔离范围外私密节点", async () => {
  const outline = loadOutlineFromJson(
    JSON.stringify({ version: 2, rows: SAMPLE_ROWS }),
  );
  const reader = createAiReader(() => outline, { scopeRootId: "pub" });

  const searchPriv = await reader.searchOutline("绝密");
  assert.equal(searchPriv.length, 0);

  const searchPub = await reader.searchOutline("MCP");
  assert.equal(searchPub.length, 1);
  assert.equal(searchPub[0].id, "t1");

  const openTodos = await reader.listTodos("open");
  assert.deepEqual(
    openTodos.map((x) => x.id),
    ["t1"],
  );

  const denied = await handleMcpRequest(reader, {
    id: 9,
    method: "tools/call",
    params: { name: "get_subtree", arguments: { nodeId: "priv" } },
  });
  assert.equal((denied!.result as { isError?: boolean }).isError, true);
});
