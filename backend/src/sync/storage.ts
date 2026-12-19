import type { Entry } from "@indent/shared/protocol/parts.ts";
export interface Revision {
  id: string;
  rev: number;
}
export class Conflict extends Error {}
export interface SyncRepository {
  head(): Promise<Revision>;
  receipt(operationId: string): Promise<number | null>;
  page(
    since: number,
    offset: number,
  ): Promise<{ parts: Record<string, unknown>[]; next: number | null }>;
  snapshot(state: Revision): Promise<Map<string, unknown>>;
  commit(
    state: Revision,
    entries: Entry[],
    op: string,
    rows: Map<string, unknown>,
  ): Promise<number>;
}
