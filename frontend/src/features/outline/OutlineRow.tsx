import type { ViewState, Operations, Dialogs } from "../../../types/ui.d.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { Icon, Tool } from "../../ui/components.tsx";
import type { Editor } from "../../../types/ui.d.ts";
interface RowProps {
  app: ViewState;
  ops: Pick<
    Operations,
    "selectionPart" | "isActiveGuide" | "fold" | "move" | "complete"
  >;
  ed: Pick<Editor, "editor">;
  dialogs: Pick<Dialogs, "menu">;
  go: (node: OutlineNode) => void;
  id: string;
  d: number;
  index: number;
}
export function Row(props: RowProps) {
  const { app, ops, ed, dialogs, go } = props;
  const { id, d, index } = props,
    x = app.get(id),
    open = !x.fold || !!app.search.query,
    inTable = !app.search.query && app.parent(x)?.view?.mode === "table",
    hasChildren =
      x.view?.mode === "table" ||
      (inTable
        ? x.c.some((cid) => {
            const c = app.get(cid);
            return (
              !!c &&
              (!c.property ||
                c.c.length > 0 ||
                c.note != null ||
                !!c.kind ||
                !!c.task ||
                !!c.star ||
                !!c.view)
            );
          })
        : x.c.length > 0);
  let bullet: HTMLButtonElement;
  function clearDropTargets() {
    for (const row of app.page.querySelectorAll<HTMLElement>(
      "[data-drop-target]",
    ))
      delete row.dataset.dropTarget;
  }
  function drop(e: DragEvent & { currentTarget: HTMLDivElement }) {
    e.preventDefault();
    delete e.currentTarget.dataset.dropTarget;
    const a = app.get(e.dataTransfer.getData("application/x-outline"));
    if (!a || !app.positions.has(a.id)) return;
    ops.move([a.id], x.p, id);
  }
  return (
    <div
      class="row"
      data-pick={ops.selectionPart(index)}
      data-active-guide={ops.isActiveGuide(id) ? "" : undefined}
      classList={{
        done: x.done,
        group: d === 0 && !!x.bold && x.c.length > 0,
      }}
      style={{ "--depth": String(d) }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-outline")) {
          e.preventDefault();
          e.currentTarget.dataset.dropTarget = "before";
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          delete e.currentTarget.dataset.dropTarget;
      }}
      onDrop={drop}
      onContextMenu={(e) => {
        e.preventDefault();
        dialogs.menu(app.get(id), bullet);
      }}
    >
      <div class="drop-indicator" aria-hidden="true" />
      <Tool
        name="more"
        class="dots"
        label="更多操作"
        onClick={(e) => dialogs.menu(app.get(id), e.currentTarget)}
      />
      {hasChildren && (
        <button
          class="fold"
          classList={{ open }}
          aria-expanded={open}
          title={open ? "折叠" : "展开"}
          onClick={(e) => ops.fold(app.get(id), open, e.altKey)}
        >
          <Icon name="right" />
        </button>
      )}
      <button
        ref={(el) => {
          bullet = el;
        }}
        class="bullet"
        classList={{ closed: hasChildren && !open }}
        title="进入节点"
        draggable={true}
        onDragStart={(e) => e.dataTransfer.setData("application/x-outline", id)}
        onDragEnd={clearDropTargets}
        onClick={() => go(app.get(id))}
      />
      {x.task && (
        <button
          class="task"
          title={x.done ? "标为未完成" : "标为已完成"}
          aria-label={x.done ? "标为未完成" : "标为已完成"}
          onClick={() => ops.complete(app.get(id))}
        >
          {x.done && <Icon name="check" />}
        </button>
      )}
      <div
        class="body"
        ref={(body) => {
          ed.editor(body, x);
          if (x.note !== undefined) ed.editor(body, x, "note");
        }}
      />
    </div>
  );
}
