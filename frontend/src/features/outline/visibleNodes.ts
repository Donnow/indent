import type { Outline } from "@indent/shared/domain/model.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
export function visibleNodes(
  model: Pick<Outline, "walk" | "search">,
  root: OutlineNode,
  query: string,
  showCompleted: boolean,
) {
  const hits = model.search(query),
    items = [];
  const positions = new Map<string, number>();
  for (const [node, depth] of model.walk(
    root.id,
    (node) =>
      node === root ||
      ((showCompleted || !node.done) && (!hits || hits.has(node.id))),
    (node) => node === root || !!hits || !node.fold,
  )) {
    if (!depth) continue;
    positions.set(node.id, items.length);
    items.push({
      id: node.id,
      d: depth - 1,
      height:
        31 +
        (depth === 1 && node.bold && node.c.length ? 16 : 0) +
        (node.note != null ? 21 : 0) +
        (node.lang != null ? 50 : 0),
    });
  }
  return { items, positions, filtered: !!hits };
}
