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
  const toggle = page.locator("#directory-toggle");
  await toggle.waitFor();
  assert.equal(
    (await page.locator("header .workspace").innerText()).trim(),
    "一格 · Indent",
  );
  assert.equal(await page.locator("header .workspace .brand-mark").count(), 1);
  assert.equal(
    await page
      .locator('link[rel="icon"][type="image/svg+xml"]')
      .getAttribute("href"),
    "/favicon.svg",
  );
  const toolbar = () =>
    page
      .locator("header button")
      .evaluateAll((items) => items.map((b) => b.getBoundingClientRect().x));
  const anchor = await toolbar();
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
  for (const expanded of ["false", "true"]) {
    await toggle.click();
    await waitLayout();
    assert.equal(await toggle.getAttribute("aria-expanded"), expanded);
    assert.deepEqual(await toolbar(), anchor);
    assert.deepEqual(
      await field.evaluate((e) => [
        e === document.activeElement,
        e.selectionStart,
        e.selectionEnd,
        e.scrollHeight <= e.clientHeight + 1,
      ]),
      [true, 5, 9, true],
    );
  }
  await page.locator(".workspace").click();
  assert.equal(
    await page.locator("#pop").getByText("导入 Markdown / JSON").count(),
    1,
  );
  await page.keyboard.press("Escape");
  await page.click("[title=页面选项]");
  assert.equal(
    await page.locator("#pop").getByText("导入 Markdown / JSON").count(),
    0,
  );
  await page.keyboard.press("Escape");
  await page.click("[title=显示选项]");
  await page.getByText("隐藏已完成项", { exact: true }).click();
  assert.equal(await page.locator(".row.done").count(), 0);
  await page.click("[title=显示选项]");
  await page.getByText("显示已完成项", { exact: true }).click();
  await page.locator(".row.done").first().waitFor();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 750 });
  await page.waitForSelector("aside.off", { state: "attached" });
  await toggle.click();
  await page.waitForSelector("aside:not(.off)");
  assert.equal(
    await page
      .locator("aside")
      .evaluate((e) => getComputedStyle(e).transitionDuration),
    "0s",
  );
  await page.locator("aside .favorite .jump").first().click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await page.keyboard.press("Meta+k");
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
    "目录开合、顶栏定位、长标题选区、菜单分组、减少动态效果及窄屏查找通过",
  );
} finally {
  await browser.close();
}
