export type AppState = ReturnType<
  typeof import("../src/state.js").createAppState
>;

// UI modules can issue edits through change(). Persistence and model mutation
// stay in state.js. Only the history dialog needs database reads.
type Editing = Pick<
  AppState,
  "change" | "current" | "get" | "message" | "q" | "render"
>;
type OutlineReader = { model: Pick<NonNullable<AppState["model"]>, "walk"> };
type Selection = Pick<
  AppState,
  "drag" | "list" | "page" | "positions" | "selection"
>;
export type BlockState = Editing &
  Pick<AppState, "focusNode" | "parent" | "pop">;
export type EditorState = Editing &
  Selection &
  Pick<AppState, "endGroup" | "here" | "md" | "parent" | "searching" | "side">;
export type OperationState = Editing &
  Selection &
  OutlineReader &
  Pick<AppState, "focusNode" | "go" | "here" | "parent">;
export type DialogState = Editing &
  OutlineReader &
  Pick<
    AppState,
    | "exportJSON"
    | "failure"
    | "focusNode"
    | "go"
    | "here"
    | "md"
    | "pop"
    | "replaceRows"
    | "restore"
  > & {
    db: Pick<AppState["db"], "versions" | "read">;
    model: { rows: ReadonlyMap<string, import("./outline.d.ts").OutlineNode> };
    sync: Pick<AppState["sync"], "panel">;
  };
export type ViewState = Selection &
  Pick<
    AppState,
    | "back"
    | "bar"
    | "current"
    | "expanded"
    | "forward"
    | "get"
    | "here"
    | "hideHome"
    | "hideStars"
    | "message"
    | "navList"
    | "parent"
    | "pop"
    | "q"
    | "recent"
    | "save"
    | "searching"
    | "show"
    | "side"
    | "status"
  > & {
    model: Pick<AppState["model"], "walk" | "stars" | "search">;
    sync: Pick<AppState["sync"], "panel" | "status">;
  };
