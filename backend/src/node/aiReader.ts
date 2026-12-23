import { Outline, migrate, validate } from "@indent/shared/domain/model.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { tableMarkdown } from "@indent/shared/domain/table-data.js";
import { assemble } from "@indent/shared/protocol/wire.js";
import type { Database } from "../storage/repository.ts";

export interface ReaderOptions {
  scopeRootId?: string;
}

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

function isInsideScope(
  outline: Outline,
  nodeId: string,
  scopeRootId: string,
): boolean {
  for (
    let cur: OutlineNode | undefined = outline.rows.get(nodeId);
    cur;
    cur = cur.p ? outline.rows.get(cur.p) : undefined
  ) {
    if (cur.id === scopeRootId) return true;
  }
  return false;
}

function breadcrumb(
  outline: Outline,
  nodeId: string,
  scopeRootId: string,
): string {
  const names: string[] = [];
  for (
    let cur: OutlineNode | undefined = outline.rows.get(nodeId);
    cur;
    cur = cur.p ? outline.rows.get(cur.p) : undefined
  ) {
    names.unshift(cur.t || "未命名");
    if (cur.id === scopeRootId) break;
  }
  return names.join(" / ");
}

function formatNodeLine(node: OutlineNode, depth: number): string {
  const indent = "  ".repeat(depth);
  const prefix = node.task ? (node.done ? "[x] " : "[ ] ") : "";
  let text = node.t || "未命名";
  if (node.kind === "image") {
    text = `[图片${node.t ? ": " + node.t.replaceAll("\n", " ") : ""}]`;
  } else if (node.kind === "divider") {
    text = "---";
  } else if (node.kind === "quote") {
    text = "> " + (node.t || "");
  } else if (node.kind === "table" && node.table) {
    text = tableMarkdown(node.table).replaceAll("\n", "\n" + indent + "  ");
  } else if (node.lang != null) {
    text =
      "```" +
      node.lang +
      "\n" +
      (node.t || "")
        .split("\n")
        .map((line) => indent + "  " + line)
        .join("\n") +
      "\n" +
      indent +
      "  ```";
  }
  return `${indent}- ${prefix}${text} (id:${node.id})`;
}

export function createAiReader(
  getOutline: () => Promise<Outline> | Outline,
  options: ReaderOptions = {},
) {
  async function loadScoped() {
    const outline = await getOutline();
    const scopeRootId = options.scopeRootId || "home";
    if (!outline.rows.has(scopeRootId)) {
      throw Error(`指定范围根节点不存在: ${scopeRootId}`);
    }
    return { outline, scopeRootId };
  }

  async function listPages(maxDepth = 2) {
    const { outline, scopeRootId } = await loadScoped();
    const pages: {
      id: string;
      title: string;
      depth: number;
      children: number;
      starred: boolean;
    }[] = [];
    for (const [node, depth] of outline.walk(
      scopeRootId,
      () => true,
      (_node) => true,
    )) {
      if (depth > maxDepth) continue;
      pages.push({
        id: node.id,
        title: node.t || "未命名",
        depth,
        children: node.c.length,
        starred: !!node.star,
      });
    }
    return pages;
  }

  async function searchOutline(query: string, limit = 20) {
    const { outline, scopeRootId } = await loadScoped();
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const matches: {
      id: string;
      title: string;
      path: string;
      note?: string;
    }[] = [];
    for (const [node] of outline.walk(scopeRootId)) {
      const hay = (node.t + "\n" + (node.note || "")).toLowerCase();
      if (!hay.includes(q)) continue;
      matches.push({
        id: node.id,
        title: node.t || "未命名",
        path: breadcrumb(outline, node.id, scopeRootId),
        ...(node.note ? { note: node.note } : {}),
      });
      if (matches.length >= limit) break;
    }
    return matches;
  }

  async function getSubtree(
    nodeId?: string,
    maxDepth = 5,
    includeNotes = true,
  ) {
    const { outline, scopeRootId } = await loadScoped();
    const targetId = nodeId || scopeRootId;
    if (
      !outline.rows.has(targetId) ||
      !isInsideScope(outline, targetId, scopeRootId)
    ) {
      throw Error(`节点不存在或超出只读授权范围: ${targetId}`);
    }
    const lines: string[] = [];
    let count = 0;
    for (const [node, depth] of outline.walk(targetId)) {
      if (depth > maxDepth) continue;
      count++;
      lines.push(formatNodeLine(node, depth));
      if (includeNotes && node.note) {
        const sub = "  ".repeat(depth + 1);
        for (const n of node.note.split("\n")) lines.push(`${sub}> ${n}`);
      }
    }
    const path = breadcrumb(outline, targetId, scopeRootId);
    return [
      `<outline id="${targetId}" path="${path}" nodes="${count}" maxDepth="${maxDepth}">`,
      ...lines,
      "</outline>",
    ].join("\n");
  }

  async function listTodos(
    filter: "open" | "done" | "all" = "open",
    rootId?: string,
  ) {
    const { outline, scopeRootId } = await loadScoped();
    const startId = rootId || scopeRootId;
    if (
      !outline.rows.has(startId) ||
      !isInsideScope(outline, startId, scopeRootId)
    ) {
      throw Error(`节点不存在或超出只读授权范围: ${startId}`);
    }
    const todos: { id: string; text: string; done: boolean; path: string }[] =
      [];
    for (const [node] of outline.walk(startId)) {
      if (!node.task) continue;
      if (filter === "open" && node.done) continue;
      if (filter === "done" && !node.done) continue;
      todos.push({
        id: node.id,
        text: node.t || "未命名",
        done: !!node.done,
        path: breadcrumb(outline, node.id, scopeRootId),
      });
    }
    return todos;
  }

  return { listPages, searchOutline, getSubtree, listTodos };
}

export type AiReader = ReturnType<typeof createAiReader>;

const TOOLS = [
  {
    name: "list_pages",
    description: "列出工作区或授权范围内的页面目录结构与收藏节点（只读）",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        maxDepth: {
          type: "number",
          description: "最大展开深度，默认 2",
        },
      },
    },
  },
  {
    name: "search_outline",
    description: "按关键词检索大纲标题与备注，返回节点 ID 与面包屑路径（只读）",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string", description: "检索关键词" },
        limit: { type: "number", description: "最多返回条数，默认 20" },
      },
    },
  },
  {
    name: "get_subtree",
    description:
      "按节点 ID 读取指定子树并输出面向 AI 的紧凑 Markdown 大纲（自动折叠图片数据，只读）",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        nodeId: {
          type: "string",
          description: "目标节点 ID，省略则从根节点开始",
        },
        maxDepth: { type: "number", description: "最大深度，默认 5" },
        includeNotes: {
          type: "boolean",
          description: "是否包含备注，默认 true",
        },
      },
    },
  },
  {
    name: "list_todos",
    description: "列出未完成、已完成或全部待办事项及其所属路径（只读）",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        filter: {
          type: "string",
          enum: ["open", "done", "all"],
          description: "筛选状态，默认 open",
        },
        rootId: { type: "string", description: "限定检索范围的父节点 ID" },
      },
    },
  },
];

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export async function handleMcpRequest(
  reader: AiReader,
  req: JsonRpcRequest,
): Promise<Record<string, unknown> | null> {
  if (req.method === "notifications/initialized") return null;
  const ok = (result: unknown) => ({
    jsonrpc: "2.0",
    id: req.id ?? null,
    result,
  });
  const fail = (code: number, message: string) => ({
    jsonrpc: "2.0",
    id: req.id ?? null,
    error: { code, message },
  });

  if (req.method === "initialize") {
    return ok({
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "indent-readonly-mcp", version: "0.1.0" },
    });
  }
  if (req.method === "tools/list") {
    return ok({ tools: TOOLS });
  }
  if (req.method === "tools/call") {
    const name = String(req.params?.name || "");
    const args = (req.params?.arguments || {}) as Record<string, unknown>;
    try {
      let text: string;
      if (name === "list_pages") {
        const res = await reader.listPages(
          typeof args.maxDepth === "number" ? args.maxDepth : 2,
        );
        text = JSON.stringify(res, null, 2);
      } else if (name === "search_outline") {
        const res = await reader.searchOutline(
          String(args.query || ""),
          typeof args.limit === "number" ? args.limit : 20,
        );
        text = JSON.stringify(res, null, 2);
      } else if (name === "get_subtree") {
        text = await reader.getSubtree(
          typeof args.nodeId === "string" ? args.nodeId : undefined,
          typeof args.maxDepth === "number" ? args.maxDepth : 5,
          typeof args.includeNotes === "boolean" ? args.includeNotes : true,
        );
      } else if (name === "list_todos") {
        const filter =
          args.filter === "done" || args.filter === "all"
            ? args.filter
            : "open";
        const res = await reader.listTodos(
          filter,
          typeof args.rootId === "string" ? args.rootId : undefined,
        );
        text = JSON.stringify(res, null, 2);
      } else {
        return fail(-32601, `未知工具: ${name}`);
      }
      return ok({ content: [{ type: "text", text }] });
    } catch (err) {
      return ok({
        isError: true,
        content: [
          {
            type: "text",
            text: err instanceof Error ? err.message : String(err),
          },
        ],
      });
    }
  }
  return fail(-32601, `不支持的方法: ${req.method}`);
}
