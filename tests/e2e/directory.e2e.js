import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { chromium } from "playwright-core";

const executablePath =
  process.env.CHROME ||
  globSync(
    process.env.HOME +
      "/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell",
  ).at(-1);
const browser = await chromium.launch({ executablePath });
try {
  const page = await browser.newPage({ viewport: { width: 930, height: 720 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.URL);
  const sideToggle = page.locator("#side-toggle");
  const expandToggle = page.locator("#directory-toggle");
  await sideToggle.waitFor();
  assert.equal(
    (await page.locator("aside .workspace").innerText()).trim(),
    "一格 · Indent",
  );
  assert.equal(await page.locator("aside .workspace .brand-mark").count(), 1);
  assert.equal(
    await page
      .locator('link[rel="icon"][type="image/svg+xml"]')
      .getAttribute("href"),
    "/favicon.svg",
  );
  const field = page.locator(".row textarea[data-field=t]").first();
  await field.fill("编辑长中文标题时，切换目录仍能看到全部文字。".repeat(7));
  await field.evaluate((e) => e.setSelectionRange(5, 9));
  const waitLayout = () =>
    page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await Promise.all(
        document
          .getAnimations()
          .map((animation) => animation.finished.catch(() => {})),
      );
      await new Promise(requestAnimationFrame);
    });
  const expandedMainLeft = await page
    .locator("main")
    .evaluate((e) => e.getBoundingClientRect().left);
  await sideToggle.click();
  await waitLayout();
  assert.equal(await expandToggle.getAttribute("aria-expanded"), "false");
  const collapsedMainLeft = await page
    .locator("main")
    .evaluate((e) => e.getBoundingClientRect().left);
  assert.ok(
    collapsedMainLeft < expandedMainLeft,
    "收起目录后白纸卡片应向左展开",
  );
  assert.equal(
    (await page.locator("header .workspace").innerText()).trim(),
    "一格 · Indent",
  );
  assert.deepEqual(
    await field.evaluate((e) => [
      e === document.activeElement,
      e.selectionStart,
      e.selectionEnd,
      e.scrollHeight <= e.clientHeight + 1,
    ]),
    [true, 5, 9, true],
  );
  await expandToggle.click();
  await waitLayout();
  assert.equal(await sideToggle.getAttribute("aria-expanded"), "true");
  assert.equal(
    await page.locator("main").evaluate((e) => e.getBoundingClientRect().left),
    expandedMainLeft,
  );
  assert.deepEqual(
    await field.evaluate((e) => [
      e === document.activeElement,
      e.selectionStart,
      e.selectionEnd,
      e.scrollHeight <= e.clientHeight + 1,
    ]),
    [true, 5, 9, true],
  );
  await page.locator("aside .workspace").click();
  assert.equal(
    await page.locator("#pop").getByText("导入 Markdown / JSON").count(),
    1,
  );
  await page.keyboard.press("Escape");
  await page.locator("aside .side-search").click();
  await page.locator("#search").waitFor();
  await page.keyboard.press("Escape");
  await page.click("[title=页面选项]");
  assert.equal(
    await page.locator("#pop").getByText("导入 Markdown / JSON").count(),
    0,
  );
  await page.locator("#pop").getByText("导出与预览…").click();
  await page.locator("dialog.export-dialog").waitFor();
  await page.locator(".export-tab", { hasText: "AI 上下文" }).click();
  assert.match(
    await page.locator(".export-code").textContent(),
    /<outline path=/,
  );
  await page.locator(".export-tab", { hasText: "富文本" }).click();
  await page.locator(".export-rich ul").first().waitFor();
  await page.locator(".export-tab", { hasText: "OPML" }).click();
  assert.match(
    await page.locator(".export-code").textContent(),
    /<opml version="2\.0">/,
  );
  await page.locator("dialog.export-dialog .close").click();
  await page.click("[title=显示选项]");
  await page.getByText("隐藏已完成项", { exact: true }).click();
  assert.equal(await page.locator(".row.done").count(), 0);
  await page.click("[title=显示选项]");
  await page.getByText("显示已完成项", { exact: true }).click();
  await page.locator(".row.done").first().waitFor();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 750 });
  await page.waitForSelector("aside.off", { state: "attached" });
  await expandToggle.click();
  await page.waitForSelector("aside:not(.off)");
  assert.equal(
    await page
      .locator("aside")
      .evaluate((e) => getComputedStyle(e).transitionDuration),
    "0s",
  );
  await page.locator("aside .favorite .jump").first().click();
  assert.equal(await expandToggle.getAttribute("aria-expanded"), "false");
  await page.keyboard.press("ControlOrMeta+k");
  await page.locator("#search").fill("项目");
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    320,
  );
  await page.keyboard.press("Escape");
  await page.locator(".dots").first().click();
  await page
    .locator("#pop")
    .getByText("转为普通条目", { exact: false })
    .first()
    .waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "目录开合、纸卡展开、长标题选区、菜单分组、减少动态效果及窄屏查找通过",
  );
} finally {
  await browser.close();
}
