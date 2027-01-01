import assert from "node:assert/strict";
import { test } from "vitest";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import {
  buildMcpSnippet,
  formatGrantDate,
  formatGrantLastUsed,
  formatScopePath,
  maskToken,
} from "../../src/shell/aiAuth.ts";
import { testAiConnection } from "../../src/infrastructure/account.ts";

test("MCP 客户端配置片段按传输方式与客户端正确生成并支持令牌掩码", () => {
  const token = "a1b2c3d4" + "f".repeat(64);
  const origin = "https://notes.example.com/";

  const antigravity = JSON.parse(
    buildMcpSnippet({
      origin,
      token,
      client: "antigravity",
      transport: "http",
    }),
  );
  assert.equal(
    antigravity.mcpServers.indent.url,
    "https://notes.example.com/api/ai",
  );
  assert.equal(
    antigravity.mcpServers.indent.headers.Authorization,
    `Bearer ${token}`,
  );

  const claude = JSON.parse(
    buildMcpSnippet({
      origin,
      token,
      client: "claude",
      transport: "http",
    }),
  );
  assert.equal(claude.mcpServers["indent-notes"].type, "streamable-http");
  assert.equal(
    claude.mcpServers["indent-notes"].url,
    "https://notes.example.com/api/ai",
  );

  const stdio = JSON.parse(
    buildMcpSnippet({
      origin,
      token,
      client: "cursor",
      transport: "stdio",
    }),
  );
  assert.equal(stdio.mcpServers.indent.command, "node");
  assert.equal(
    stdio.mcpServers.indent.env.INDENT_AI_URL,
    "https://notes.example.com/api/ai",
  );
  assert.equal(stdio.mcpServers.indent.env.INDENT_AI_TOKEN, token);

  const masked = maskToken(token);
  assert.ok(masked.startsWith("a1b2c3d4"));
  assert.ok(!masked.includes(token));
});

test("授权范围路径与访问时间格式化覆盖完整与缺失节点", () => {
  const map = new Map<string, OutlineNode>([
    ["home", { id: "home", p: null, c: ["p1"], t: "工作区" }],
    ["p1", { id: "p1", p: "home", c: ["p2"], t: "产品规划" }],
    ["p2", { id: "p2", p: "p1", c: [], t: "AI 接入" }],
  ]);
  const get = (id: string) => map.get(id);

  assert.equal(formatScopePath(get, "p2"), "工作区 › 产品规划 › AI 接入");
  assert.equal(formatScopePath(get, "missing"), "节点不可用");
  assert.equal(formatGrantDate(Date.UTC(2027, 0, 15, 12, 0, 0)), "2027-01-15");

  const now = 1_700_000_000_000;
  assert.equal(formatGrantLastUsed(null, now), "从未连接");
  assert.equal(formatGrantLastUsed(now - 20_000, now), "刚刚访问");
  assert.equal(formatGrantLastUsed(now - 5 * 60_000, now), "5 分钟前访问");
  assert.equal(formatGrantLastUsed(now - 3 * 3_600_000, now), "3 小时前访问");
});

test("testAiConnection 校验连通状态并分类 401 / 403 / 超时错误且不泄露令牌", async () => {
  const token = "deadbeef" + "0".repeat(64);

  let step = 0;
  const okRes = await testAiConnection(token, async () => {
    step++;
    if (step === 1) {
      return Response.json({
        jsonrpc: "2.0",
        id: 1,
        result: { protocolVersion: "2025-03-26" },
      });
    }
    return Response.json({
      jsonrpc: "2.0",
      id: 2,
      result: {
        content: [
          {
            type: "text",
            text: JSON.stringify([
              { id: "p1", title: "产品规划", depth: 0, children: 2 },
              { id: "p2", title: "子项", depth: 1, children: 0 },
            ]),
          },
        ],
      },
    });
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.protocolVersion, "2025-03-26");
  assert.equal(okRes.nodeCount, 2);
  assert.match(okRes.text, /连接正常/);
  assert.match(okRes.text, /产品规划/);

  const unauth = await testAiConnection(token, async () =>
    Response.json({ error: "授权令牌无效或已撤销" }, { status: 401 }),
  );
  assert.equal(unauth.ok, false);
  assert.equal(unauth.status, 401);
  assert.match(unauth.text, /HTTP 401/);
  assert.ok(!unauth.text.includes(token));

  const forbidden = await testAiConnection(token, async () =>
    Response.json({ error: "超出范围" }, { status: 403 }),
  );
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.status, 403);
  assert.match(forbidden.text, /HTTP 403/);

  const timeout = await testAiConnection(token, async () => {
    const err = new Error("timeout");
    err.name = "TimeoutError";
    throw err;
  });
  assert.equal(timeout.ok, false);
  assert.match(timeout.text, /网络超时/);
});
