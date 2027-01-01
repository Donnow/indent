import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { globSync } from "node:fs";
const executablePath =
  process.env.CHROME ||
  globSync(
    process.env.HOME +
      "/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell",
  ).at(-1);
const browser = await chromium.launch({ executablePath });
const url = process.env.URL || "http://127.0.0.1:58241/";
try {
  const ctx = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await ctx.newPage(),
    errors = [];
  page.on("pageerror", (e) => {
    console.log(e);
    errors.push(e);
  });
  page.setDefaultTimeout(6000);
  page.on("dialog", (d) => d.accept());
  const press = (k) => page.keyboard.press(k);
  const saved = () =>
    page.waitForFunction(
      () => document.querySelector("#status")?.textContent === "已保存",
    );
  const rows = page.locator(".row textarea[data-field=t]");
  const active = () => page.evaluate(() => document.activeElement.value);
  await page.addInitScript(() => {
    if (!localStorage.getItem("wf-demo-1212-v1"))
      localStorage.setItem(
        "wf-demo-1212-v1",
        JSON.stringify({
          locale: "zh-CN",
          current: "home",
          root: {
            id: "home",
            t: "旧版",
            c: ["甲", "乙", "丙"].map((t, i) => ({ id: "id" + i, t, c: [] })),
          },
        }),
      );
  });
  await page.goto(url);
  await saved();
  assert.equal(await rows.count(), 3);
  await page.locator(".row .bullet").first().click();
  const title = page.locator("article .title textarea");
  await title.fill("标题联动");
  await saved();
  assert.equal(
    await page.locator("#crumb button").last().textContent(),
    "标题联动",
  );
  assert.equal(
    await page.locator('aside [data-label="id0"]').textContent(),
    "标题联动",
  );
  assert.equal(await active(), "标题联动");
  await title.fill("");
  await title.blur();
  assert.equal(
    await page.locator("article .title .preview").textContent(),
    "未命名",
  );
  assert.equal(await title.getAttribute("placeholder"), "未命名");
  await title.fill("甲");
  await saved();
  await page.locator('[title="后退"]').click();
  await page.locator('[title="前进"]').click();
  assert.equal(await title.inputValue(), "甲");
  assert.equal(await page.title(), "甲 · 一格 · Indent");
  await page.locator('[title="首页"]').click();
  console.log("标题、侧栏与面包屑同步更新，保存期间保持焦点，前进和后退通过");
  await page.locator(".row").first().hover();
  await page.locator(".row .dots").first().click();
  await page.locator("#pop button").filter({ hasText: "删除" }).click();
  await saved();
  assert.equal(await page.locator("#toast").isVisible(), false);
  assert.equal(await rows.count(), 2);
  await press("ControlOrMeta+z");
  await saved();
  assert.equal(await rows.first().inputValue(), "甲");
  assert.equal(await rows.count(), 3);
  const taskCount = () => page.locator(".task").count();
  await rows.first().focus();
  await press("Home");
  await press("ControlOrMeta+Shift+l");
  assert.equal(await taskCount(), 1);
  assert.equal(await active(), "甲");
  assert.equal(
    await page.evaluate(() => document.activeElement.selectionStart),
    0,
  );
  await press("ControlOrMeta+Enter");
  assert.equal(await page.locator(".row.done").count(), 1);
  await press("Backspace");
  assert.equal(await page.locator(".row.done").count(), 0);
  assert.equal(await taskCount(), 0);
  assert.equal(await rows.count(), 3);
  await press("ControlOrMeta+z");
  assert.equal(await page.locator(".row.done .task").count(), 1);
  await press("ControlOrMeta+Shift+z");
  assert.equal(await page.locator(".task-switch").count(), 0);
  await page.locator(".row .dots").first().click();
  await page.locator("#pop button").filter({ hasText: "转为待办事项" }).click();
  assert.equal(await taskCount(), 1);
  await rows.first().focus();
  await press("Shift+ArrowDown");
  await press("Control+Shift+l");
  assert.equal(await taskCount(), 2);
  await press("Control+Shift+l");
  assert.equal(await taskCount(), 0);
  await press("Escape");
  await rows.first().focus();
  await press("Home");
  await page.keyboard.insertText("[] ");
  assert.equal(await taskCount(), 1);
  assert.equal(await active(), "甲");
  await press("Backspace");
  assert.equal(await taskCount(), 0);
  console.log("待办快捷键、完成后转换、撤销、行菜单切换、批量切换与前缀通过");
  await rows.first().focus();
  await press("Shift+ArrowDown");
  await press("ControlOrMeta+c");
  await press("Escape");
  await rows.last().focus();
  await press("End");
  await press("Enter");
  await press("ControlOrMeta+v");
  assert.equal(await rows.count(), 5);
  await press("ControlOrMeta+z");
  await press("ControlOrMeta+z");
  assert.equal(await rows.count(), 3);
  await rows.first().focus();
  await press("End");
  await press("ArrowRight");
  assert.equal(await active(), "乙");
  await press("Shift+ArrowDown");
  await press("ControlOrMeta+c");
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(clip, "- 乙\n- 丙");
  await press("Backspace");
  assert.equal(await rows.count(), 1);
  await press("ControlOrMeta+z");
  assert.equal(await rows.count(), 3);
  await press("ControlOrMeta+Shift+z");
  assert.equal(await rows.count(), 1);
  await press("ControlOrMeta+z");
  await rows.last().focus();
  await press("End");
  await press("Enter");
  const paste = async (text) => {
    await page.evaluate((s) => navigator.clipboard.writeText(s), text);
    await press("ControlOrMeta+v");
  };
  await paste("父节点\n  - [x] 子节点\n  - 子节点二\n末尾");
  assert.equal(await rows.count(), 7);
  // 反向跨层选择时，背景共享左边界、保留 1px 柔边与内部细腻引导线，只有首尾两行保留外侧圆角。
  await rows.nth(5).focus();
  const focusCheck = await page.evaluate(() => {
    const all = [...document.querySelectorAll("article .row")];
    const bodyStyle = getComputedStyle(all[5].querySelector(".body"));
    const dotsStyle = getComputedStyle(all[5].querySelector(".dots"));
    return {
      activeGuideIndices: all
        .filter((r) => r.hasAttribute("data-active-guide"))
        .map((r) => Number(r.dataset.index)),
      guideCol: getComputedStyle(
        document.querySelector("article .virtual"),
      ).getPropertyValue("--active-guide-col"),
      padLeft: parseFloat(bodyStyle.paddingLeft),
      padRight: parseFloat(bodyStyle.paddingRight),
      boxShadow: bodyStyle.boxShadow,
      dotsBg: dotsStyle.backgroundColor,
    };
  });
  assert.deepEqual(focusCheck.activeGuideIndices, [4, 5]);
  assert.equal(focusCheck.guideCol.trim(), "0");
  assert.ok(focusCheck.padLeft >= 6 && focusCheck.padRight >= 8);
  assert.notEqual(focusCheck.boxShadow, "none");
  assert.equal(focusCheck.dotsBg, "rgb(255, 255, 255)");

  await press("Shift+ArrowUp");
  const readSelection = () =>
    page.locator(".row[data-pick]").evaluateAll((nodes) =>
      nodes.map((row) => {
        const bg = getComputedStyle(row, "::after");
        const guide = getComputedStyle(row, "::before");
        return {
          left: row.getBoundingClientRect().left + parseFloat(bg.left),
          corners: [bg.borderTopLeftRadius, bg.borderBottomLeftRadius],
          borderLeftWidth: bg.borderLeftWidth,
          guideWidth: parseFloat(guide.width),
        };
      }),
    );
  const children = await readSelection();
  assert.equal(children.length, 2);
  assert.equal(children[0].left, children[1].left);
  const bullets = page.locator(".row .bullet");
  const indent =
    (await bullets.nth(4).boundingBox()).x -
    (await bullets.nth(3).boundingBox()).x;
  assert.ok(indent > 0);
  await press("Shift+ArrowUp");
  const selection = await readSelection();
  assert.equal(children[0].left - selection[0].left, indent);
  assert.equal(new Set(selection.map((s) => s.left)).size, 1);
  assert.deepEqual(
    selection.map((s) => s.corners),
    [
      ["8px", "0px"],
      ["0px", "0px"],
      ["0px", "8px"],
    ],
  );
  // 选区包含 1px 柔边，且子节点 ::before 宽度不被截断，内部纵向引导线继续保留
  assert.equal(selection[0].borderLeftWidth, "1px");
  assert.equal(selection[1].guideWidth, indent);
  assert.equal(selection[2].guideWidth, indent);
  // 选区内控件对比度与非选区区分开，且单行聚焦引导线在多选期间暂停
  const selectedUi = await page.evaluate(() => {
    const picked = [...document.querySelectorAll(".row[data-pick]")];
    const parentRow = picked[0];
    const childRow = picked[1];
    return {
      activeGuideCount: document.querySelectorAll(".row[data-active-guide]")
        .length,
      bulletColor: getComputedStyle(
        childRow.querySelector(".bullet"),
        "::before",
      ).backgroundColor,
      foldColor: getComputedStyle(parentRow.querySelector(".fold")).color,
      dotsBg: getComputedStyle(childRow.querySelector(".dots")).backgroundColor,
      taskBorder: getComputedStyle(childRow.querySelector(".task"), "::before")
        .borderTopColor,
    };
  });
  assert.equal(selectedUi.activeGuideCount, 0);
  assert.equal(selectedUi.bulletColor, "rgb(36, 87, 133)");
  assert.equal(selectedUi.foldColor, "rgb(76, 92, 108)");
  assert.equal(selectedUi.dotsBg, "rgba(0, 0, 0, 0)");
  assert.equal(selectedUi.taskBorder, "rgb(36, 87, 133)");

  await press("Shift+ArrowDown");
  assert.deepEqual(await readSelection(), children);
  await press("Escape");
  assert.equal(await page.locator(".row[data-pick]").count(), 0);
  // 退出多选后立即恢复直属父级引导线
  assert.equal(
    await page.locator(".row[data-active-guide]").count(),
    2,
    "退出多选后应恢复直属父级子树引导线",
  );

  // 鼠标拖选 6px 纵向防误触阈值：小于 6px 跨越行界不触发选区，达到 6px 触发跨行选区
  const row0Box = await rows.nth(0).boundingBox();
  const row1Box = await rows.nth(1).boundingBox();
  const startY = row0Box.y + row0Box.height - 2;
  await page.mouse.move(row0Box.x + 20, startY);
  await page.mouse.down();
  await page.mouse.move(row0Box.x + 50, startY + 4);
  assert.equal(await page.locator(".row[data-pick]").count(), 0);
  await page.mouse.move(row1Box.x + 20, row1Box.y + row1Box.height / 2);
  assert.equal(await page.locator(".row[data-pick]").count(), 2);
  await page.mouse.up();
  await press("Escape");

  // 拖拽落点指示线使用语义化 --drop-line（--accent-ink），不再使用硬编码 #87b8e1
  const dropStyle = await page.evaluate(() => {
    const target = document.querySelectorAll("article .row")[1];
    const dt = new DataTransfer();
    dt.setData("application/x-outline", "id0");
    target.dispatchEvent(
      new DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      }),
    );
    const indicator = target.querySelector(".drop-indicator");
    const result = {
      attr: target.dataset.dropTarget,
      inlineShadow: target.style.boxShadow,
      display: getComputedStyle(indicator).display,
      bg: getComputedStyle(indicator).backgroundColor,
    };
    target.dispatchEvent(new DragEvent("dragleave", { bubbles: true }));
    return { ...result, clearedAttr: target.dataset.dropTarget };
  });
  assert.equal(dropStyle.attr, "before");
  assert.equal(dropStyle.inlineShadow, "");
  assert.equal(dropStyle.display, "block");
  assert.equal(dropStyle.bg, "rgb(36, 87, 133)");
  assert.equal(dropStyle.clearedAttr, undefined);

  // prefers-reduced-motion: reduce 下行与控件过渡时长归零
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reducedDurations = await page.evaluate(() => {
    const row = document.querySelector("article .row");
    return [
      getComputedStyle(row.querySelector(".body")).transitionDuration,
      getComputedStyle(row.querySelector(".dots")).transitionDuration,
      getComputedStyle(row.querySelector(".bullet"), "::before")
        .transitionDuration,
    ];
  });
  assert.deepEqual(reducedDurations, ["0s", "0s", "0s"]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // 页面首行按 Shift+ArrowUp 再按 Backspace 不得触发整棵子树删除
  await rows.first().focus();
  await press("End");
  await press("Shift+ArrowUp");
  await press("Backspace");
  await saved();
  assert.equal(await rows.count(), 7);
  await press("Meta+z");
  await saved();
  // 向上合并遇到已折叠的兄弟父节点时不得吞并子节点
  await page.locator(".row").nth(3).locator(".fold").click();
  assert.equal(await rows.count(), 5);
  await rows.last().focus();
  await press("Home");
  await press("Backspace");
  assert.equal(await rows.count(), 5);
  await page.locator(".row").nth(3).locator(".fold").click();
  assert.equal(await rows.count(), 7);
  assert.equal(await page.locator(".task").count(), 1);
  await rows.last().focus();
  await press("End");
  await press("Enter");
  await page.keyboard.insertText("```js");
  await press("Enter");
  await page.keyboard.insertText("abc");
  await press("Enter");
  await press("Tab");
  await page.keyboard.insertText("中文");
  assert.equal(await active(), "abc\n  中文");
  await press("ControlOrMeta+Enter");
  const client = await ctx.newCDPSession(page);
  await client.send("Input.imeSetComposition", {
    text: "pinyin",
    selectionStart: 6,
    selectionEnd: 6,
  });
  await page.evaluate(() =>
    document.activeElement.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        isComposing: true,
        bubbles: true,
      }),
    ),
  );
  await client.send("Input.insertText", { text: "拼音" });
  assert.equal(await active(), "拼音");
  await saved();
  await page.reload();
  await saved();
  assert.equal(await rows.last().inputValue(), "拼音");
  assert.equal(
    await page.locator(".code textarea").inputValue(),
    "abc\n  中文",
  );
  await page.click("#status");
  await page.locator("dialog .option").nth(1).click();
  await page.waitForSelector("dialog", { state: "detached" });
  await saved();
  assert.equal(await rows.last().inputValue(), "");
  await press("ControlOrMeta+z");
  await saved();
  assert.equal(await rows.last().inputValue(), "拼音");
  const stale = await ctx.newPage();
  await stale.addInitScript(() => {
    // 模拟漏通知的旧标签页，验证并发改同一句话时不覆盖新内容且草稿可恢复
    window.BroadcastChannel = undefined;
    const origAdd = window.addEventListener.bind(window);
    window.addEventListener = function (type, ...rest) {
      if (type === "storage") return;
      return origAdd(type, ...rest);
    };
  });
  await stale.goto(url);
  await stale.waitForSelector("#status");
  await rows.last().fill("新内容");
  await saved();
  await stale.evaluate(() => {
    const e = [...document.querySelectorAll(".row textarea")].at(-1);
    for (const text of ["过期", "过期内容"]) {
      e.value = text;
      e.dispatchEvent(new Event("input"));
    }
  });
  await stale.waitForSelector("#local-conflict-alert");
  await stale.waitForSelector("#status.error");
  await page.reload();
  await saved();
  assert.equal(await rows.last().inputValue(), "新内容");
  assert.equal(
    await stale.locator(".row textarea[data-field=t]").last().inputValue(),
    "过期内容",
  );
  await stale.close();
  assert.deepEqual(errors, []);
  console.log("浏览器编辑、迁移、IME、恢复及多标签页保护通过");
  const isolation = await browser.newContext();
  const p = await isolation.newPage();
  p.setDefaultTimeout(6000);
  p.on("dialog", (d) => d.accept());
  await p.goto(url);
  await p.waitForSelector(".row");
  await p.evaluate(async () => {
    const { openStore } = await import("/src/infrastructure/indexedDb.js");
    const db = await openStore();
    await db.load();
    await db.backup();
  });
  const original = await p.locator(".row textarea").first().inputValue();
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "history") {
        this.transaction.abort();
        return;
      }
      return put.apply(this, args);
    };
  });
  await p.locator(".row textarea").first().fill("不会保存的值");
  await p.waitForSelector("#status.error");
  const [download] = await Promise.all([
    p.waitForEvent("download"),
    p.click("#status"),
  ]);
  assert.ok(download.suggestedFilename().endsWith(".json"));
  await p.reload();
  await p.waitForSelector(".row");
  assert.equal(await p.locator(".row textarea").first().inputValue(), original);
  await p.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("wf-outline-1212");
        req.onsuccess = () => {
          const tx = req.result.transaction("nodes", "readwrite");
          tx.objectStore("nodes").delete("home");
          tx.oncomplete = () => resolve();
          tx.onabort = reject;
        };
      }),
  );
  await p.reload();
  await p.getByText("从备份恢复 v1").click();
  await p.waitForSelector(".row");
  assert.equal(await p.locator(".row textarea").first().inputValue(), original);
  await p.click("[title=工作区菜单]");
  const [badFile] = await Promise.all([
    p.waitForEvent("filechooser"),
    p.getByText("导入 Markdown / JSON").click(),
  ]);
  await badFile.setFiles({
    name: "invalid.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"version":2,"rows":[]}'),
  });
  await p.getByText(/导入失败/).waitFor();
  assert.equal(await p.locator(".row textarea").first().inputValue(), original);
  await isolation.close();
  console.log("中止事务、紧急导出、启动恢复、损坏备份拦截通过");
  if (process.env.BENCH) {
    const start = Date.now();
    await page.click("[title=工作区菜单]");
    const text = Array.from(
      { length: 100000 },
      (_, i) => "- 测试笔记 " + i,
    ).join("\n");
    const [file] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByText("导入 Markdown / JSON").click(),
    ]);
    page.setDefaultTimeout(90000);
    await file.setFiles({
      name: "bench.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(text),
    });
    await page.waitForFunction(
      () => document.querySelector("article .virtual").offsetHeight > 2800000,
    );
    await saved();
    console.log("100k import ms", Date.now() - start);
    await page.evaluate(() => {
      const s = document.querySelector(".editor-scroll");
      s.scrollTo(0, s.scrollHeight);
    });
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".row textarea")].some((e) =>
        e.value.endsWith("99999"),
      ),
    );
    console.log("rows mounted", await rows.count());
    const stat = await page.evaluate(() => {
      const e = [...document.querySelectorAll(".row textarea")].find((e) =>
        e.value.endsWith("99999"),
      );
      e.focus();
      const t = performance.now();
      document.execCommand("insertText", false, "Hello");
      return performance.now() - t;
    });
    console.log("edit handler ms", stat);
    await saved();
    const enter = Date.now();
    await press("End");
    await press("Enter");
    await saved();
    console.log("100k split + save ms", Date.now() - enter);
    await page.keyboard.insertText("连续输入");
    await saved();
    assert.equal(await active(), "连续输入");
    await press("ControlOrMeta+f");
    console.log(
      "search ms",
      await page.evaluate(() => {
        const t = performance.now();
        const input = document.querySelector("#search");
        input.value = "99999";
        input.dispatchEvent(new Event("input"));
        return performance.now() - t;
      }),
    );
    assert.equal(await rows.count(), 1);
    assert.deepEqual(errors, []);
    await page.reload();
    await saved();
    assert.ok((await rows.count()) < 100);
    console.log("100k reload passed");
  }
  await page.evaluate(() => {
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    );
  });
  assert.ok((await rows.count()) > 0);
  await page.evaluate(() => {
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: false }),
    );
    window.dispatchEvent(new Event("resize"));
  });
  assert.equal(
    await page.locator(".virtual .row,aside .nav,header button").count(),
    0,
  );
  assert.deepEqual(errors, []);
  console.log("恢复缓存页面时保留编辑器，退出时清理虚拟行与界面组件");
} finally {
  await browser.close();
}
