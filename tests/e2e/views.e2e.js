import { chromium } from "playwright-core";
import { globSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME ||
    globSync(
      process.env.HOME +
        "/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell",
    ).at(-1),
});
const errors = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1152, height: 800 },
  });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => {
    console.error(e);
    errors.push(e);
  });
  page.on("dialog", (d) => d.accept());
  await page.addInitScript(() => {
    const n = (id, t, c = []) => ({ id, t, c });
    localStorage.setItem(
      "wf-demo-1212-v1",
      JSON.stringify({
        locale: "zh",
        current: "home",
        root: n("home", "京都散步计划", [
          n("group", "沿途停留", [
            n("a", "出町柳", [
              {
                ...n("x", "时间::09:30", [n("sub", "提前十分钟到车站")]),
                note: "备注",
              },
            ]),
            n("b", "下鸭神社"),
          ]),
          {
            ...n("old", "原来的表格"),
            kind: "table",
            table: {
              header: true,
              widths: [120, 150],
              align: ["left", "right"],
              cells: [
                ["名称", "计划"],
                ["一乘寺", "逛书店"],
              ],
            },
          },
        ]),
      }),
    );
  });
  const field = (id, k = "t") =>
    page.locator(
      'article textarea[data-node="' + id + '"][data-field="' + k + '"]',
    );
  const menu = async (id, option) => {
    await field(id).click({ button: "right" });
    await page.locator("#pop").getByText(option, { exact: true }).click();
  };
  const press = (k) => page.keyboard.press(k);
  const saved = () =>
    page.waitForFunction(
      () => document.querySelector("#status")?.textContent === "已保存",
    );
  await page.goto(process.env.URL);
  await field("x").click();
  await press("End");
  await press("Enter");
  assert.equal(await field("x").inputValue(), "09:30");
  await press("Home");
  await press("Backspace");
  assert.equal(await field("x").inputValue(), "时间：09:30");
  assert.equal(await field("sub").inputValue(), "提前十分钟到车站");
  assert.equal(await field("x", "note").inputValue(), "备注");
  await press("ControlOrMeta+z");
  assert.equal(await field("x").inputValue(), "09:30");

  // Single colon stays plain text; full-width double colon becomes property;
  // duplicate property name keeps input and shows toast.
  await field("b").click();
  await press("End");
  await press("Enter");
  await press("Tab");
  await page.keyboard.insertText("说明：单冒号不转换");
  await press("Enter");
  assert.equal(await page.getByText("说明：", { exact: true }).count(), 0);
  await page.keyboard.insertText("费用：：500");
  await press("Enter");
  assert.equal(await page.getByText("费用：", { exact: true }).count(), 1);
  await press("Enter");
  await page.keyboard.insertText("费用::999");
  await press("Enter");
  await page.locator("#toast").filter({ hasText: "重复" }).waitFor();
  assert.equal(await page.getByText("费用：", { exact: true }).count(), 1);
  await press("ControlOrMeta+a");
  await press("Backspace");
  await press("Backspace");

  await menu("group", "以表格显示");
  assert.equal(await field("a", "value:1").inputValue(), "09:30");
  // Row "a" has a property with sub-notes so it stays expandable; clearing its
  // cell preserves the property node and its sub-note.
  assert.equal(
    await page
      .locator(
        '.row:has(textarea[data-node="a"][data-field="value:0"]) button.fold',
      )
      .count(),
    1,
  );
  // A row with only simple properties has no redundant fold arrow in table view.
  await page.locator(".edge-row").click();
  await page.keyboard.insertText("一乘寺");
  await press("Tab");
  await page.keyboard.insertText("13:00");
  assert.equal(
    await page
      .locator(".row")
      .filter({ has: page.locator('textarea[data-field="value:0"]') })
      .last()
      .locator("button.fold")
      .count(),
    0,
  );
  await press("ControlOrMeta+z");
  await press("ControlOrMeta+z");
  await field("a", "value:1").fill("");
  assert.equal(await field("sub").inputValue(), "提前十分钟到车站");
  await field("a", "value:1").fill("09:30");
  await field("b", "value:1").fill("10:30");
  // Repeated inline header rename in table view keeps column ID & updates sub-key.
  await field("group", "column:1").fill("时刻");
  await field("group", "column:1").blur();
  await field("group", "column:1").fill("出发");
  await field("group", "column:1").blur();
  assert.equal(await field("group", "column:1").inputValue(), "出发");
  assert.equal(await page.getByText("出发：", { exact: true }).count(), 1);
  await field("group", "column:1").fill("时间");
  await field("group", "column:1").blur();

  // Deleting a column converts properties to plain text and preserves sub-notes;
  // undo restores the column and property semantics.
  await page.locator(".col-action").nth(1).click();
  await page.locator("#pop").getByText("删除列", { exact: true }).click();
  assert.equal(await field("x").inputValue(), "时间：09:30");
  assert.equal(await field("sub").inputValue(), "提前十分钟到车站");
  await press("ControlOrMeta+z");
  assert.equal(await field("a", "value:1").inputValue(), "09:30");

  await saved();
  await page.screenshot({ path: join(tmpdir(), "indent-records.png") });
  await menu("group", "以大纲显示");
  assert.equal(await page.getByText("名称：", { exact: true }).count(), 0);
  assert.equal(await page.getByText("时间：", { exact: true }).count(), 2);
  await menu("group", "设置标题列名");
  await page.locator("dialog input").fill("地点");
  await press("Enter");
  assert.equal(await page.getByText("地点：", { exact: true }).count(), 2);
  await menu("group", "清除标题列名");
  await saved();
  await page.click("#status");
  const upgrade = () => page.getByText(/备份并升级旧表格/).click();
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "backup" && typeof args[1] === "string") {
        IDBObjectStore.prototype.put = put;
        this.transaction.abort();
        return;
      }
      return put.apply(this, args);
    };
  });
  await upgrade();
  await page.locator("#toast").filter({ hasText: "升级失败" }).waitFor();
  assert.equal(await page.locator(".sheet-bar").count(), 1);
  await upgrade();
  await field("old", "column:0").waitFor();
  await saved();
  await page.reload();
  await field("old", "column:0").waitFor();
  assert.equal(await field("grid:old:r1", "value:1").inputValue(), "逛书店");
  await page.setViewportSize({ width: 390, height: 844 });
  // Resizing can remount virtual rows before the document width settles.
  await page.waitForFunction(
    () =>
      document.documentElement.scrollWidth <= innerWidth &&
      !!document.querySelector(
        '.record-head[data-group="old"] .record-track',
      ) &&
      !!document.querySelector(
        '.record-strip[data-group="old"][data-r="1"] .record-track',
      ),
  );
  // Horizontal wheel on a wide table pans header and all rows together without
  // native per-row scrolling or document horizontal overscroll.
  const scrollCheck = await page.evaluate(() => {
    const rootStyle = getComputedStyle(document.documentElement);
    const asideStyle = getComputedStyle(document.querySelector("aside"));
    const sideBodyStyle = getComputedStyle(
      document.querySelector("aside .side-body"),
    );
    const mainStyle = getComputedStyle(document.querySelector("main"));
    const editorScrollStyle = getComputedStyle(
      document.querySelector(".editor-scroll"),
    );
    const head = document.querySelector(
      '.record-strip.record-head[data-group="old"]',
    );
    const row = document.querySelector(
      '.record-strip[data-group="old"][data-r="1"]',
    );
    const headTrack = head.querySelector(".record-track");
    const rowTrack = row.querySelector(".record-track");
    row.dispatchEvent(
      new WheelEvent("wheel", {
        deltaX: 120,
        deltaY: 0,
        bubbles: true,
        cancelable: true,
      }),
    );
    return {
      overscrollX: rootStyle.overscrollBehaviorX,
      rootOverflow: rootStyle.overflow,
      asideOverflow: asideStyle.overflow,
      sideBodyOverflowY: sideBodyStyle.overflowY,
      mainOverflow: mainStyle.overflow,
      editorOverflowY: editorScrollStyle.overflowY,
      overflowX: getComputedStyle(row).overflowX,
      headScrollLeft: head.scrollLeft,
      rowScrollLeft: row.scrollLeft,
      headTransform: headTrack.style.transform,
      rowTransform: rowTrack.style.transform,
      windowScrollX: window.scrollX,
      windowScrollY: window.scrollY,
    };
  });
  assert.equal(scrollCheck.overscrollX, "none");
  assert.equal(scrollCheck.rootOverflow, "hidden");
  assert.equal(scrollCheck.asideOverflow, "hidden");
  assert.equal(scrollCheck.sideBodyOverflowY, "auto");
  assert.equal(scrollCheck.mainOverflow, "hidden");
  assert.equal(scrollCheck.editorOverflowY, "auto");
  assert.equal(scrollCheck.overflowX, "clip");
  assert.equal(scrollCheck.headScrollLeft, 0);
  assert.equal(scrollCheck.rowScrollLeft, 0);
  assert.equal(scrollCheck.windowScrollX, 0);
  assert.equal(scrollCheck.windowScrollY, 0);
  assert.equal(scrollCheck.headTransform, scrollCheck.rowTransform);
  await page.screenshot({ path: join(tmpdir(), "indent-records-mobile.png") });
  await page.setViewportSize({ width: 1152, height: 800 });
  await page.click("#status");
  assert.equal(await page.getByText(/备份并升级旧表格/).count(), 0);
  await page
    .locator(".version")
    .filter({ hasText: "表格迁移前" })
    .getByText("恢复")
    .click();
  await page.locator(".sheet-bar").waitFor();
  await saved();
  await page.reload();
  await page.locator(".sheet-bar").waitFor();
  assert.equal(await field("x").inputValue(), "09:30");
  assert.deepEqual(errors, []);
  console.log("属性子树、标题列、双向视图、备份失败、旧表升级及恢复通过");
} finally {
  await browser.close();
}
