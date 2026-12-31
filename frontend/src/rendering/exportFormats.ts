import { asText } from "@indent/shared/domain/node-table.ts";
import { toStoredNode } from "@indent/shared/domain/ops.ts";
import type { Outline } from "@indent/shared/domain/model.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { tableMarkdown } from "@indent/shared/domain/table-data.js";
import { esc, inline, markdown } from "./markdown.js";

export type ExportFormat =
  "markdown" | "text" | "html" | "opml" | "ai" | "json";

export interface ExportOptions {
  includeNotes: boolean;
  includeDone: boolean;
  includeFolded: boolean;
}

export type ExportModel = Pick<Outline, "walk"> & {
  rows: ReadonlyMap<string, OutlineNode>;
};

export interface ExportOutput {
  content: string;
  previewHtml?: string;
  extension: string;
  mime: string;
  nodeCount: number;
}

export function collectExportEntries(
  model: ExportModel,
  rootId: string,
  options: ExportOptions,
): [OutlineNode, number][] {
  const entries: [OutlineNode, number][] = [];
  for (const [node, depth] of model.walk(
    rootId,
    (x) => x.id === rootId || options.includeDone || !x.done,
    (x) => x.id === rootId || options.includeFolded || !x.fold,
  )) {
    entries.push([
      options.includeNotes ? node : { ...node, note: undefined },
      depth,
    ]);
  }
  return entries;
}

function nodeText(x: OutlineNode, compactMedia = false): string {
  if (x.kind === "divider") return "---";
  if (x.kind === "image")
    return compactMedia
      ? `[图片${x.t ? ": " + x.t.replaceAll("\n", " ") : ""}]`
      : x.t || "图片";
  if (x.kind === "table" && x.table) return tableMarkdown(x.table);
  return asText(x);
}

export function exportPlainText(
  entries: [OutlineNode, number][],
  options: ExportOptions,
): string {
  const lines: string[] = [];
  for (const [x, d] of entries) {
    const indent = "  ".repeat(d);
    const prefix = x.task ? (x.done ? "[x] " : "[ ] ") : "";
    const text = nodeText(x, true).replaceAll("\n", "\n" + indent + "  ");
    lines.push(indent + prefix + text);
    if (options.includeNotes && x.note) {
      for (const noteLine of x.note.split("\n"))
        lines.push(indent + "  " + noteLine);
    }
  }
  return lines.join("\n");
}

function renderHtmlNode(x: OutlineNode, options: ExportOptions): string {
  let body: string;
  if (x.kind === "divider") {
    body = "<hr />";
  } else if (x.kind === "quote") {
    body = `<blockquote>${inline(x.t || "")}</blockquote>`;
  } else if (x.kind === "math") {
    body = `<pre><code>${esc(x.t || "")}</code></pre>`;
  } else if (x.kind === "image") {
    body = x.image
      ? `<figure><img src="${esc(x.image)}" alt="${esc(x.t || "")}" />${x.t ? `<figcaption>${esc(x.t)}</figcaption>` : ""}</figure>`
      : esc(x.t || "");
  } else if (x.kind === "table" && x.table) {
    const rows = x.table.cells
      .map((row, ri) => {
        const tag = x.table.header && ri === 0 ? "th" : "td";
        return (
          "<tr>" +
          row.map((cell) => `<${tag}>${inline(cell)}</${tag}>`).join("") +
          "</tr>"
        );
      })
      .join("");
    body = `<table>${rows}</table>`;
  } else if (x.lang != null) {
    body = `<pre><code>${esc(x.t || "")}</code></pre>`;
  } else {
    const rendered = inline(asText(x)) || "未命名";
    const wrapped = x.bold ? `<strong>${rendered}</strong>` : rendered;
    const prefix = x.task ? (x.done ? "☑ " : "☐ ") : "";
    body = x.done ? `<del>${prefix}${wrapped}</del>` : `${prefix}${wrapped}`;
  }
  if (options.includeNotes && x.note) {
    body += `<div class="export-note">${esc(x.note).replaceAll("\n", "<br />")}</div>`;
  }
  return body;
}

export function exportRichHtml(
  model: ExportModel,
  rootId: string,
  options: ExportOptions,
): string {
  const root = model.rows.get(rootId);
  if (!root) return "";
  const buildChildren = (parent: OutlineNode): string => {
    const items: string[] = [];
    for (const cid of parent.c) {
      const child = model.rows.get(cid);
      if (!child || (!options.includeDone && child.done)) continue;
      const sub =
        child.c.length && (options.includeFolded || !child.fold)
          ? buildChildren(child)
          : "";
      items.push(`<li>${renderHtmlNode(child, options)}${sub}</li>`);
    }
    return items.length ? `<ul>${items.join("")}</ul>` : "";
  };
  const title = `<h1>${esc(root.t || "未命名")}</h1>`;
  const note =
    options.includeNotes && root.note
      ? `<p class="export-note">${esc(root.note).replaceAll("\n", "<br />")}</p>`
      : "";
  return title + note + buildChildren(root);
}

function xmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\n", "&#10;");
}

export function exportOpml(
  model: ExportModel,
  rootId: string,
  options: ExportOptions,
): string {
  const root = model.rows.get(rootId);
  if (!root) return "";
  const walkXml = (node: OutlineNode, depth: number): string => {
    const indent = "  ".repeat(depth);
    const attrs = [`text="${xmlAttr(nodeText(node, true))}"`];
    if (options.includeNotes && node.note)
      attrs.push(`_note="${xmlAttr(node.note)}"`);
    if (node.task && node.done) attrs.push(`_complete="true"`);
    const children =
      node.c.length &&
      (node.id === rootId || options.includeFolded || !node.fold)
        ? node.c
            .map((cid) => model.rows.get(cid))
            .filter(
              (child): child is OutlineNode =>
                !!child && (options.includeDone || !child.done),
            )
        : [];
    if (!children.length) return `${indent}<outline ${attrs.join(" ")} />`;
    const inner = children.map((c) => walkXml(c, depth + 1)).join("\n");
    return `${indent}<outline ${attrs.join(" ")}>\n${inner}\n${indent}</outline>`;
  };
  const body = root.c
    .map((cid) => model.rows.get(cid))
    .filter(
      (child): child is OutlineNode =>
        !!child && (options.includeDone || !child.done),
    )
    .map((child) => walkXml(child, 2))
    .join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    `    <title>${xmlAttr(root.t || "未命名")}</title>`,
    "  </head>",
    "  <body>",
    body,
    "  </body>",
    "</opml>",
  ]
    .filter(Boolean)
    .join("\n");
}

export function exportAiContext(
  model: ExportModel,
  rootId: string,
  options: ExportOptions,
): string {
  const path: string[] = [];
  for (let cur = model.rows.get(rootId); cur; cur = model.rows.get(cur.p))
    path.unshift(cur.t || "未命名");
  const entries = collectExportEntries(model, rootId, options).map(
    ([node, depth]): [OutlineNode, number] => [
      node.kind === "image"
        ? {
            ...node,
            kind: undefined,
            image: undefined,
            t: `[图片${node.t ? ": " + node.t.replaceAll("\n", " ") : ""}]`,
          }
        : node,
      depth,
    ],
  );
  const body = markdown(entries);
  return [
    `<outline path="${path.join(" / ")}" nodes="${entries.length}">`,
    body,
    "</outline>",
  ].join("\n");
}

export function buildExport(
  model: ExportModel,
  rootId: string,
  format: ExportFormat,
  options: ExportOptions,
): ExportOutput {
  if (format === "json") {
    const rows = Array.from(model.rows.values(), (x) => toStoredNode(x));
    return {
      content: JSON.stringify({ version: 3, rows }, null, 2),
      extension: ".json",
      mime: "application/json",
      nodeCount: rows.length,
    };
  }
  const entries = collectExportEntries(model, rootId, options);
  if (format === "markdown") {
    return {
      content: markdown(entries),
      extension: ".md",
      mime: "text/markdown",
      nodeCount: entries.length,
    };
  }
  if (format === "text") {
    return {
      content: exportPlainText(entries, options),
      extension: ".txt",
      mime: "text/plain",
      nodeCount: entries.length,
    };
  }
  if (format === "html") {
    const fragment = exportRichHtml(model, rootId, options);
    const fullDoc = [
      "<!doctype html>",
      '<html lang="zh-CN">',
      "<head>",
      '<meta charset="utf-8" />',
      `<title>${esc(model.rows.get(rootId)?.t || "未命名")}</title>`,
      "<style>body{font:16px/1.65 -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;color:#1f2f40;max-width:780px;margin:40px auto;padding:0 24px}h1{color:#19293a;border-bottom:1px solid #e8ecf1;padding-bottom:12px}ul{padding-left:1.4em}li{margin:4px 0}.export-note{color:#6e7c8a;font-size:.9em;margin:2px 0 6px}pre{background:#f5f7fa;padding:10px 14px;border-radius:6px;overflow:auto}blockquote{border-left:3px solid #7b96b0;margin:4px 0;padding-left:12px;color:#4c5c6c}table{border-collapse:collapse;margin:6px 0}th,td{border:1px solid #e2e7ed;padding:6px 10px}</style>",
      "</head>",
      `<body>${fragment}</body>`,
      "</html>",
    ].join("\n");
    return {
      content: fullDoc,
      previewHtml: fragment,
      extension: ".html",
      mime: "text/html",
      nodeCount: entries.length,
    };
  }
  if (format === "opml") {
    return {
      content: exportOpml(model, rootId, options),
      extension: ".opml",
      mime: "text/xml",
      nodeCount: entries.length,
    };
  }
  return {
    content: exportAiContext(model, rootId, options),
    extension: ".md",
    mime: "text/plain",
    nodeCount: entries.length,
  };
}
