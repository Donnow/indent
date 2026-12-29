export interface TableGrid {
  layout?: string;
  header: boolean;
  widths: number[];
  align: ("left" | "center" | "right")[];
  cells: string[][];
}

export interface OutlineNode {
  property?: { id: string; name: string };
  view?: NodeView;
  id: string;
  p: string | null;
  c: string[];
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
  flight?: SyncFlight | null;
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
