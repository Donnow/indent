export type AppState = ReturnType<
  typeof import("../src/shell/state.ts").createAppState
>["app"];

// UI modules can issue edits through change(). Persistence and model mutation
// stay in the document session. Only the history dialog needs database reads.
type Editing = Pick<
  AppState,
  | "savePreferences"
  | "change"
  | "current"
  | "get"
  | "message"
  | "search"
  | "render"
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
  Pick<
    AppState,
    "pop" | "focusNode" | "endGroup" | "here" | "md" | "parent" | "indicators"
  >;
export type OperationState = Editing &
  Selection &
  OutlineReader & {
    session: Pick<AppState["session"], "deleteSubtrees">;
  } & Pick<AppState, "focusNode" | "go" | "here" | "parent">;
export type DialogState = Editing &
  OutlineReader &
  Pick<
    AppState,
    | "account"
    | "exportJSON"
    | "failure"
    | "focusNode"
    | "go"
    | "here"
    | "md"
    | "pop"
    | "recent"
    | "upgradeTables"
    | "replaceRows"
    | "restore"
  > & {
    session?: Pick<AppState["session"], "catchUp">;
    db: Pick<AppState["db"], "versions" | "read">;
    model: {
      rows: ReadonlyMap<
        string,
        import("@indent/shared/domain/outline.d.ts").OutlineNode
      >;
    };
    sync: Pick<AppState["sync"], "panel">;
  };
export type ViewState = Selection &
  Pick<
    AppState,
    | "back"
    | "bar"
    | "current"
    | "expanded"
    | "exportJSON"
    | "forward"
    | "get"
    | "here"
    | "md"
    | "hideHome"
    | "hideStars"
    | "message"
    | "navList"
    | "openLocalConflictDialog"
    | "parent"
    | "pop"
    | "restore"
    | "search"
    | "recent"
    | "savePreferences"
    | "show"
    | "side"
    | "indicators"
  > & {
    model: Pick<AppState["model"], "walk" | "stars" | "search">;
    session?: Pick<AppState["session"], "canUndo" | "canRedo">;
    sync: Pick<AppState["sync"], "panel" | "status">;
  };

export type Editor = ReturnType<
  typeof import("../src/features/editor/editor.ts").createEditor
>;
export type Operations = ReturnType<
  typeof import("../src/features/outline/operations.ts").createOperations
>;
export type Blocks = ReturnType<
  typeof import("../src/features/editor/blocks.ts").createBlocks
>;
export type Dialogs = ReturnType<
  typeof import("../src/shell/dialogs.js").createDialogs
>;
