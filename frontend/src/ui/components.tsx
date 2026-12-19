import { children, createRoot, type JSX } from "solid-js";
import { paths } from "./dom.js";

type SymbolName = keyof typeof paths;
export function BrandMark() {
  return (
    <svg class="brand-mark" viewBox="0 0 17 14" aria-hidden="true">
      <rect class="mark-dot" width="3" height="3" />
      <path
        class="mark-ink"
        d="M4 0H17V3H4Z M7 5.5H17v3H7Z M0 4H3V10.4Q3 11 3.6 11H17V14H3.25Q0 14 0 10.75Z"
      />
    </svg>
  );
}
export function Icon(props: { name: SymbolName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d={paths[props.name]}
        style={{ "stroke-width": props.name === "more" ? 3.6 : undefined }}
      />
    </svg>
  );
}
export function Tool(props: {
  name: SymbolName;
  label: string;
  class?: string;
  disabled?: boolean;
  style?: JSX.CSSProperties;
  onClick: (e: MouseEvent & { currentTarget: HTMLButtonElement }) => void;
}) {
  return (
    <button
      class={props.class}
      title={props.label}
      aria-label={props.label}
      disabled={props.disabled}
      style={props.style}
      onClick={(e) => {
        e.stopPropagation();
        props.onClick(e);
      }}
    >
      <Icon name={props.name} />
    </button>
  );
}
// Each virtual row owns a separate Solid scope. Disposing a row must not
// clear its siblings or disturb the currently focused editor.
export function mountRow(container: HTMLElement, view: () => JSX.Element) {
  return createRoot((dispose) => {
    // Solid Refresh can wrap component output in a reactive accessor.
    try {
      const row = children(view)();
      if (!(row instanceof HTMLElement)) {
        throw Error("虚拟列表行需要一个根元素");
      }
      container.append(row);
      return { row, dispose };
    } catch (error) {
      dispose();
      throw error;
    }
  });
}
