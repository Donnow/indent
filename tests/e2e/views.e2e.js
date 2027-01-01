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
  const context = await browser.newContext({
    viewport: { width: 1152, height: 800 },
  });
  const page = await context.newPage();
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

  // Inline header error tolerance: empty or duplicate name keeps draft, shows
  // inline red error with role="alert", and Escape restores original name.
  await field("group", "column:1").fill("");
  await field("group", "column:1").blur();
  assert.equal(await field("group", "column:1").inputValue(), "");
  assert.equal(
    await field("group", "column:1").getAttribute("aria-invalid"),
    "true",
  );
  const headAlert = page.locator(
    '.record-head[data-group="group"] .record-cell[data-c="1"] [role="alert"]',
  );
  await headAlert.waitFor({ state: "visible" });
  assert.match(await headAlert.textContent(), /列名不能为空/);
  await field("group", "column:1").click();
  await field("group", "column:1").fill("名称");
  await field("group", "column:1").blur();
  assert.equal(await field("group", "column:1").inputValue(), "名称");
  assert.match(await headAlert.textContent(), /与「名称」列重名/);
  await field("group", "column:1").click();
  await press("Escape");
  assert.equal(await field("group", "column:1").inputValue(), "出发");
  assert.equal(await headAlert.isVisible(), false);
  await field("group", "column:1").fill("时间");
  await field("group", "column:1").blur();

  // Rename property dialog: shows affected record count, live preview, validation,
  // and updates both table header and outline property prefix.
  await page.locator(".col-action").nth(1).click();
  await page.locator("#pop").getByText("重命名属性", { exact: true }).click();
  const dlg = page.locator("dialog.column-dialog");
  await dlg.waitFor({ state: "visible" });
  assert.equal(await dlg.locator("label").count(), 1);
  assert.equal(await dlg.locator("input.field, button.option").count(), 0);
  assert.match(await dlg.locator(".form-preview").textContent(), /2 条记录/);
  await dlg.locator("input.form-input").fill("名称");
  await dlg.locator('[role="alert"]').waitFor({ state: "visible" });
  assert.match(
    await dlg.locator('[role="alert"]').textContent(),
    /已存在同名列/,
  );
  assert.equal(
    await dlg.getByRole("button", { name: "保存", exact: true }).isDisabled(),
    true,
  );
  await dlg.locator("input.form-input").fill("时段");
  assert.equal(await dlg.locator('[role="alert"]').isVisible(), false);
  assert.match(await dlg.locator(".form-preview").textContent(), /时段：/);
  await dlg.getByRole("button", { name: "保存", exact: true }).click();
  await dlg.waitFor({ state: "detached" });
  assert.equal(await field("group", "column:1").inputValue(), "时段");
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

  // Set title column dialog: live dual-view preview, IME protection, Escape cancel,
  // Save on Enter, and inline "恢复默认「名称」" shortcut (including conflict block).
  await menu("group", "设置标题列名");
  await dlg.waitFor({ state: "visible" });
  assert.equal(
    await dlg.getByRole("button", { name: "恢复默认「名称」" }).count(),
    0,
  );
  const titleInput = dlg.locator("input.form-input");
  await titleInput.fill("地点");
  assert.match(await dlg.locator(".form-preview").textContent(), /地点：/);
  // IME keyCode 229 Enter must not submit the dialog.
  await titleInput.evaluate((el) => {
    el.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  assert.equal(await dlg.isVisible(), true);
  await press("Escape");
  await dlg.waitFor({ state: "detached" });
  assert.equal(await page.getByText("地点：", { exact: true }).count(), 0);

  await menu("group", "设置标题列名");
  await dlg.locator("input.form-input").fill("地点");
  await press("Enter");
  await dlg.waitFor({ state: "detached" });
  assert.equal(await page.getByText("地点：", { exact: true }).count(), 2);

  // Add property dialog: quick chips, auto-fill existing value, title-column
  // conflict block, and creating a new property named "名称".
  await menu("a", "添加属性");
  await dlg.waitFor({ state: "visible" });
  const nameIn = dlg.locator("input.form-input").nth(0);
  const valIn = dlg.locator("input.form-input").nth(1);
  assert.equal(
    await dlg.getByRole("button", { name: "保存", exact: true }).isDisabled(),
    true,
  );
  await dlg.locator(".form-chip").filter({ hasText: "+ 时间" }).click();
  assert.equal(await nameIn.inputValue(), "时间");
  assert.equal(await valIn.inputValue(), "09:30");
  await nameIn.fill("地点");
  await dlg.locator('[role="alert"]').waitFor({ state: "visible" });
  assert.match(await dlg.locator('[role="alert"]').textContent(), /标题列/);
  assert.equal(
    await dlg.getByRole("button", { name: "保存", exact: true }).isDisabled(),
    true,
  );
  await nameIn.fill("名称");
  await valIn.fill("示例别名");
  await press("Enter");
  await dlg.waitFor({ state: "detached" });
  assert.equal(await page.getByText("名称：", { exact: true }).count(), 1);

  // Attempting "恢复默认「名称」" while a property named "名称" exists must block.
  await menu("group", "设置标题列名");
  await dlg.waitFor({ state: "visible" });
  await dlg.getByRole("button", { name: "恢复默认「名称」" }).click();
  await dlg.locator('[role="alert"]').waitFor({ state: "visible" });
  assert.match(
    await dlg.locator('[role="alert"]').textContent(),
    /已有属性列叫「名称」/,
  );
  assert.equal(await dlg.isVisible(), true);
  await dlg.getByRole("button", { name: "取消", exact: true }).click();
  await dlg.waitFor({ state: "detached" });
  // Undo adding the temporary "名称" property, then restore default title inside dialog.
  await press("ControlOrMeta+z");
  assert.equal(await page.getByText("名称：", { exact: true }).count(), 0);
  await menu("group", "设置标题列名");
  await dlg.getByRole("button", { name: "恢复默认「名称」" }).click();
  await dlg.waitFor({ state: "detached" });
  assert.equal(await page.getByText("地点：", { exact: true }).count(), 0);

  // Concurrent edit conflict preserves user draft inside column dialog.
  await saved();
  await menu("group", "设置标题列名");
  await dlg.waitFor({ state: "visible" });
  await dlg.locator("input.form-input").fill("并发草稿列名");
  const peer = await context.newPage();
  await peer.goto(process.env.URL);
  const peerGroup = peer.locator(
    'article textarea[data-node="group"][data-field="t"]',
  );
  await peerGroup.fill("沿途停留（同步更新）");
  await peerGroup.blur();
  await peer.waitForFunction(
    () => document.querySelector("#status")?.textContent === "已保存",
  );
  await peer.close();
  await page.waitForFunction(
    () =>
      document.querySelector(
        'article textarea[data-node="group"][data-field="t"]',
      )?.value === "沿途停留（同步更新）",
  );
  await dlg.getByRole("button", { name: "保存", exact: true }).click();
  await dlg.locator('[role="alert"]').waitFor({ state: "visible" });
  assert.match(await dlg.locator('[role="alert"]').textContent(), /草稿已保留/);
  assert.equal(
    await dlg.locator("input.form-input").inputValue(),
    "并发草稿列名",
  );
  await dlg.getByRole("button", { name: "取消", exact: true }).click();
  await dlg.waitFor({ state: "detached" });
  await field("group").fill("沿途停留");
  await field("group").blur();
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
  // Mobile (390px) column dialog uses >=16px inputs, single-column preview, and
  // touch-friendly buttons without horizontal overflow.
  await menu("group", "设置标题列名");
  await dlg.waitFor({ state: "visible" });
  const mobileDialogCheck = await page.evaluate(() => {
    const dialogEl = document.querySelector("dialog.column-dialog");
    const inputEl = dialogEl.querySelector("input.form-input");
    const saveEl = dialogEl.querySelector(".form-btn-primary");
    const gridEl = dialogEl.querySelector(".form-preview-grid");
    const rect = dialogEl.getBoundingClientRect();
    const saveRect = saveEl.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth > innerWidth,
      left: rect.left,
      right: rect.right,
      fontSize: parseFloat(getComputedStyle(inputEl).fontSize),
      saveHeight: saveRect.height,
      gridCols: getComputedStyle(gridEl).gridTemplateColumns.split(" ").length,
    };
  });
  assert.equal(mobileDialogCheck.overflow, false);
  assert.ok(mobileDialogCheck.left >= 0 && mobileDialogCheck.right <= 390);
  assert.ok(mobileDialogCheck.fontSize >= 16);
  assert.ok(mobileDialogCheck.saveHeight >= 40);
  assert.equal(mobileDialogCheck.gridCols, 1);
  await dlg.getByRole("button", { name: "取消", exact: true }).click();
  await dlg.waitFor({ state: "detached" });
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
