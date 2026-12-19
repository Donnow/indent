import { test } from "vitest";
import assert from "node:assert/strict";
import { parse, markdown, inline } from "../../src/rendering/markdown.js";
import {
  grid,
  fillGrid,
  toTSV,
  fromTSV,
  tableMarkdown,
  readTable,
} from "@indent/shared/domain/table-data.js";
import { Outline } from "@indent/shared/domain/model.ts";
test("表格 TSV 与 Markdown 往返", () => {
  const rows = [
    ["A", "B"],
    ["x|y", 'a\n"b"\tc'],
  ];
  assert.deepEqual(fromTSV(toTSV(rows)), rows);
  const g = fillGrid(grid(1, 1), 0, 0, rows);
  assert.deepEqual(
    readTable(tableMarkdown(g).split("\n"), 0).table.cells,
    rows,
  );
});
test("新块导出、层级与索引", () => {
  const rows = parse(
    "- 父节点\n  - | 甲 | 乙 |\n    | --- | --- |\n    | 文字 | 数据 |\n  - > 引用\n  - $$x+y$$\n  - ---",
  );
  const out = markdown(rows.map((x, i) => [x, i ? 1 : 0]));
  assert.deepEqual(
    parse(out).map((x) => x.kind),
    [undefined, "table", "quote", "math", "divider"],
  );
  const m = new Outline([
    { id: "home", p: null, c: [rows[0].id], t: "" },
    { ...rows[0], p: "home" },
    ...rows.slice(1),
  ]);
  assert.equal(m.search("数据").size, 3);
  m.change(({ patch }) => patch(rows[1].id, { table: grid() }));
  assert.equal(m.search("数据").size, 0);
  assert.match(inline("公式 $x^2$"), /katex/);
});
