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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.URL);

  const rows = page.locator(".row textarea[data-field=t]");
  await rows.first().waitFor();

  // 未聚焦时不显示吸顶编辑条
  assert.equal(await page.locator("#mobile-bar").count(), 0);

  // 聚焦页面标题时工具条出现且缩进禁用，回车在顶层创建三条全新测试节点
  await page.locator("article > .title textarea").click();
  const bar = page.locator("#mobile-bar");
  await bar.waitFor();
  assert.equal(
    await bar.locator('button[aria-label="缩进"]').isDisabled(),
    true,
    "页面标题聚焦时缩进应禁用",
  );
  await page.keyboard.press("Enter");
  await page.keyboard.type("移动测试一");
  await page.keyboard.press("Enter");
  await page.keyboard.type("移动测试二");
  await page.keyboard.press("Enter");
  await page.keyboard.type("移动测试三");

  const node2 = page
    .locator(".row")
    .filter({ has: page.locator('textarea[data-field="t"]') })
    .nth(1);
  const ta2 = node2.locator('textarea[data-field="t"]');
  await ta2.click();
  await ta2.evaluate((e) => e.setSelectionRange(2, 4));

  const getDepth = (text) =>
    page.evaluate((t) => {
      for (const row of document.querySelectorAll(".row")) {
        const ta = row.querySelector('textarea[data-field="t"]');
        if (ta && ta.value === t) return row.style.getPropertyValue("--depth");
      }
      return null;
    }, text);

  assert.equal(await getDepth("移动测试二"), "0");
  assert.equal(
    await bar.locator('button[aria-label="减少缩进"]').isDisabled(),
    true,
  );
  assert.equal(
    await bar.locator('button[aria-label="缩进"]').isDisabled(),
    false,
  );

  // 点击工具条「缩进」，验证深度增加且焦点与选区未丢失
  await bar.locator('button[aria-label="缩进"]').click();
  assert.equal(await getDepth("移动测试二"), "1");
  assert.deepEqual(
    await page.evaluate(() => {
      const e = document.activeElement;
      return e instanceof HTMLTextAreaElement
        ? [e.value, e.selectionStart, e.selectionEnd]
        : null;
    }),
    ["移动测试二", 2, 4],
  );

  // 点击工具条「减少缩进」，恢复顶层并保留选区
  await bar.locator('button[aria-label="减少缩进"]').click();
  assert.equal(await getDepth("移动测试二"), "0");
  assert.deepEqual(
    await page.evaluate(() => {
      const e = document.activeElement;
      return e instanceof HTMLTextAreaElement
        ? [e.value, e.selectionStart, e.selectionEnd]
        : null;
    }),
    ["移动测试二", 2, 4],
  );

  // 点击「下移」与「上移」
  await bar.locator('button[aria-label="下移"]').click();
  const orderAfterDown = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll('.row textarea[data-field="t"]'),
      (e) => e.value,
    ).slice(0, 3),
  );
  assert.deepEqual(orderAfterDown, ["移动测试一", "移动测试三", "移动测试二"]);

  await bar.locator('button[aria-label="上移"]').click();
  const orderAfterUp = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll('.row textarea[data-field="t"]'),
      (e) => e.value,
    ).slice(0, 3),
  );
  assert.deepEqual(orderAfterUp, ["移动测试一", "移动测试二", "移动测试三"]);

  // 点击待办、完成与备注按钮
  await bar.locator('button[aria-label="转为待办事项"]').click();
  assert.equal(
    await bar.locator('button[aria-label="转为普通条目"]').count(),
    1,
  );
  await bar.locator('button[aria-label="标为已完成"]').click();
  assert.equal(await bar.locator('button[aria-label="标为未完成"]').count(), 1);
  await bar.locator('button[aria-label="添加备注"]').click();
  const noteFocused = await page.evaluate(() => {
    const e = document.activeElement;
    return e instanceof HTMLTextAreaElement
      ? [e.dataset.field, getComputedStyle(e).fontSize]
      : null;
  });
  assert.deepEqual(noteFocused, ["note", "16px"]);

  // 点击撤销与重做
  assert.equal(
    await bar.locator('button[aria-label="撤销"]').isDisabled(),
    false,
  );
  await bar.locator('button[aria-label="撤销"]').click();
  assert.equal(
    await bar.locator('button[aria-label="重做"]').isDisabled(),
    false,
  );
  await bar.locator('button[aria-label="重做"]').click();

  // 点击收起键盘后工具条消失
  await bar.locator('button[aria-label="收起键盘"]').click();
  assert.equal(await page.locator("#mobile-bar").count(), 0);

  // 非编辑态下点击节点菜单，使用顶部快捷栏缩进且不自动弹起工具条
  const row2Dots = page
    .locator(".row")
    .filter({ has: page.locator('textarea[data-field="t"]') })
    .nth(1)
    .locator(".dots");
  await row2Dots.click();
  await page.locator("#pop .pop-quick button[aria-label='缩进']").click();
  assert.equal(await getDepth("移动测试二"), "1");
  assert.equal(await page.locator("#mobile-bar").count(), 0);

  // 代码块中工具条缩进与反缩进执行 2 空格缩进
  await page
    .locator(".row")
    .filter({ has: page.locator('textarea[data-field="t"]') })
    .nth(2)
    .locator('textarea[data-field="t"]')
    .click();
  await page.keyboard.press("Enter");
  await page.keyboard.type("```js");
  await page.keyboard.press("Enter");
  await page.keyboard.type("const a = 1;");
  await page.evaluate(() => {
    const e = document.activeElement;
    if (e instanceof HTMLTextAreaElement) e.setSelectionRange(0, 0);
  });
  await bar.locator('button[aria-label="缩进"]').click();
  assert.equal(
    await page.evaluate(() => document.activeElement?.value),
    "  const a = 1;",
  );
  await bar.locator('button[aria-label="减少缩进"]').click();
  assert.equal(
    await page.evaluate(() => document.activeElement?.value),
    "const a = 1;",
  );

  // 320px 超窄屏下聚焦嵌套节点与跨层多选均零横向溢出，且直属父级引导线正确贯通
  await page.setViewportSize({ width: 320, height: 750 });
  await page
    .locator(".row")
    .filter({ has: page.locator('textarea[data-field="t"]') })
    .nth(1)
    .locator('textarea[data-field="t"]')
    .focus();
  assert.equal(
    await page.locator(".row[data-active-guide]").count(),
    1,
    "窄屏聚焦缩进节点时应高亮直属父级引导线",
  );
  await page.keyboard.press("Shift+ArrowUp");
  assert.equal(await page.locator(".row[data-pick]").count(), 2);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    320,
  );
  await page.keyboard.press("Escape");

  // 切换桌面视口后移动端工具条隐藏
  await page.setViewportSize({ width: 1280, height: 800 });
  assert.equal(await page.locator("#mobile-bar").isVisible(), false);

  assert.deepEqual(errors, []);
  console.log("移动端键盘吸顶编辑条、光标保持、快捷菜单与代码块缩进验收通过");
} finally {
  await browser.close();
}
