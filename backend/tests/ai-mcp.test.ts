import assert from "node:assert/strict";
import { test } from "vitest";
import type {
  OutlineNode,
  StoredNode,
} from "@indent/shared/domain/outline.d.ts";
import { sqlite } from "../src/node/sqlite.ts";
import { syncRepository } from "../src/storage/repository.ts";
import {
  createAiReader,
  handleMcpRequest,
  loadOutlineFromJson,
  loadOutlineFromSqlite,
} from "../src/node/aiReader.ts";
import {
  forwardMcpHttp,
  handleStdioLine,
  validateRemoteConfig,
} from "../src/node/mcp.ts";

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

const RICH_ROWS: OutlineNode[] = [
  { id: "home", p: null, c: ["proj", "priv"], t: "我的工作区" },
  {
    id: "proj",
    p: "home",
    c: ["meta", "tbl", "math1", "note1", "note2", "note3"],
    t: "产品规划",
    note: "Q1 目标 #工作",
  },
  {
    id: "meta",
    p: "proj",
    c: [],
    t: "v2.0 #发布",
    property: { id: "p-ver", name: "版本" },
  },
  {
    id: "tbl",
    p: "proj",
    c: ["r1", "r2"],
    t: "需求台账",
    note: "按优先级排序",
    view: {
      mode: "table",
      columns: [
        { id: "title", name: "需求名称", width: 200, align: "left" },
        { id: "c-owner", name: "负责人", width: 140, align: "center" },
        { id: "c-status", name: "状态", width: 140, align: "right" },
      ],
    },
  },
  {
    id: "r1",
    p: "tbl",
    c: ["r1-owner", "r1-status", "r1-sub"],
    t: "MCP 接入改造 #工作",
    note: "本周联调",
    task: true,
    done: false,
  },
  {
    id: "r1-owner",
    p: "r1",
    c: [],
    t: "Alice",
    property: { id: "c-owner", name: "负责人" },
  },
  {
    id: "r1-status",
    p: "r1",
    c: [],
    t: "进行中",
    property: { id: "c-status", name: "状态" },
  },
  {
    id: "r1-sub",
    p: "r1",
    c: [],
    t: "补充客户端配置模板",
  },
  {
    id: "r2",
    p: "tbl",
    c: ["r2-owner", "r2-status"],
    t: "移动端编辑条 #移动端",
    task: true,
    done: true,
  },
  {
    id: "r2-owner",
    p: "r2",
    c: [],
    t: "Bob",
    property: { id: "c-owner", name: "负责人" },
  },
  {
    id: "r2-status",
    p: "r2",
    c: ["r2-status-detail"],
    t: "已上线",
    property: { id: "c-status", name: "状态" },
  },
  {
    id: "r2-status-detail",
    p: "r2-status",
    c: [],
    t: "灰度 100%",
  },
  {
    id: "math1",
    p: "proj",
    c: [],
    t: "E = mc^2",
    kind: "math",
  },
  {
    id: "note1",
    p: "proj",
    c: ["note1-a"],
    t: "架构评审 #工作",
    task: true,
    done: false,
  },
  { id: "note1-a", p: "note1", c: [], t: "评审纪要细节" },
  {
    id: "note2",
    p: "proj",
    c: [],
    t: "性能压测 #工作",
    task: true,
    done: false,
  },
  {
    id: "note3",
    p: "proj",
    c: [],
    t: "设计走查 #工作",
    task: true,
    done: true,
  },
  { id: "priv", p: "home", c: ["secret"], t: "私人空间" },
  {
    id: "secret",
    p: "priv",
    c: [],
    t: "私密计划 #工作",
    task: true,
    done: false,
  },
];

test("MCP 只读服务支持从 JSON 与 SQLite 读取大纲并自动省略图片数据", async () => {
  const fromJson = loadOutlineFromJson(
    JSON.stringify({ version: 2, rows: SAMPLE_ROWS }),
  );
  assert.equal(fromJson.rows.size, SAMPLE_ROWS.length);

  const v3Rows: StoredNode[] = [
    { id: "home", p: null, rank: "", t: "工作区" },
    { id: "a", p: "home", rank: "V", t: "节点 A" },
  ];
  const fromV3 = loadOutlineFromJson(
    JSON.stringify({ version: 3, rows: v3Rows }),
  );
  assert.equal(fromV3.rows.size, 2);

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

test("get_subtree 完整输出属性节点、统一节点表格、备注、嵌套子项与数学公式", async () => {
  const outline = loadOutlineFromJson(
    JSON.stringify({ version: 2, rows: RICH_ROWS }),
  );
  const reader = createAiReader(() => outline, { scopeRootId: "proj" });

  const text = await reader.getSubtree("proj", 5, true);
  // 独立属性节点保留字段名与值
  assert.match(text, /- 版本：v2\.0 #发布 \(id:meta\)/);
  // 统一节点表格保留列名、对齐和投影单元格
  assert.match(
    text,
    /- 需求台账 \[表格: 需求名称 \| 负责人 \| 状态\] \(id:tbl\)/,
  );
  assert.match(text, /> 按优先级排序/);
  assert.match(text, /\| 需求名称 \| 负责人 \| 状态 \|/);
  assert.match(text, /\| --- \| :---: \| ---: \|/);
  assert.match(text, /\| \[ \] MCP 接入改造 #工作 \| Alice \| 进行中 \|/);
  assert.match(text, /\| \[x\] 移动端编辑条 #移动端 \| Bob \| 已上线 \|/);
  // 表格记录的备注、非属性子项以及带子项的属性均不丢失
  assert.match(text, /- MCP 接入改造 #工作 \(id:r1\)/);
  assert.match(text, /> 本周联调/);
  assert.match(text, /- 补充客户端配置模板 \(id:r1-sub\)/);
  assert.match(text, /- 状态：已上线 \(id:r2-status\)/);
  assert.match(text, /- 灰度 100% \(id:r2-status-detail\)/);
  // 数学公式节点正常输出
  assert.match(text, /\$\$\n\s+E = mc\^2\n\s+\$\$/);
});

test("get_subtree 支持 maxNodes 与 maxChars 截断并给出继续读取提示", async () => {
  const rows: OutlineNode[] = [
    { id: "home", p: null, c: ["root"], t: "工作区" },
    {
      id: "root",
      p: "home",
      c: Array.from({ length: 12 }, (_, i) => `n${i}`),
      t: "大型章节",
    },
    ...Array.from({ length: 12 }, (_, i) => ({
      id: `n${i}`,
      p: "root",
      c: [] as string[],
      t: `子条目 ${i}：` + "详细说明内容".repeat(12),
    })),
  ];
  const outline = loadOutlineFromJson(JSON.stringify({ version: 2, rows }));
  const reader = createAiReader(() => outline, { scopeRootId: "root" });

  const byNodes = await reader.getSubtree("root", 5, true, { maxNodes: 4 });
  assert.match(byNodes, /truncated="true"/);
  assert.match(byNodes, /reason="maxNodes"/);
  assert.match(byNodes, /omitted="9"/);
  assert.match(byNodes, /nodeId="n3"/);
  assert.ok(byNodes.endsWith("</outline>"));

  const byChars = await reader.getSubtree("root", 5, true, {
    maxNodes: 100,
    maxChars: 360,
  });
  assert.match(byChars, /truncated="true"/);
  assert.match(byChars, /reason="maxChars"/);
  assert.match(byChars, /使用 get_subtree 并传入子节点 nodeId 继续分段读取/);
  assert.ok(byChars.endsWith("</outline>"));
});

test("search_outline 支持标签、待办状态、属性、子树范围过滤与分页", async () => {
  const outline = loadOutlineFromJson(
    JSON.stringify({ version: 2, rows: RICH_ROWS }),
  );
  const reader = createAiReader(() => outline, { scopeRootId: "proj" });

  // 按标签与待办状态组合筛选，且严禁泄漏 scope 外（secret 也含 #工作）
  const openWork = await reader.searchOutlinePage({
    tag: "工作",
    taskStatus: "open",
    limit: 2,
    offset: 0,
  });
  assert.equal(openWork.total, 3);
  assert.equal(openWork.items.length, 2);
  assert.equal(openWork.hasMore, true);
  assert.equal(openWork.nextOffset, 2);
  assert.ok(openWork.items.every((item) => item.id !== "secret"));

  const page2 = await reader.searchOutlinePage({
    tag: "#工作",
    taskStatus: "open",
    limit: 2,
    offset: 2,
  });
  assert.equal(page2.items.length, 1);
  assert.equal(page2.hasMore, false);
  assert.equal(page2.nextOffset, null);

  // 按属性字段名与值筛选表格记录，不重复返回简单属性子节点
  const byProp = await reader.searchOutlinePage({
    propertyName: "状态",
    propertyValue: "进行中",
  });
  assert.equal(byProp.total, 1);
  assert.equal(byProp.items[0].id, "r1");
  assert.equal(byProp.items[0].properties?.["负责人"], "Alice");

  // 范围越界应报错
  await assert.rejects(
    () => reader.searchOutlinePage({ query: "私密", rootId: "priv" }),
    /超出只读授权范围/,
  );

  // 通过 MCP tools/call 调用 search_outline 返回分页结构
  const rpcRes = await handleMcpRequest(reader, {
    jsonrpc: "2.0",
    id: "s-1",
    method: "tools/call",
    params: {
      name: "search_outline",
      arguments: { propertyName: "负责人", propertyValue: "Bob" },
    },
  });
  const payload = JSON.parse(
    (rpcRes!.result as { content: { text: string }[] }).content[0].text,
  );
  assert.equal(payload.total, 1);
  assert.equal(payload.items[0].id, "r2");
});

test("MCP 协议支持 2025-03-26 协商、ping、id: null、resources 与 prompts 且遵守范围隔离", async () => {
  const outline = loadOutlineFromJson(
    JSON.stringify({ version: 2, rows: RICH_ROWS }),
  );
  const reader = createAiReader(() => outline, { scopeRootId: "proj" });

  const initLatest = await handleMcpRequest(reader, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26" },
  });
  const initRes = initLatest!.result as {
    protocolVersion: string;
    capabilities: Record<string, unknown>;
  };
  assert.equal(initRes.protocolVersion, "2025-03-26");
  assert.ok(initRes.capabilities.tools);
  assert.ok(initRes.capabilities.resources);
  assert.ok(initRes.capabilities.prompts);

  const initLegacy = await handleMcpRequest(reader, {
    jsonrpc: "2.0",
    id: 2,
    method: "initialize",
    params: { protocolVersion: "2024-11-05" },
  });
  assert.equal(
    (initLegacy!.result as { protocolVersion: string }).protocolVersion,
    "2024-11-05",
  );

  // ping + id: null 兼容
  const ping = await handleMcpRequest(reader, {
    jsonrpc: "2.0",
    id: null,
    method: "ping",
  });
  assert.deepEqual(ping, { jsonrpc: "2.0", id: null, result: {} });

  // notifications 返回 null
  assert.equal(
    await handleMcpRequest(reader, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }),
    null,
  );

  // resources/list & resources/read
  const resList = await handleMcpRequest(reader, {
    jsonrpc: "2.0",
    id: 3,
    method: "resources/list",
  });
  const resources = (resList!.result as { resources: { uri: string }[] })
    .resources;
  assert.ok(resources.some((r) => r.uri === "indent://scope/root"));
  assert.ok(!resources.some((r) => r.uri.includes("priv")));

  const readOk = await handleMcpRequest(reader, {
    jsonrpc: "2.0",
    id: 4,
    method: "resources/read",
    params: { uri: "indent://scope/root" },
  });
  assert.match(
    (readOk!.result as { contents: { text: string }[] }).contents[0].text,
    /产品规划/,
  );

  const readDenied = await handleMcpRequest(reader, {
    jsonrpc: "2.0",
    id: 5,
    method: "resources/read",
    params: { uri: "indent://node/priv" },
  });
  assert.equal((readDenied!.error as { code: number }).code, -32002);

  // prompts/list & prompts/get
  const promptList = await handleMcpRequest(reader, {
    jsonrpc: "2.0",
    id: 6,
    method: "prompts/list",
  });
  assert.equal(
    (promptList!.result as { prompts: unknown[] }).prompts.length,
    2,
  );

  const promptGet = await handleMcpRequest(reader, {
    jsonrpc: "2.0",
    id: 7,
    method: "prompts/get",
    params: { name: "review_todos" },
  });
  const promptText = (
    promptGet!.result as { messages: { content: { text: string } }[] }
  ).messages[0].content.text;
  assert.match(promptText, /MCP 接入改造/);
  assert.doesNotMatch(promptText, /私密计划/);
});

test("远程 stdio 桥接保留 HTTP 状态与错误分类且不泄露令牌", async () => {
  const token = "a".repeat(72);
  assert.throws(
    () =>
      validateRemoteConfig({
        INDENT_AI_URL: "http://notes.example.com/api/ai",
        INDENT_AI_TOKEN: token,
      }),
    /HTTPS/,
  );
  assert.throws(
    () =>
      validateRemoteConfig({
        INDENT_AI_URL: "https://notes.example.com/api/ai",
        INDENT_AI_TOKEN: token,
        INDENT_DB: "/tmp/a.sqlite",
      }),
    /不能与本地数据源/,
  );
  const cfg = validateRemoteConfig({
    INDENT_AI_URL: "https://notes.example.com/api/ai",
    INDENT_AI_TOKEN: token,
  })!;
  assert.equal(cfg.endpoint, "https://notes.example.com/api/ai");

  const cases: [number, Record<string, unknown>, number, RegExp][] = [
    [401, { error: "授权令牌无效" }, -32001, /HTTP 401/],
    [403, { error: "来源被拒绝" }, -32003, /HTTP 403/],
    [400, { error: { message: "无效请求" } }, -32600, /HTTP 400/],
    [405, {}, -32600, /HTTP 405/],
    [429, {}, -32004, /HTTP 429/],
    [502, { error: "上游网关错误" }, -32002, /HTTP 502/],
  ];

  for (const [status, body, expectedCode, expectedPattern] of cases) {
    const res = await handleStdioLine(
      JSON.stringify({ jsonrpc: "2.0", id: null, method: "ping" }),
      {
        remote: {
          ...cfg,
          fetchImpl: async () =>
            Response.json(body, {
              status,
              headers: { "content-type": "application/json" },
            }),
        },
      },
    );
    const err = res!.error as {
      code: number;
      message: string;
      data?: { httpStatus?: number };
    };
    assert.equal(res!.id, null);
    assert.equal(err.code, expectedCode);
    assert.equal(err.data?.httpStatus, status);
    assert.match(err.message, expectedPattern);
    assert.ok(!JSON.stringify(res).includes(token));
  }

  // 网络超时分类
  const timeoutRes = await forwardMcpHttp(
    '{"jsonrpc":"2.0","id":1,"method":"ping"}',
    {
      ...cfg,
      timeoutMs: 5000,
      fetchImpl: async () => {
        const e = new Error("The operation timed out");
        e.name = "TimeoutError";
        throw e;
      },
    },
  );
  assert.equal(timeoutRes.ok, false);
  if (!timeoutRes.ok) {
    assert.equal(timeoutRes.error.code, -32004);
    assert.match(timeoutRes.error.message, /网络超时/);
  }

  // 202 Accepted 通知返回 null
  const notifRes = await handleStdioLine(
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    {
      remote: {
        ...cfg,
        fetchImpl: async () => new Response(null, { status: 202 }),
      },
    },
  );
  assert.equal(notifRes, null);
});
