import type { ViewState } from "../../types/ui.d.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";

export function visit(
  app: Pick<ViewState, "back" | "forward" | "current" | "recent" | "search">,
  node: OutlineNode,
  track = true,
) {
  if (track && app.current !== node.id) {
    app.back.push(app.current);
    app.forward = [];
  }
  app.current = node.id;
  app.recent = [
    app.current,
    ...app.recent.filter((i) => i !== app.current),
  ].slice(0, 10);
  app.search.close();
}
