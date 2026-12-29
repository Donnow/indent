import type { Outline } from "@indent/shared/domain/model.ts";
import { make } from "@indent/shared/domain/model.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { esc, inline, markdown } from "./markdown.js";

export const INDENT_CLIPBOARD_MIME = "application/x-indent-nodes";

type WalkableModel = Pick<Outline, "walk">;

function renderListHtml(roots: OutlineNode[], model: WalkableModel): string {
  const byId = new Map<string, OutlineNode>();
  for (const root of roots) {
    for (const [node] of model.walk(root.id)) byId.set(node.id, node);
  }
  const renderNodes = (nodes: OutlineNode[]): string => {
    const items: string[] = [];
    for (const x of nodes) {
      let body: string;
      if (x.kind === "divider") body = "<hr />";
      else if (x.kind === "quote")
        body = `<blockquote>${inline(x.t || "")}</blockquote>`;
      else if (x.lang != null)
        body = `<pre><code>${esc(x.t || "")}</code></pre>`;
      else if (x.kind === "table" && x.table) {
        const trs = x.table.cells
          .map(
            (row, ri) =>
              "<tr>" +
              row
                .map((cell) => {
                  const tag = x.table.header && ri === 0 ? "th" : "td";
                  return `<${tag}>${inline(cell)}</${tag}>`;
                })
                .join("") +
              "</tr>",
          )
          .join("");
        body = `<table>${trs}</table>`;
      } else {
        const content = inline(
          (x.property ? x.property.name + "：" : "") + (x.t || ""),
        );
        const styled = x.bold ? `<strong>${content}</strong>` : content;
        const prefix = x.task ? (x.done ? "☑ " : "☐ ") : "";
        body = x.done ? `<del>${prefix}${styled}</del>` : `${prefix}${styled}`;
      }
      if (x.note) body += `<p>${esc(x.note).replaceAll("\n", "<br />")}</p>`;
      const children = x.c
        .map((id) => byId.get(id))
        .filter((child): child is OutlineNode => !!child);
      const sub = children.length ? renderNodes(children) : "";
      items.push(`<li>${body}${sub}</li>`);
    }
    return `<ul>${items.join("")}</ul>`;
  };
  return renderNodes(roots);
}

export function serializeClipboardNodes(
  roots: OutlineNode[],
  model: WalkableModel,
) {
  const plain = roots.map((x) => markdown(model.walk(x.id))).join("\n");
  const html = renderListHtml(roots, model);
  const subtrees = roots.map((root) =>
    Array.from(model.walk(root.id), ([node]) => ({
      ...node,
      p: node.id === root.id ? null : node.p,
      star: false,
    })),
  );
  return {
    plain,
    html,
    indentJson: JSON.stringify({ version: 1, subtrees }),
  };
}

export function deserializeClipboardNodes(raw: string): OutlineNode[] | null {
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.version !== 1 || !Array.isArray(parsed.subtrees)) return null;
    const out: OutlineNode[] = [];
    for (const tree of parsed.subtrees) {
      if (!Array.isArray(tree) || !tree.length) continue;
      const idMap = new Map<string, string>();
      for (const node of tree) {
        if (!node || typeof node.id !== "string") return null;
        idMap.set(node.id, make().id);
      }
      for (const node of tree) {
        const nextId = idMap.get(node.id);
        const parentId = node.p == null ? null : (idMap.get(node.p) ?? null);
        const children = Array.isArray(node.c)
          ? node.c
              .map((cid: unknown) =>
                typeof cid === "string" ? idMap.get(cid) : undefined,
              )
              .filter((cid: unknown): cid is string => typeof cid === "string")
          : [];
        out.push({
          ...node,
          id: nextId,
          p: parentId,
          c: children,
          t: typeof node.t === "string" ? node.t : "",
          star: false,
        });
      }
    }
    return out.length ? out : null;
  } catch {
    return null;
  }
}
