import assert from "node:assert/strict";
import { test } from "vitest";
import { Outline } from "@indent/shared/domain/model.ts";
import {
  serializeClipboardNodes,
  deserializeClipboardNodes,
} from "../../src/rendering/clipboard.ts";
import {
  spaceCjkHtml,
  formatCjkSpacing,
} from "../../src/rendering/typography.ts";
import { inline } from "../../src/rendering/markdown.js";

test("结构化复制粘贴保留备注、待办、折叠与子树，且重新分配唯一 ID", () => {
  const model = new Outline([
    { id: "home", p: null, c: ["n1"], t: "首页" },
    {
      id: "n1",
      p: "home",
      c: ["n2"],
      t: "需求评审",
      note: "包含设计稿",
      task: true,
      done: true,
      fold: true,
    },
    { id: "n2", p: "n1", c: [], t: "子条目", bold: true },
  ]);

  const payload = serializeClipboardNodes([model.rows.get("n1")!], model);
  assert.match(payload.plain, /- \[x\] 需求评审/);
  assert.match(payload.html, /<ul><li><del>☑ 需求评审<\/del>/);
  assert.match(payload.html, /<p>包含设计稿<\/p>/);

  const restored = deserializeClipboardNodes(payload.indentJson);
  assert.ok(restored && restored.length === 2);
  assert.notEqual(restored[0].id, "n1");
  assert.equal(restored[0].note, "包含设计稿");
  assert.equal(restored[0].task, true);
  assert.equal(restored[0].done, true);
  assert.equal(restored[0].fold, true);
  assert.equal(restored[1].p, restored[0].id);
  assert.equal(restored[1].bold, true);
});

test("中英文渲染间距不修改源码，且跳过代码、链接与公式", () => {
  const html = inline(
    "使用React18与`const a1=2`和[文档Doc](https://example.com/a1)",
  );
  assert.match(
    html,
    /使用<span class="cjk-gap"><\/span>React18<span class="cjk-gap"><\/span>与/,
  );
  assert.match(html, /<code>const a1=2<\/code>/);
  assert.match(html, /href="https:\/\/example\.com\/a1">文档Doc<\/a>/);

  assert.equal(
    spaceCjkHtml("第1版发布<code>中文A1</code>结尾"),
    '第<span class="cjk-gap"></span>1<span class="cjk-gap"></span>版发布<code>中文A1</code>结尾',
  );

  assert.equal(
    formatCjkSpacing("支持TypeScript5和`foo1中文`及$x+1$与https://a.cn/v1测试"),
    "支持 TypeScript5 和`foo1中文`及$x+1$与https://a.cn/v1测试",
  );
});

test("手动间距处理跳过合法公式，价格和转义美元仍按正文处理", () => {
  assert.equal(
    formatCjkSpacing("$10和$20，\\$中文A\\$，$2中文B$，$中C$2"),
    "$10 和$20，\\$中文 A\\$，$2中文B$，$中 C$2",
  );
});
