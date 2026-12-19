import { test, expect } from "vitest";
import { parts } from "../protocol/parts.ts";
import { assemble } from "../protocol/wire.js";

test("跨分片的表情保持完整，墓碑和长文本可以一起还原", () => {
  const node = {
    id: "a",
    t: "x".repeat(119999 - '{"id":"a","t":"'.length) + "🌳",
  };
  const chunks = [
    ...parts([
      ["a", node],
      ["b", null],
    ]),
  ].map(([id, part, data]) => ({ id, part, data }));
  expect(chunks[1].data.startsWith("🌳")).toBe(true);
  expect([...assemble(chunks)]).toEqual([
    ["a", node],
    ["b", null],
  ]);
  expect(() => assemble(chunks.slice(1))).toThrow("数据分段不完整");
});
