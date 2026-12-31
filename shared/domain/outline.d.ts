export interface TableGrid {
  layout?: string;
  header: boolean;
  widths: number[];
  align: ("left" | "center" | "right")[];
  cells: string[][];
}

export interface Column {
  id: string;
  name: string;
  width: number;
  align: "left" | "center" | "right";
  original?: string;
}

export interface NodeView {
  mode: "table" | "outline";
  columns: Column[];
  legacy?: { header: boolean; layout?: string };
}

export interface StoredNode {
  id: string;
  p: string | null;
  rank: string;
  t: string;
  note?: string;
  fold?: boolean;
  star?: boolean;
  bold?: boolean;
  task?: boolean;
  done?: boolean;
  lang?: string;
  kind?: "table" | "image" | "quote" | "math" | "divider";
  table?: TableGrid;
  image?: string;
  property?: { id: string; name: string };
  view?: NodeView;
}

/**
 * In-memory outline node with derived ordered child IDs `c`.
 * `c` is maintained by `Outline` from `(p, rank)` and is never persisted.
 */
export interface OutlineNode extends Omit<StoredNode, "rank"> {
  rank?: string;
  c: string[];
}

export type EditableFields = Omit<
  StoredNode,
  "id" | "p" | "rank" | "t" | "note"
>;

export type TextField = "t" | "note";

export type Op =
  | { type: "create"; node: StoredNode }
  | { type: "delete"; id: string }
  | { type: "move"; id: string; p: string; rank: string }
  | { type: "patch"; id: string; fields: Partial<EditableFields> }
  | {
      type: "text";
      id: string;
      field: TextField;
      pos: number;
      del: number;
      ins: string;
    };

export interface TxBatch {
  txId: string;
  label: string;
  ops: Op[];
}

export type NodeChange = [
  id: string,
  before: OutlineNode | undefined,
  after: OutlineNode | undefined,
];

export interface SyncFlight {
  op: string;
  until: number;
}

export interface SyncLink {
  url: string;
  id: string;
  cursor: number;
  device: string;
  live: boolean;
  protocol?: number;
  flight?: SyncFlight | null;
}
