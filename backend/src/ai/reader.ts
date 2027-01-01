import type { Outline } from "@indent/shared/domain/model.ts";
import { asText } from "@indent/shared/domain/node-table.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { tableMarkdown } from "@indent/shared/domain/table-data.js";

export interface ReaderOptions {
  scopeRootId?: string;
}

export interface SubtreeLimits {
  maxNodes?: number;
  maxChars?: number;
}

export type TaskStatusFilter = "open" | "done" | "any" | "none";

export interface SearchOutlineOptions {
  query?: string;
  rootId?: string;
  tag?: string;
  taskStatus?: TaskStatusFilter;
  propertyName?: string;
  propertyValue?: string;
  limit?: number;
  offset?: number;
}

export interface SearchMatch {
  id: string;
  title: string;
  path: string;
  note?: string;
  task?: boolean;
  done?: boolean;
  property?: { name: string; value: string };
  properties?: Record<string, string>;
  tags?: string[];
}

export interface SearchOutlinePage {
  items: SearchMatch[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  nextOffset: number | null;
}

export interface McpResourceInfo {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export const LATEST_PROTOCOL_VERSION = "2025-03-26";
const SUPPORTED_PROTOCOL_VERSIONS = [LATEST_PROTOCOL_VERSION, "2024-11-05"];
const DEFAULT_MAX_DEPTH = 5;
const DEFAULT_MAX_NODES = 200;
const MAX_ALLOWED_NODES = 1000;
const DEFAULT_MAX_CHARS = 16000;
const MIN_ALLOWED_CHARS = 200;
const MAX_ALLOWED_CHARS = 100000;
const TAG_PATTERN = /#[\w\u4e00-\u9fff]+/g;

function clampInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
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

function displayTitle(node: OutlineNode): string {
  return asText(node) || "未命名";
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
    names.unshift(displayTitle(cur));
    if (cur.id === scopeRootId) break;
  }
  return names.join(" / ");
}

function extractTags(node: OutlineNode): string[] {
  const text = `${node.t || ""}\n${node.note || ""}`;
  const found = text.match(TAG_PATTERN);
  if (!found) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of found) {
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

function escapeCell(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll("\\", "&#92;")
    .replaceAll("|", "\\|")
    .replaceAll("\n", "<br>");
}

function isSimpleTableProperty(
  node: OutlineNode,
  colIds: ReadonlySet<string>,
): boolean {
  return (
    !!node.property &&
    colIds.has(node.property.id) &&
    !node.c.length &&
    node.note == null &&
    !node.kind &&
    !node.task &&
    !node.star &&
    !node.view &&
    node.lang == null
  );
}

function countSubtreeNodes(outline: Outline, rootId: string): number {
  let total = 0;
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    const node = outline.rows.get(id);
    if (!node) continue;
    total++;
    for (let i = node.c.length - 1; i >= 0; i--) {
      stack.push(node.c[i]);
    }
  }
  return total;
}

function formatNodeLine(node: OutlineNode, depth: number): string {
  const indent = "  ".repeat(depth);
  const sub = indent + "  ";
  const prefix = node.task ? (node.done ? "[x] " : "[ ] ") : "";
  let text = displayTitle(node);
  if (node.kind === "image") {
    text = `[图片${node.t ? ": " + node.t.replaceAll("\n", " ") : ""}]`;
  } else if (node.kind === "divider") {
    text = "---";
  } else if (node.kind === "quote") {
    text = "> " + (node.t || "");
  } else if (node.kind === "math") {
    text =
      "$$\n" +
      (node.t || "")
        .split("\n")
        .map((line) => sub + line)
        .join("\n") +
      "\n" +
      sub +
      "$$";
  } else if (node.kind === "table" && node.table) {
    text = tableMarkdown(node.table).replaceAll("\n", "\n" + sub);
  } else if (node.lang != null) {
    const body = node.t || "";
    const ticks = "`".repeat(
      Math.max(3, ...Array.from(body.matchAll(/`+/g), (m) => m[0].length + 1)),
    );
    text =
      ticks +
      node.lang +
      "\n" +
      body
        .split("\n")
        .map((line) => sub + line)
        .join("\n") +
      "\n" +
      sub +
      ticks;
  } else if (node.view?.mode === "table") {
    const cols = node.view.columns.map((c) => c.name).join(" | ");
    text = `${displayTitle(node)} [表格: ${cols}]`;
  }
  return `${indent}- ${prefix}${text} (id:${node.id})`;
}

function directPropertyChildren(
  outline: Outline,
  node: OutlineNode,
): OutlineNode[] {
  const out: OutlineNode[] = [];
  for (const cid of node.c) {
    const child = outline.rows.get(cid);
    if (child?.property) out.push(child);
  }
  return out;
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
    const safeDepth = clampInt(maxDepth, 2, 0, 20);
    const pages: {
      id: string;
      title: string;
      depth: number;
      children: number;
      starred: boolean;
      viewMode?: "table" | "outline";
    }[] = [];
    for (const [node, depth] of outline.walk(
      scopeRootId,
      () => true,
      (_node) => true,
    )) {
      if (depth > safeDepth) continue;
      pages.push({
        id: node.id,
        title: displayTitle(node),
        depth,
        children: node.c.length,
        starred: !!node.star,
        ...(node.view?.mode ? { viewMode: node.view.mode } : {}),
      });
    }
    return pages;
  }

  async function searchOutlinePage(
    opts: SearchOutlineOptions,
  ): Promise<SearchOutlinePage> {
    const { outline, scopeRootId } = await loadScoped();
    const startId = opts.rootId || scopeRootId;
    if (
      !outline.rows.has(startId) ||
      !isInsideScope(outline, startId, scopeRootId)
    ) {
      throw Error(`节点不存在或超出只读授权范围: ${startId}`);
    }

    const limit = clampInt(opts.limit, 20, 1, 100);
    const offset = clampInt(opts.offset, 0, 0, 100000);
    const rawQuery = (opts.query || "").trim().toLowerCase();
    const tokens = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];
    const normalizedTag = opts.tag
      ? (opts.tag.trim().startsWith("#")
          ? opts.tag.trim()
          : "#" + opts.tag.trim()
        ).toLowerCase()
      : "";
    const taskStatus = opts.taskStatus;
    const propName = (opts.propertyName || "").trim().toLowerCase();
    const propValue = (opts.propertyValue || "").trim().toLowerCase();
    const hasPropFilter = !!(propName || propValue);

    if (
      !tokens.length &&
      !normalizedTag &&
      !taskStatus &&
      !hasPropFilter &&
      !opts.rootId
    ) {
      return {
        items: [],
        total: 0,
        offset,
        limit,
        hasMore: false,
        nextOffset: null,
      };
    }

    const propMatches = (propNode: OutlineNode): boolean => {
      if (!propNode.property) return false;
      if (propName && !propNode.property.name.toLowerCase().includes(propName))
        return false;
      if (propValue && !(propNode.t || "").toLowerCase().includes(propValue))
        return false;
      return true;
    };

    const matchedIds = new Set<string>();
    const allMatches: SearchMatch[] = [];

    for (const [node] of outline.walk(startId)) {
      if (taskStatus === "open" && (!node.task || node.done)) continue;
      if (taskStatus === "done" && (!node.task || !node.done)) continue;
      if (taskStatus === "any" && !node.task) continue;
      if (taskStatus === "none" && node.task) continue;

      const tags = extractTags(node);
      if (
        normalizedTag &&
        !tags.some((t) => t.toLowerCase() === normalizedTag)
      ) {
        continue;
      }

      const childProps = node.property
        ? []
        : directPropertyChildren(outline, node);

      if (hasPropFilter) {
        if (node.property) {
          if (!propMatches(node)) continue;
          if (node.p && matchedIds.has(node.p)) continue;
        } else {
          if (!childProps.some(propMatches)) continue;
        }
      }

      if (tokens.length) {
        const parts = [
          asText(node),
          node.note || "",
          node.kind === "table" && node.table
            ? node.table.cells.map((row) => row.join(" ")).join("\n")
            : "",
          ...(hasPropFilter ? childProps.map((cp) => asText(cp)) : []),
        ];
        const hay = parts.join("\n").toLowerCase();
        if (!tokens.every((token) => hay.includes(token))) continue;
      }

      matchedIds.add(node.id);
      const properties =
        childProps.length > 0
          ? Object.fromEntries(
              childProps.map((cp) => [cp.property!.name, cp.t]),
            )
          : undefined;
      allMatches.push({
        id: node.id,
        title: displayTitle(node),
        path: breadcrumb(outline, node.id, scopeRootId),
        ...(node.note ? { note: node.note } : {}),
        ...(node.task ? { task: true, done: !!node.done } : {}),
        ...(node.property
          ? { property: { name: node.property.name, value: node.t } }
          : {}),
        ...(properties ? { properties } : {}),
        ...(tags.length ? { tags } : {}),
      });
    }

    const total = allMatches.length;
    const items = allMatches.slice(offset, offset + limit);
    const hasMore = offset + items.length < total;
    return {
      items,
      total,
      offset,
      limit,
      hasMore,
      nextOffset: hasMore ? offset + items.length : null,
    };
  }

  async function searchOutline(query: string, limit = 20) {
    const page = await searchOutlinePage({ query, limit });
    return page.items;
  }

  async function getSubtree(
    nodeId?: string,
    maxDepth = DEFAULT_MAX_DEPTH,
    includeNotes = true,
    limits: SubtreeLimits = {},
  ) {
    const { outline, scopeRootId } = await loadScoped();
    const targetId = nodeId || scopeRootId;
    if (
      !outline.rows.has(targetId) ||
      !isInsideScope(outline, targetId, scopeRootId)
    ) {
      throw Error(`节点不存在或超出只读授权范围: ${targetId}`);
    }

    const safeDepth = clampInt(maxDepth, DEFAULT_MAX_DEPTH, 0, 20);
    const maxNodes = clampInt(
      limits.maxNodes,
      DEFAULT_MAX_NODES,
      1,
      MAX_ALLOWED_NODES,
    );
    const maxChars = clampInt(
      limits.maxChars,
      DEFAULT_MAX_CHARS,
      MIN_ALLOWED_CHARS,
      MAX_ALLOWED_CHARS,
    );

    const lines: string[] = [];
    let emittedNodes = 0;
    let totalChars = 0;
    let truncatedReason: "maxNodes" | "maxChars" | null = null;
    let omittedNodes = 0;
    let omittedByDepth = 0;
    const nextCandidates: { id: string; title: string }[] = [];
    const seenCandidates = new Set<string>();
    const depthCandidates: { id: string; title: string }[] = [];
    const seenDepthCandidates = new Set<string>();

    const recordCandidate = (
      list: { id: string; title: string }[],
      seen: Set<string>,
      node: OutlineNode,
    ) => {
      if (list.length >= 5 || seen.has(node.id)) return;
      seen.add(node.id);
      list.push({ id: node.id, title: displayTitle(node) });
    };

    const appendLines = (chunk: string[], allowOverflow: boolean): boolean => {
      const addedChars = chunk.reduce((sum, line) => sum + line.length + 1, 0);
      if (!allowOverflow && totalChars + addedChars > maxChars) {
        return false;
      }
      for (const line of chunk) lines.push(line);
      totalChars += addedChars;
      return true;
    };

    const noteLines = (node: OutlineNode, depth: number): string[] => {
      if (!includeNotes || !node.note) return [];
      const sub = "  ".repeat(depth + 1);
      return node.note.split("\n").map((line) => `${sub}> ${line}`);
    };

    const visit = (node: OutlineNode, depth: number): boolean => {
      const isRoot = emittedNodes === 0;
      if (!isRoot && emittedNodes >= maxNodes) {
        truncatedReason ??= "maxNodes";
        omittedNodes += countSubtreeNodes(outline, node.id);
        recordCandidate(nextCandidates, seenCandidates, node);
        return false;
      }

      const block = [formatNodeLine(node, depth), ...noteLines(node, depth)];
      if (!appendLines(block, isRoot)) {
        truncatedReason ??= "maxChars";
        omittedNodes += countSubtreeNodes(outline, node.id);
        recordCandidate(nextCandidates, seenCandidates, node);
        return false;
      }
      emittedNodes++;

      if (!node.c.length) return true;
      if (depth >= safeDepth) {
        for (const cid of node.c) {
          omittedByDepth += countSubtreeNodes(outline, cid);
        }
        recordCandidate(depthCandidates, seenDepthCandidates, node);
        return true;
      }

      if (node.view?.mode === "table") {
        const cols = node.view.columns;
        const colIds = new Set(cols.map((c) => c.id));
        const tableIndent = "  ".repeat(depth + 1);
        const headerLine = `${tableIndent}| ${cols
          .map((c) => escapeCell(c.name))
          .join(" | ")} |`;
        const sepLine = `${tableIndent}| ${cols
          .map((c) =>
            c.align === "center"
              ? ":---:"
              : c.align === "right"
                ? "---:"
                : "---",
          )
          .join(" | ")} |`;
        if (!appendLines([headerLine, sepLine], false)) {
          truncatedReason ??= "maxChars";
          for (const rowId of node.c) {
            omittedNodes += countSubtreeNodes(outline, rowId);
            const row = outline.rows.get(rowId);
            if (row) recordCandidate(nextCandidates, seenCandidates, row);
          }
          return false;
        }

        const detailRows: {
          row: OutlineNode;
          extraChildren: OutlineNode[];
        }[] = [];

        for (let i = 0; i < node.c.length; i++) {
          const row = outline.rows.get(node.c[i]);
          if (!row) continue;

          if (emittedNodes >= maxNodes) {
            truncatedReason ??= "maxNodes";
            for (let k = i; k < node.c.length; k++) {
              const rem = outline.rows.get(node.c[k]);
              if (!rem) continue;
              omittedNodes += countSubtreeNodes(outline, rem.id);
              recordCandidate(nextCandidates, seenCandidates, rem);
            }
            return false;
          }

          const propValues = new Map<string, string>();
          const extraChildren: OutlineNode[] = [];
          for (const cid of row.c) {
            const child = outline.rows.get(cid);
            if (!child) continue;
            if (child.property && colIds.has(child.property.id)) {
              propValues.set(child.property.id, child.t);
            }
            if (!isSimpleTableProperty(child, colIds)) {
              extraChildren.push(child);
            }
          }

          const rowPrefix = row.task ? (row.done ? "[x] " : "[ ] ") : "";
          const rowLine = `${tableIndent}| ${cols
            .map((c, j) =>
              escapeCell(
                j === 0
                  ? rowPrefix + (row.t || "")
                  : (propValues.get(c.id) ?? ""),
              ),
            )
            .join(" | ")} |`;

          if (!appendLines([rowLine], false)) {
            truncatedReason ??= "maxChars";
            for (let k = i; k < node.c.length; k++) {
              const rem = outline.rows.get(node.c[k]);
              if (!rem) continue;
              omittedNodes += countSubtreeNodes(outline, rem.id);
              recordCandidate(nextCandidates, seenCandidates, rem);
            }
            return false;
          }
          emittedNodes++;

          if ((includeNotes && row.note) || extraChildren.length > 0) {
            detailRows.push({ row, extraChildren });
          }
        }

        for (let r = 0; r < detailRows.length; r++) {
          const { row, extraChildren } = detailRows[r];
          const detailBlock = [
            `${tableIndent}- ${row.t || "未命名"} (id:${row.id})`,
            ...noteLines(row, depth + 1),
          ];
          if (!appendLines(detailBlock, false)) {
            truncatedReason ??= "maxChars";
            for (let k = r; k < detailRows.length; k++) {
              const rem = detailRows[k];
              for (const child of rem.extraChildren) {
                omittedNodes += countSubtreeNodes(outline, child.id);
              }
              recordCandidate(nextCandidates, seenCandidates, rem.row);
            }
            return false;
          }
          if (extraChildren.length > 0) {
            if (depth + 1 >= safeDepth) {
              for (const child of extraChildren) {
                omittedByDepth += countSubtreeNodes(outline, child.id);
              }
              recordCandidate(depthCandidates, seenDepthCandidates, row);
            } else {
              for (let c = 0; c < extraChildren.length; c++) {
                if (!visit(extraChildren[c], depth + 2)) {
                  for (let rest = c + 1; rest < extraChildren.length; rest++) {
                    omittedNodes += countSubtreeNodes(
                      outline,
                      extraChildren[rest].id,
                    );
                    recordCandidate(
                      nextCandidates,
                      seenCandidates,
                      extraChildren[rest],
                    );
                  }
                  for (let k = r + 1; k < detailRows.length; k++) {
                    for (const child of detailRows[k].extraChildren) {
                      omittedNodes += countSubtreeNodes(outline, child.id);
                    }
                    recordCandidate(
                      nextCandidates,
                      seenCandidates,
                      detailRows[k].row,
                    );
                  }
                  return false;
                }
              }
            }
          }
        }
        return true;
      }

      for (let i = 0; i < node.c.length; i++) {
        const child = outline.rows.get(node.c[i]);
        if (!child) continue;
        if (!visit(child, depth + 1)) {
          for (let k = i + 1; k < node.c.length; k++) {
            const rem = outline.rows.get(node.c[k]);
            if (!rem) continue;
            omittedNodes += countSubtreeNodes(outline, rem.id);
            recordCandidate(nextCandidates, seenCandidates, rem);
          }
          return false;
        }
      }
      return true;
    };

    const targetNode = outline.rows.get(targetId)!;
    visit(targetNode, 0);

    const path = breadcrumb(outline, targetId, scopeRootId);
    const attrs = [
      `id="${targetId}"`,
      `path="${path}"`,
      `nodes="${emittedNodes}"`,
      `maxDepth="${safeDepth}"`,
    ];
    if (truncatedReason) {
      attrs.push(`truncated="true"`);
      attrs.push(`reason="${truncatedReason}"`);
      attrs.push(`omitted="${omittedNodes}"`);
    }
    if (omittedByDepth > 0) {
      attrs.push(`hasMoreDepth="true"`);
    }

    const out = [`<outline ${attrs.join(" ")}>`, ...lines];
    if (truncatedReason) {
      const limitLabel =
        truncatedReason === "maxNodes"
          ? `节点上限 (maxNodes=${maxNodes})`
          : `字符上限 (maxChars=${maxChars})`;
      const suggestions = nextCandidates
        .map((c) => `nodeId="${c.id}"（${c.title}）`)
        .join("、");
      out.push(
        `<!-- 已截断：达到${limitLabel}，剩余约 ${omittedNodes} 个节点未输出。可使用 get_subtree 并传入子节点 nodeId 继续分段读取${suggestions ? `，例如：${suggestions}` : ""} -->`,
      );
    } else if (omittedByDepth > 0) {
      const suggestions = depthCandidates
        .map((c) => `nodeId="${c.id}"（${c.title}）`)
        .join("、");
      out.push(
        `<!-- 提示：达到 maxDepth=${safeDepth}，尚有 ${omittedByDepth} 个更深层节点未展开。可增大 maxDepth 或调用 get_subtree 下钻读取${suggestions ? `：${suggestions}` : ""} -->`,
      );
    }
    out.push("</outline>");
    return out.join("\n");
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
        text: displayTitle(node),
        done: !!node.done,
        path: breadcrumb(outline, node.id, scopeRootId),
      });
    }
    return todos;
  }

  async function listResources(): Promise<McpResourceInfo[]> {
    const { outline, scopeRootId } = await loadScoped();
    const root = outline.rows.get(scopeRootId)!;
    const resources: McpResourceInfo[] = [
      {
        uri: "indent://scope/root",
        name: displayTitle(root),
        description: "当前授权范围的大纲根节点（只读 Markdown 视图）",
        mimeType: "text/markdown",
      },
    ];
    for (const cid of root.c.slice(0, 20)) {
      const child = outline.rows.get(cid);
      if (!child) continue;
      resources.push({
        uri: `indent://node/${child.id}`,
        name: displayTitle(child),
        description: `子页面：${breadcrumb(outline, child.id, scopeRootId)}`,
        mimeType: "text/markdown",
      });
    }
    return resources;
  }

  async function readResource(uri: string): Promise<{
    uri: string;
    mimeType: string;
    text: string;
  }> {
    if (uri === "indent://scope/root") {
      const text = await getSubtree(undefined, DEFAULT_MAX_DEPTH, true);
      return { uri, mimeType: "text/markdown", text };
    }
    const match = /^indent:\/\/node\/([^/?#]+)$/.exec(uri);
    if (!match) {
      throw Error(`不支持的资源 URI: ${uri}`);
    }
    const nodeId = decodeURIComponent(match[1]);
    const text = await getSubtree(nodeId, DEFAULT_MAX_DEPTH, true);
    return { uri, mimeType: "text/markdown", text };
  }

  return {
    listPages,
    searchOutline,
    searchOutlinePage,
    getSubtree,
    listTodos,
    listResources,
    readResource,
  };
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
    description:
      "检索大纲节点（支持关键词、标签、待办状态、属性字段与子树范围过滤及分页，只读）",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "检索关键词（多词空格分隔按与条件匹配），可与其他筛选条件组合",
        },
        rootId: {
          type: "string",
          description: "限定检索范围的父节点 ID（须在授权子树内）",
        },
        tag: {
          type: "string",
          description: "按 #标签 筛选（如 #工作 或 工作）",
        },
        taskStatus: {
          type: "string",
          enum: ["open", "done", "any", "none"],
          description: "按待办状态筛选",
        },
        propertyName: {
          type: "string",
          description: "按属性字段名筛选（如 负责人、状态）",
        },
        propertyValue: {
          type: "string",
          description: "按属性值包含匹配筛选",
        },
        limit: {
          type: "number",
          description: "每页返回条数，默认 20，最大 100",
        },
        offset: {
          type: "number",
          description: "分页偏移量，默认 0",
        },
      },
    },
  },
  {
    name: "get_subtree",
    description:
      "按节点 ID 读取指定子树并输出面向 AI 的紧凑 Markdown 大纲（支持属性节点、统一节点表格、自动折叠图片数据及截断继续读取提示，只读）",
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
        maxNodes: {
          type: "number",
          description: "单次最多输出节点数，默认 200，最大 1000",
        },
        maxChars: {
          type: "number",
          description: "单次输出最大字符数，默认 16000，最大 100000",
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

const PROMPTS = [
  {
    name: "summarize_scope",
    description: "总结当前只读授权范围内的核心大纲结构与重点事项",
    arguments: [
      {
        name: "nodeId",
        description: "可选，限定要总结的子节点 ID",
        required: false,
      },
    ],
  },
  {
    name: "review_todos",
    description: "梳理当前授权范围内未完成待办事项并给出优先级建议",
    arguments: [
      {
        name: "rootId",
        description: "可选，限定待办检索的子节点 ID",
        required: false,
      },
    ],
  },
];

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export async function handleMcpRequest(
  reader: AiReader,
  req: JsonRpcRequest,
): Promise<Record<string, unknown> | null> {
  const responseId = req.id === undefined ? null : req.id;
  const ok = (result: unknown) => ({
    jsonrpc: "2.0",
    id: responseId,
    result,
  });
  const fail = (code: number, message: string) => ({
    jsonrpc: "2.0",
    id: responseId,
    error: { code, message },
  });

  if (req.jsonrpc !== undefined && req.jsonrpc !== "2.0") {
    return fail(-32600, "仅支持 JSON-RPC 2.0");
  }
  if (typeof req.method !== "string" || !req.method) {
    return fail(-32600, "缺少有效的 method 字段");
  }
  if (
    req.method === "notifications/initialized" ||
    req.method === "notifications/cancelled" ||
    (req.method.startsWith("notifications/") && req.id === undefined)
  ) {
    return null;
  }

  if (req.method === "ping") {
    return ok({});
  }

  if (req.method === "initialize") {
    const requested =
      typeof req.params?.protocolVersion === "string"
        ? req.params.protocolVersion
        : undefined;
    const protocolVersion =
      requested && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : LATEST_PROTOCOL_VERSION;
    return ok({
      protocolVersion,
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
      serverInfo: { name: "indent-readonly-mcp", version: "0.2.0" },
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
        const taskStatus =
          args.taskStatus === "open" ||
          args.taskStatus === "done" ||
          args.taskStatus === "any" ||
          args.taskStatus === "none"
            ? args.taskStatus
            : undefined;
        const res = await reader.searchOutlinePage({
          query: typeof args.query === "string" ? args.query : undefined,
          rootId: typeof args.rootId === "string" ? args.rootId : undefined,
          tag: typeof args.tag === "string" ? args.tag : undefined,
          taskStatus,
          propertyName:
            typeof args.propertyName === "string"
              ? args.propertyName
              : undefined,
          propertyValue:
            typeof args.propertyValue === "string"
              ? args.propertyValue
              : undefined,
          limit: typeof args.limit === "number" ? args.limit : undefined,
          offset: typeof args.offset === "number" ? args.offset : undefined,
        });
        text = JSON.stringify(res, null, 2);
      } else if (name === "get_subtree") {
        text = await reader.getSubtree(
          typeof args.nodeId === "string" ? args.nodeId : undefined,
          typeof args.maxDepth === "number" ? args.maxDepth : DEFAULT_MAX_DEPTH,
          typeof args.includeNotes === "boolean" ? args.includeNotes : true,
          {
            maxNodes:
              typeof args.maxNodes === "number" ? args.maxNodes : undefined,
            maxChars:
              typeof args.maxChars === "number" ? args.maxChars : undefined,
          },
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

  if (req.method === "resources/list") {
    try {
      const resources = await reader.listResources();
      return ok({ resources });
    } catch (err) {
      return fail(-32002, err instanceof Error ? err.message : String(err));
    }
  }

  if (req.method === "resources/read") {
    const uri = typeof req.params?.uri === "string" ? req.params.uri : "";
    if (!uri) return fail(-32602, "缺少有效的资源 uri 参数");
    try {
      const content = await reader.readResource(uri);
      return ok({ contents: [content] });
    } catch (err) {
      return fail(-32002, err instanceof Error ? err.message : String(err));
    }
  }

  if (req.method === "prompts/list") {
    return ok({ prompts: PROMPTS });
  }

  if (req.method === "prompts/get") {
    const name = typeof req.params?.name === "string" ? req.params.name : "";
    const args = (req.params?.arguments || {}) as Record<string, unknown>;
    try {
      if (name === "summarize_scope") {
        const nodeId =
          typeof args.nodeId === "string" && args.nodeId
            ? args.nodeId
            : undefined;
        const subtree = await reader.getSubtree(nodeId, 4, true, {
          maxNodes: 120,
          maxChars: 12000,
        });
        return ok({
          description: "总结当前只读授权范围内的核心大纲结构与重点事项",
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `请基于以下只读大纲内容提炼核心主题、关键结论与待关注事项（不要编造未出现的信息）：\n\n${subtree}`,
              },
            },
          ],
        });
      }
      if (name === "review_todos") {
        const rootId =
          typeof args.rootId === "string" && args.rootId
            ? args.rootId
            : undefined;
        const todos = await reader.listTodos("open", rootId);
        return ok({
          description: "梳理当前授权范围内未完成待办事项并给出优先级建议",
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `以下是当前只读范围内的未完成待办列表（共 ${todos.length} 项），请按主题归类并给出建议执行顺序：\n\n${JSON.stringify(todos, null, 2)}`,
              },
            },
          ],
        });
      }
      return fail(-32602, `未知提示模板: ${name}`);
    } catch (err) {
      return fail(-32602, err instanceof Error ? err.message : String(err));
    }
  }

  return fail(-32601, `不支持的方法: ${req.method}`);
}
