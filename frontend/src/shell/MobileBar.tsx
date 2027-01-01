import { Show, createSignal, onCleanup } from "solid-js";
import type { Operations, ViewState } from "../../types/ui.d.ts";
import { Icon } from "../ui/components.tsx";

interface ToolbarContext {
  nodeId: string;
  field: "t" | "note";
  isTitle: boolean;
  isCode: boolean;
  canOutdent: boolean;
  canIndent: boolean;
  canUp: boolean;
  canDown: boolean;
  isTask: boolean;
  isDone: boolean;
  hasNote: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

function canCodeOutdent(textarea: HTMLTextAreaElement): boolean {
  const lineStart =
    textarea.value.lastIndexOf("\n", textarea.selectionStart - 1) + 1;
  return textarea.value.startsWith("  ", lineStart);
}

function indentCodeTextarea(textarea: HTMLTextAreaElement, out: boolean) {
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  if (out) {
    const lineStart = textarea.value.lastIndexOf("\n", start - 1) + 1;
    if (!textarea.value.startsWith("  ", lineStart)) return;
    textarea.setRangeText("", lineStart, lineStart + 2, "end");
    textarea.setSelectionRange(
      Math.max(lineStart, start - 2),
      Math.max(lineStart, end - 2),
    );
  } else {
    textarea.setRangeText("  ", start, end, "end");
  }
  textarea.dispatchEvent(new Event("input"));
}

export function createMobileBar(
  app: ViewState,
  ops: Pick<
    Operations,
    | "canIndent"
    | "canOutdent"
    | "canMoveSibling"
    | "indent"
    | "moveSibling"
    | "toggleTask"
    | "complete"
    | "openNote"
  >,
) {
  const [ctx, setCtx] = createSignal<ToolbarContext | null>(null);
  let barRef: HTMLDivElement | undefined;
  let blurFrame = 0;

  function activeEditor(): HTMLTextAreaElement | null {
    const active = document.activeElement;
    if (
      active instanceof HTMLTextAreaElement &&
      active.matches("textarea.edit") &&
      app.page.contains(active)
    )
      return active;
    return null;
  }

  function refresh() {
    const el = activeEditor();
    if (!el || !app.model) {
      setCtx(null);
      return;
    }
    const nodeId = el.dataset.node;
    const rawField = el.dataset.field;
    if (!nodeId || (rawField !== "t" && rawField !== "note")) {
      setCtx(null);
      return;
    }
    const node = app.get(nodeId);
    if (!node) {
      setCtx(null);
      return;
    }
    const field: "t" | "note" = rawField;
    const isTitle = node.id === app.current && field === "t";
    const isNote = field === "note";
    const isCode = !isNote && node.lang != null;
    setCtx({
      nodeId,
      field,
      isTitle,
      isCode,
      canOutdent: isCode
        ? canCodeOutdent(el)
        : !isTitle && ops.canOutdent(node),
      canIndent: isCode ? true : !isTitle && ops.canIndent(node),
      canUp: !isTitle && ops.canMoveSibling(node, -1),
      canDown: !isTitle && ops.canMoveSibling(node, 1),
      isTask: !isTitle && !!node.task,
      isDone: !isTitle && !!node.done,
      hasNote: node.note !== undefined,
      canUndo: !!app.session?.canUndo(),
      canRedo: !!app.session?.canRedo(),
    });
  }

  function syncViewport() {
    const vv = window.visualViewport;
    if (!vv || innerWidth > 780) {
      document.documentElement.style.removeProperty("--vvh");
      return;
    }
    document.documentElement.style.setProperty(
      "--vvh",
      Math.round(vv.height) + "px",
    );
  }

  function keepFocus(e: MouseEvent) {
    e.preventDefault();
  }

  function run(action: () => void) {
    action();
    refresh();
  }

  function MobileBar() {
    const onFocusIn = () => {
      if (blurFrame) {
        cancelAnimationFrame(blurFrame);
        blurFrame = 0;
      }
      refresh();
    };
    const onFocusOut = (e: FocusEvent) => {
      if (
        barRef &&
        e.relatedTarget instanceof Node &&
        barRef.contains(e.relatedTarget)
      )
        return;
      if (blurFrame) cancelAnimationFrame(blurFrame);
      blurFrame = requestAnimationFrame(() => {
        blurFrame = 0;
        refresh();
      });
    };
    const onInputOrSelect = (e: Event) => {
      if (e.target instanceof Node && app.page.contains(e.target)) refresh();
    };

    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("input", onInputOrSelect);
    document.addEventListener("selectionchange", refresh);
    window.addEventListener("resize", syncViewport);
    window.visualViewport?.addEventListener("resize", syncViewport);
    window.visualViewport?.addEventListener("scroll", syncViewport);
    syncViewport();

    onCleanup(() => {
      if (blurFrame) cancelAnimationFrame(blurFrame);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("input", onInputOrSelect);
      document.removeEventListener("selectionchange", refresh);
      window.removeEventListener("resize", syncViewport);
      window.visualViewport?.removeEventListener("resize", syncViewport);
      window.visualViewport?.removeEventListener("scroll", syncViewport);
      document.documentElement.style.removeProperty("--vvh");
    });

    return (
      <Show when={ctx()}>
        {(state) => (
          <div
            ref={(el) => {
              barRef = el;
            }}
            id="mobile-bar"
            class="mobile-bar"
            role="toolbar"
            aria-label="编辑工具条"
          >
            <div class="mobile-bar-scroll">
              <button
                type="button"
                class="mobile-bar-btn primary"
                aria-label="减少缩进"
                title="减少缩进"
                disabled={!state().canOutdent}
                onMouseDown={keepFocus}
                onClick={() =>
                  run(() => {
                    const el = activeEditor();
                    const node = app.get(state().nodeId);
                    if (!node) return;
                    if (state().isCode && el) indentCodeTextarea(el, true);
                    else ops.indent(node, true);
                  })
                }
              >
                <Icon name="outdent" />
              </button>
              <button
                type="button"
                class="mobile-bar-btn primary"
                aria-label="缩进"
                title="缩进"
                disabled={!state().canIndent}
                onMouseDown={keepFocus}
                onClick={() =>
                  run(() => {
                    const el = activeEditor();
                    const node = app.get(state().nodeId);
                    if (!node) return;
                    if (state().isCode && el) indentCodeTextarea(el, false);
                    else ops.indent(node, false);
                  })
                }
              >
                <Icon name="indent" />
              </button>
              <span class="mobile-bar-sep" aria-hidden="true" />
              <button
                type="button"
                class="mobile-bar-btn"
                aria-label="上移"
                title="上移"
                disabled={!state().canUp}
                onMouseDown={keepFocus}
                onClick={() =>
                  run(() => {
                    const node = app.get(state().nodeId);
                    if (node) ops.moveSibling(node, -1);
                  })
                }
              >
                <Icon name="up" />
              </button>
              <button
                type="button"
                class="mobile-bar-btn"
                aria-label="下移"
                title="下移"
                disabled={!state().canDown}
                onMouseDown={keepFocus}
                onClick={() =>
                  run(() => {
                    const node = app.get(state().nodeId);
                    if (node) ops.moveSibling(node, 1);
                  })
                }
              >
                <Icon name="moveDown" />
              </button>
              <span class="mobile-bar-sep" aria-hidden="true" />
              <button
                type="button"
                class="mobile-bar-btn"
                classList={{ active: state().isTask }}
                aria-label={state().isTask ? "转为普通条目" : "转为待办事项"}
                title={state().isTask ? "转为普通条目" : "转为待办事项"}
                disabled={state().isTitle}
                onMouseDown={keepFocus}
                onClick={() =>
                  run(() => {
                    const node = app.get(state().nodeId);
                    if (node) ops.toggleTask(node);
                  })
                }
              >
                <Icon name="box" />
              </button>
              <button
                type="button"
                class="mobile-bar-btn"
                classList={{ active: state().isDone }}
                aria-label={state().isDone ? "标为未完成" : "标为已完成"}
                title={state().isDone ? "标为未完成" : "标为已完成"}
                disabled={state().isTitle}
                onMouseDown={keepFocus}
                onClick={() =>
                  run(() => {
                    const node = app.get(state().nodeId);
                    if (node) ops.complete(node);
                  })
                }
              >
                <Icon name="check" />
              </button>
              <button
                type="button"
                class="mobile-bar-btn"
                classList={{ active: state().hasNote }}
                aria-label={state().hasNote ? "编辑备注" : "添加备注"}
                title={state().hasNote ? "编辑备注" : "添加备注"}
                onMouseDown={keepFocus}
                onClick={() =>
                  run(() => {
                    const node = app.get(state().nodeId);
                    if (node) ops.openNote(node);
                  })
                }
              >
                <Icon name="note" />
              </button>
              <span class="mobile-bar-sep" aria-hidden="true" />
              <button
                type="button"
                class="mobile-bar-btn"
                aria-label="撤销"
                title="撤销"
                disabled={!state().canUndo}
                onMouseDown={keepFocus}
                onClick={() => run(() => app.restore(false))}
              >
                <Icon name="undo" />
              </button>
              <button
                type="button"
                class="mobile-bar-btn"
                aria-label="重做"
                title="重做"
                disabled={!state().canRedo}
                onMouseDown={keepFocus}
                onClick={() => run(() => app.restore(true))}
              >
                <Icon name="redo" />
              </button>
            </div>
            <button
              type="button"
              class="mobile-bar-dismiss"
              aria-label="收起键盘"
              title="收起键盘"
              onMouseDown={keepFocus}
              onClick={() => {
                activeEditor()?.blur();
                setCtx(null);
              }}
            >
              <Icon name="kbdHide" />
            </button>
          </div>
        )}
      </Show>
    );
  }

  return { MobileBar, syncMobileBar: refresh };
}
