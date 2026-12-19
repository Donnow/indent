import type { ViewState, Operations, Dialogs } from "../../../types/ui.d.ts";
import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import { Icon, Tool } from "../../ui/components.tsx";
import type { Editor } from "../../../types/ui.d.ts";
interface RowProps {
  app: ViewState;
  ops: Pick<
    Operations,
    "selected" | "fold" | "move" | "complete" | "toggleTask"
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
    open = !x.fold || !!app.search.query;
  let bullet: HTMLButtonElement;
  const label =
    (x.task ? "转为普通条目" : "转为待办事项") + "（⌘⇧L / Ctrl+Shift+L）";
  function drop(e: DragEvent & { currentTarget: HTMLDivElement }) {
    e.preventDefault();
    e.currentTarget.style.boxShadow = "";
    const a = app.get(e.dataTransfer.getData("application/x-outline"));
    if (!a || !app.positions.has(a.id)) return;
    ops.move([a.id], x.p, id);
  }
  return (
    <div
      class="row"
      classList={{
        done: x.done,
        picked: !!ops.selected(index),
        group: d === 0 && !!x.bold && x.c.length > 0,
      }}
      style={{ "--depth": String(d) }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-outline")) {
          e.preventDefault();
          e.currentTarget.style.boxShadow = "inset 0 2px #87b8e1";
        }
      }}
      onDragLeave={(e) => (e.currentTarget.style.boxShadow = "")}
      onDrop={drop}
      onContextMenu={(e) => {
        e.preventDefault();
        dialogs.menu(app.get(id), bullet);
      }}
    >
      <Tool
        name="more"
        class="dots"
        label="更多操作"
        onClick={(e) => dialogs.menu(app.get(id), e.currentTarget)}
      />
      {x.c.length > 0 && (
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
        classList={{ closed: x.c.length > 0 && !open }}
        title="进入节点"
        draggable={true}
        onDragStart={(e) => e.dataTransfer.setData("application/x-outline", id)}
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
      <button
        class="task-switch"
        title={label}
        aria-label={label}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => ops.toggleTask(app.get(id))}
      >
        <Icon name={x.task ? "note" : "box"} />
      </button>
    </div>
  );
}
