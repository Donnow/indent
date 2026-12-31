import { z } from "zod";
import type { Entry } from "@indent/shared/protocol/parts.ts";
function validEntry(value: unknown): value is Entry {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [key, x] = value;
  return (
    typeof key === "string" &&
    key.length > 0 &&
    key.length <= 256 &&
    (x === null || (typeof x === "object" && !Array.isArray(x) && x.id === key))
  );
}

const operation = z.string().regex(/^[a-f0-9-]{36}$/);
const cursor = z.number().int().nonnegative();
export const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("head") }),
  z.object({ action: z.literal("receipt"), id: z.string(), op: operation }),
  z.object({
    action: z.literal("pull"),
    id: z.string(),
    cursor,
    offset: cursor.default(0),
    rev: cursor.nullish(),
  }),
  z.object({
    action: z.literal("push"),
    protocol: z.literal(2).optional(),
    nodeViews: z.literal(1).optional(),
    id: z.string(),
    cursor,
    op: operation,
    entries: z.array(z.custom<Entry>(validEntry)).min(1),
  }),
  z.object({
    action: z.literal("watch"),
    cursor,
  }),
]);

export type Command = Exclude<z.output<typeof command>, { action: "watch" }>;
