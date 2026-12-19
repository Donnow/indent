import assert from "node:assert/strict";
import { test } from "vitest";
import { Outline } from "@indent/shared/domain/model.ts";
import { buildExport } from "../../src/rendering/exportFormats.ts";

function sampleModel() {
  return new Outline([
    { id: "home", p: null, c: ["proj"], t: "我的工作区" },
    {
      id: "proj",
      p: "home",
      c: ["a", "b", "img"],
      t: "产品规划",
      note: "Q4 重点",
    },
    { id: "a", p: "proj", c: ["a1"], t: "核心功能", fold: true },
    { id: "a1", p: "a", c: [], t: "折叠内子节点" },
    { id: "b", p: "proj", c: [], t: "已完成任务", task: true, done: true },
    {
      id: "img",
      p: "proj",
      c: [],
      t: "架构图",
      kind: "image",
      image: "data:image/png;base64,AAAA",
    },
  ]);
}

test("多格式导出支持筛选备注、已完成项与折叠子树", () => {
  const model = sampleModel();
  const mdFull = buildExport(model, "proj", "markdown", {
    includeNotes: true,
    includeDone: true,
    includeFolded: true,
  });
  assert.equal(mdFull.extension, ".md");
  assert.match(mdFull.content, /Q4 重点/);
  assert.match(mdFull.content, /折叠内子节点/);
  assert.match(mdFull.content, /\[x\] 已完成任务/);

  const mdFiltered = buildExport(model, "proj", "markdown", {
    includeNotes: false,
    includeDone: false,
    includeFolded: false,
  });
  assert.doesNotMatch(mdFiltered.content, /Q4 重点/);
  assert.doesNotMatch(mdFiltered.content, /折叠内子节点/);
  assert.doesNotMatch(mdFiltered.content, /已完成任务/);
});

test("纯文本、富文本 HTML、OPML、AI 上下文与 JSON 均输出有效格式", () => {
  const model = sampleModel();
  const opts = { includeNotes: true, includeDone: true, includeFolded: true };

  const txt = buildExport(model, "proj", "text", opts);
  assert.equal(txt.extension, ".txt");
  assert.match(txt.content, /\[图片: 架构图\]/);

  const html = buildExport(model, "proj", "html", opts);
  assert.equal(html.extension, ".html");
  assert.ok(html.previewHtml?.includes("<h1>产品规划</h1>"));
  assert.ok(html.previewHtml?.includes("<ul>"));
  assert.ok(html.previewHtml?.includes("<del>"));

  const opml = buildExport(model, "proj", "opml", opts);
  assert.equal(opml.extension, ".opml");
  assert.match(opml.content, /<opml version="2\.0">/);
  assert.match(opml.content, /_complete="true"/);

  const ai = buildExport(model, "proj", "ai", opts);
  assert.match(ai.content, /<outline path="我的工作区 \/ 产品规划"/);
  assert.match(ai.content, /\[图片: 架构图\]/);
  assert.doesNotMatch(ai.content, /data:image\/png/);

  const json = buildExport(model, "proj", "json", opts);
  const parsed = JSON.parse(json.content);
  assert.equal(parsed.version, 2);
  assert.equal(parsed.rows.length, 6);
});
