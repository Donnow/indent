import { chromium } from "playwright-core";
import { globSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const executablePath =
  process.env.CHROME ||
  globSync(
    process.env.HOME +
      "/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell",
  ).at(-1);
const browser = await chromium.launch({ executablePath });
const ctx = await browser.newContext({
  permissions: ["clipboard-read", "clipboard-write"],
});
const page = await ctx.newPage();
const errors = [];
// Keep Chromium interception enabled between the empty and valid image picks.
// Re-registering a one-shot listener races the next keyboard activation.
const picks = [];
page.on("filechooser", (chooser) => {
  const resolve = picks.shift();
  if (resolve) resolve(chooser);
  else errors.push(new Error("意外的文件选择器"));
});
async function pickFile(activate) {
  let timer;
  const chosen = new Promise((resolve, reject) => {
    picks.push(resolve);
    timer = setTimeout(() => reject(new Error("未打开文件选择器")), 12000);
  });
  try {
    const [chooser] = await Promise.all([chosen, activate()]);
    return chooser;
  } finally {
    clearTimeout(timer);
  }
}
page.on("pageerror", (e) => {
  errors.push(e);
  console.log(e);
});
page.setDefaultTimeout(12000);
page.on("requestfailed", (req) => console.warn(req.url(), req.failure()));
const press = (k) => page.keyboard.press(k),
  type = (s) => page.keyboard.insertText(s);
const paste = async (t) => {
  await page.evaluate((s) => navigator.clipboard.writeText(s), t);
  await press("ControlOrMeta+v");
};
const cells = page.locator(".cell");
const saved = () =>
  page.waitForFunction(
    () => document.querySelector("#status")?.textContent === "已保存",
  );
try {
  await page.goto(process.env.URL || "http://127.0.0.1:58241/");
  await saved();
  await page.locator(".row .bullet").first().click();
  await page.locator(".title textarea").click();
  await press("End");
  await press("Enter");
  await type("/表格");
  await press("Enter");
  assert.equal(await cells.count(), 6);
  await paste("项目\t状态\t数量\n笔记\t**完成**\t12");
  assert.equal(await cells.nth(3).inputValue(), "笔记");
  await press("Shift+ArrowDown");
  await press("Shift+ArrowRight");
  await press("ControlOrMeta+c");
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    "项目\t状态\n笔记\t**完成**",
  );
  await press("Delete");
  assert.equal(await cells.nth(3).inputValue(), "");
  await press("ControlOrMeta+z");
  assert.equal(await cells.first().inputValue(), "项目");
  assert.equal(await cells.nth(3).inputValue(), "笔记");
  await cells.last().click();
  await press("Tab");
  assert.equal(await cells.count(), 9);
  await type("测试");
  await press("Tab");
  await type("新增");
  await press("Enter");
  assert.equal(await cells.count(), 12);
  await press("ControlOrMeta+z");
  await page.locator(".edge-add").click();
  assert.equal(await cells.count(), 12);
  await page.locator(".col-action").last().click();
  await page.getByText("删除列", { exact: true }).click();
  assert.equal(await cells.count(), 9);
  await page.locator(".col-action").last().click();
  await page.getByText("编辑 Markdown", { exact: true }).click();
  const source = page.locator(".table-source");
  await source.fill((await source.inputValue()).replace("项目", "事项"));
  await page.getByText("应用", { exact: true }).click();
  assert.equal(await cells.first().inputValue(), "事项");
  await cells.first().click();
  await press("ControlOrMeta+Enter");
  await type("/math");
  await press("Enter");
  await type("\\frac{a}{b}");
  await press("Enter");
  await type("> ");
  await type("公式 $x^2$");
  await press("Enter");
  assert.equal(await page.locator(".katex").count(), 2);
  const prices = "黑五报价 $10.60（套餐 A）/ $18.66（套餐 B）→ 售罄";
  await type(prices);
  await press("Enter");
  const priceRow = page.locator("article .row").filter({ hasText: "黑五报价" });
  async function checkPrices() {
    const preview = priceRow
      .locator(".preview")
      .filter({ hasText: "黑五报价" });
    await preview.waitFor();
    assert.equal(await preview.textContent(), prices);
    assert.equal(await preview.locator(".katex").count(), 0);
  }
  await checkPrices();
  await type("---");
  await press("Enter");
  await press("Enter");
  assert.equal(await page.locator(".rule").count(), 1);
  await page.waitForSelector("article .row textarea:focus");
  await type("/image");
  await page.locator("#pop .cmd.active").filter({ hasText: "图片" }).waitFor();
  const empty = await pickFile(() => press("Enter"));
  await empty.setFiles({
    name: "empty.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(0),
  });
  await page.getByText(/图片文件为空/).waitFor();
  assert.equal(await page.locator(".picture img").count(), 0);
  await press("Backspace");
  await type("e");
  await page.locator("#pop .cmd.active").filter({ hasText: "图片" }).waitFor();
  const chooser = await pickFile(() => press("Enter"));
  await chooser.setFiles({
    name: "pixel.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await page.waitForSelector(".picture img", { state: "attached" });
  await page.waitForSelector(".image textarea:focus");
  await type("插图");
  await press("Enter");
  await paste("| 名称 | 结果 |\n| --- | --- |\n| 数据 | 通过 |");
  assert.equal(await page.locator(".sheet").count(), 2);
  await saved();
  await page.reload();
  await saved();
  assert.equal(await page.locator(".picture img").count(), 1);
  assert.equal(await page.locator(".katex").count(), 2);
  await checkPrices();
  const priceInput = priceRow.locator("textarea").first();
  await priceInput.click();
  assert.equal(await priceInput.inputValue(), prices);
  assert.equal(await cells.count(), 13);
  assert.equal(await cells.first().inputValue(), "事项");
  await page.locator(".col-action").first().click();
  await page.getByText("右对齐", { exact: true }).click();
  await saved();
  await page.click("#status");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByText("导出当前完整备份").click(),
  ]);
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buffer = Buffer.concat(chunks),
    data = JSON.parse(buffer.toString());
  assert.ok(
    data.rows
      .find((x) => x.kind === "image")
      .image.startsWith("data:image/png"),
  );
  await page.locator("dialog .close").click();
  await cells.first().click();
  await type("替换");
  await saved();
  page.on("dialog", (d) => d.accept());
  await page.click("[title=工作区菜单]");
  const file = await pickFile(() =>
    page.getByText("导入 Markdown / JSON").click(),
  );
  await file.setFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer,
  });
  await page.waitForFunction(
    () => document.querySelector("article .title textarea")?.value === "首页",
  );
  await saved();
  await page
    .locator("aside .nav span")
    .filter({ hasText: "今天" })
    .first()
    .click();
  assert.equal(await cells.first().inputValue(), "事项");
  assert.equal(
    await page
      .locator(".record-head textarea")
      .first()
      .evaluate((e) => e.style.textAlign),
    "right",
  );
  assert.equal(await page.locator(".katex").count(), 2);
  assert.equal(await page.locator(".picture img").count(), 1);
  console.log("完整 JSON 导出、替换和恢复通过");
  await page.screenshot({ path: join(tmpdir(), "wf-blocks.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(120);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await press("ControlOrMeta+f");
  await page.locator("#search").fill("笔记");
  assert.equal(await page.locator(".sheet").count(), 1);
  assert.deepEqual(errors, []);
  console.log(
    "命令、表格编辑和 TSV、公式、引用、图片、分割线、刷新、窄屏与搜索通过",
  );
} finally {
  await browser.close();
}
