import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { serve } from "../../backend/src/node/server.ts";
import { sqlite } from "../../backend/src/node/sqlite.ts";

const executablePath =
  process.env.CHROME ||
  globSync(
    process.env.HOME +
      "/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell",
  ).at(-1);

const url = process.env.URL || "http://127.0.0.1:58241/";
const browser = await chromium.launch({ executablePath });

const waitSaved = (page) =>
  page.waitForFunction(
    () => document.querySelector("#status")?.textContent === "已保存",
  );

const waitSync = (page, label) =>
  page.waitForFunction(
    (expected) => document.querySelector("#sync")?.textContent === expected,
    label,
  );

async function seedTwoNodes(page) {
  await page.addInitScript(() => {
    if (!localStorage.getItem("wf-demo-1212-v1")) {
      localStorage.setItem(
        "wf-demo-1212-v1",
        JSON.stringify({
          locale: "zh-CN",
          current: "home",
          root: {
            id: "home",
            t: "学习计划",
            c: [
              { id: "math", t: "数学", c: [] },
              { id: "english", t: "英语", c: [] },
            ],
          },
        }),
      );
    }
  });
}

try {
  // 1. 双标签页连续交替修改不同节点 100 次，无须手动刷新，无永久保存失败
  {
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    const b = await ctx.newPage();
    const errors = [];
    for (const p of [a, b]) {
      p.on("pageerror", (e) => errors.push(e));
      p.setDefaultTimeout(10000);
      await seedTwoNodes(p);
    }
    await a.goto(url);
    await waitSaved(a);
    await b.goto(url);
    await waitSaved(b);

    const mathA = a.locator('textarea[data-node="math"][data-field="t"]');
    const engB = b.locator('textarea[data-node="english"][data-field="t"]');
    const engA = a.locator('textarea[data-node="english"][data-field="t"]');
    const mathB = b.locator('textarea[data-node="math"][data-field="t"]');

    for (let i = 1; i <= 50; i++) {
      // 奇数轮由 A 改数学，偶数轮由 B 改英语，共 100 次交替提交
      await mathA.fill("高数-" + i);
      await mathA.evaluate((el) => el.blur());
      await waitSaved(a);

      await engB.fill("英语听力-" + i);
      await engB.evaluate((el) => el.blur());
      await waitSaved(b);
    }

    await a.waitForFunction(
      () =>
        document.querySelector('textarea[data-node="english"][data-field="t"]')
          ?.value === "英语听力-50",
    );
    await b.waitForFunction(
      () =>
        document.querySelector('textarea[data-node="math"][data-field="t"]')
          ?.value === "高数-50",
    );
    assert.equal(await mathA.inputValue(), "高数-50");
    assert.equal(await engA.inputValue(), "英语听力-50");
    assert.equal(await mathB.inputValue(), "高数-50");
    assert.equal(await engB.inputValue(), "英语听力-50");
    assert.equal(await a.locator("#status.error").count(), 0);
    assert.equal(await b.locator("#status.error").count(), 0);

    // 重开后两边与持久化内容一致
    await a.reload();
    await b.reload();
    await waitSaved(a);
    await waitSaved(b);
    assert.equal(await mathA.inputValue(), "高数-50");
    assert.equal(await engA.inputValue(), "英语听力-50");
    assert.equal(await mathB.inputValue(), "高数-50");
    assert.equal(await engB.inputValue(), "英语听力-50");
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 2. 输入不中断（IME 中文组字）+ 按窗口作用域撤销隔离
  {
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    const b = await ctx.newPage();
    const errors = [];
    for (const p of [a, b]) {
      p.on("pageerror", (e) => errors.push(e));
      p.setDefaultTimeout(10000);
      await seedTwoNodes(p);
    }
    await a.goto(url);
    await waitSaved(a);
    await b.goto(url);
    await waitSaved(b);

    // B 聚焦到英语并开始中文组字
    const engB = b.locator('textarea[data-node="english"][data-field="t"]');
    await engB.click();
    const cdpB = await ctx.newCDPSession(b);
    await cdpB.send("Input.imeSetComposition", {
      text: "tingli",
      selectionStart: 6,
      selectionEnd: 6,
    });

    // B 组字期间，A 将“数学”改为“高数”并落盘
    const mathA = a.locator('textarea[data-node="math"][data-field="t"]');
    await mathA.fill("高数");
    await mathA.evaluate((el) => el.blur());
    await waitSaved(a);
    await b.waitForTimeout(250);

    // B 仍聚焦在英语节点上，组字未被中断
    const focusedNode = await b.evaluate(
      () => document.activeElement?.dataset?.node,
    );
    assert.equal(focusedNode, "english", "外部更新不得抢走中文组字焦点");

    // B 完成中文上屏
    await cdpB.send("Input.insertText", { text: "听力" });
    await engB.evaluate((el) => el.blur());
    await waitSaved(b);

    // B 立刻自动追赶并保留两端修改
    await b.waitForFunction(
      () =>
        document.querySelector('textarea[data-node="math"][data-field="t"]')
          ?.value === "高数",
    );
    await a.waitForFunction(
      () =>
        document.querySelector('textarea[data-node="english"][data-field="t"]')
          ?.value === "英语听力",
    );

    // 本窗口撤销隔离：B 撤销“听力”修改，不得顺带撤销 A 的“高数”
    await b.keyboard.press("ControlOrMeta+z");
    await waitSaved(b);
    assert.equal(
      await b
        .locator('textarea[data-node="english"][data-field="t"]')
        .inputValue(),
      "英语",
    );
    assert.equal(
      await b
        .locator('textarea[data-node="math"][data-field="t"]')
        .inputValue(),
      "高数",
    );
    await a.waitForFunction(
      () =>
        document.querySelector('textarea[data-node="english"][data-field="t"]')
          ?.value === "英语",
    );
    assert.equal(await mathA.inputValue(), "高数");
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 3. 漏通知补齐 + 同句重叠冲突（取消保留双方，确认“两个版本都保留”后持久化）
  {
    const ctx = await browser.newContext();
    const a = await ctx.newPage();
    const b = await ctx.newPage();
    const errors = [];
    for (const p of [a, b]) {
      p.on("pageerror", (e) => errors.push(e));
      p.setDefaultTimeout(10000);
      await seedTwoNodes(p);
    }
    await b.addInitScript(() => {
      // 模拟 B 休眠/完全漏收同机广播与 storage 通知
      window.BroadcastChannel = undefined;
      const origAdd = window.addEventListener.bind(window);
      window.addEventListener = function (type, ...rest) {
        if (type === "storage") return;
        return origAdd(type, ...rest);
      };
    });

    await a.goto(url);
    await waitSaved(a);
    await b.goto(url);
    await waitSaved(b);

    // A 在 B 漏通知期间连续修改“数学”，B 编辑不同节点“英语”时自动补齐不覆盖 A
    await a.locator('textarea[data-node="math"][data-field="t"]').fill("数学1");
    await a
      .locator('textarea[data-node="math"][data-field="t"]')
      .evaluate((e) => e.blur());
    await waitSaved(a);
    await a
      .locator('textarea[data-node="math"][data-field="t"]')
      .fill("高等数学");
    await a
      .locator('textarea[data-node="math"][data-field="t"]')
      .evaluate((e) => e.blur());
    await waitSaved(a);

    await b.evaluate(() => {
      const e = document.querySelector(
        'textarea[data-node="english"][data-field="t"]',
      );
      e.value = "英语精读";
      e.dispatchEvent(new Event("input"));
      e.dispatchEvent(new Event("blur"));
    });
    await waitSaved(b);

    assert.equal(
      await b
        .locator('textarea[data-node="math"][data-field="t"]')
        .inputValue(),
      "高等数学",
    );
    assert.equal(
      await b
        .locator('textarea[data-node="english"][data-field="t"]')
        .inputValue(),
      "英语精读",
    );

    // 先让 A 切回前台追赶到“英语精读”，再制造一次同句重叠冲突（B 漏通知）：A 改为“英语A”，B 改为“英语B”
    await a.evaluate(() => window.dispatchEvent(new Event("focus")));
    await a.waitForFunction(
      () =>
        document.querySelector('textarea[data-node="english"][data-field="t"]')
          ?.value === "英语精读",
    );
    await a
      .locator('textarea[data-node="english"][data-field="t"]')
      .fill("英语A");
    await a
      .locator('textarea[data-node="english"][data-field="t"]')
      .evaluate((e) => e.blur());
    await waitSaved(a);

    await b.evaluate(() => {
      const e = document.querySelector(
        'textarea[data-node="english"][data-field="t"]',
      );
      e.value = "英语B";
      e.dispatchEvent(new Event("input"));
      e.dispatchEvent(new Event("blur"));
    });
    await b.waitForSelector("#local-conflict-alert");

    // 打开冲突弹窗后取消：双方内容均保留
    await b.click("#local-conflict-alert .storage-alert-export");
    await b.waitForSelector("dialog.conflict-dialog");
    await b.keyboard.press("Escape");
    await b.waitForSelector("dialog.conflict-dialog", { state: "detached" });
    assert.equal(await b.locator("#local-conflict-alert").count(), 1);

    // 再次打开并选择“两个版本都保留”
    await b.click("#local-conflict-alert .storage-alert-export");
    await b
      .locator('dialog.conflict-dialog button:has-text("两个版本都保留")')
      .click();
    await b.waitForSelector("dialog.conflict-dialog", { state: "detached" });
    await waitSaved(b);

    await b.reload();
    await waitSaved(b);
    const values = await b
      .locator(".row textarea[data-field=t]")
      .evaluateAll((els) => els.map((e) => e.value));
    assert.ok(values.includes("英语B"), "保留双方后应保留本窗版本");
    assert.ok(values.includes("英语A"), "保留双方后应保留另一窗口副本");
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 4. 双窗口 + 云端同步主窗关闭后由第二窗口自动接管同步并与独立设备 C 收敛
  {
    const token = randomBytes(24).toString("hex");
    const syncDb = sqlite();
    const origin = new URL(url).origin;
    const server = serve(syncDb, { token, origin });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const syncUrl = `http://127.0.0.1:${server.address().port}/api/sync`;

    const ctxMachine1 = await browser.newContext();
    const ctxMachine2 = await browser.newContext();
    try {
      const winA = await ctxMachine1.newPage();
      const winB = await ctxMachine1.newPage();
      const devC = await ctxMachine2.newPage();
      for (const p of [winA, winB, devC]) {
        p.setDefaultTimeout(10000);
        p.on("dialog", (d) => d.accept());
      }
      await seedTwoNodes(winA);
      await winA.goto(url);
      await waitSaved(winA);

      // 窗口 A 连接并首次上传到云端
      await winA.click("#sync");
      await winA.locator('dialog input[aria-label="同步地址"]').fill(syncUrl);
      await winA.locator('dialog input[type="password"]').fill(token);
      await winA.locator('dialog button:has-text("验证并连接")').click();
      await waitSync(winA, "已同步");

      // 同机第二窗口 B 打开同一库并解锁同步密钥
      await winB.goto(url);
      await waitSaved(winB);
      await winB.click("#sync");
      await winB.locator('dialog input[type="password"]').fill(token);
      await winB.locator('dialog button:has-text("验证并连接")').click();
      await winB.waitForSelector("dialog", { state: "detached" });

      // 独立设备 C 加入同一云端库
      await devC.goto(url);
      await waitSaved(devC);
      await devC.click("#sync");
      await devC.locator('dialog input[aria-label="同步地址"]').fill(syncUrl);
      await devC.locator('dialog input[type="password"]').fill(token);
      await devC.locator('dialog button:has-text("验证并连接")').click();
      await waitSync(devC, "已同步");

      // 关闭原本负责同步的主窗口 A，验证窗口 B 自动接管同步
      await winA.close();

      // 设备 C 修改“数学”并上云
      const mathC = devC.locator('textarea[data-node="math"][data-field="t"]');
      await mathC.fill("来自设备C的数学");
      await mathC.evaluate((e) => e.blur());
      await waitSaved(devC);
      await waitSync(devC, "已同步");

      // 窗口 B 自动接管锁、收到变更，并把 B 对“英语”的修改推回设备 C
      await winB.waitForFunction(
        () =>
          document.querySelector('textarea[data-node="math"][data-field="t"]')
            ?.value === "来自设备C的数学",
      );
      const engB = winB.locator(
        'textarea[data-node="english"][data-field="t"]',
      );
      await engB.fill("窗口B接管后修改英语");
      await engB.evaluate((e) => e.blur());
      await waitSaved(winB);
      await waitSync(winB, "已同步");

      await devC.waitForFunction(
        () =>
          document.querySelector(
            'textarea[data-node="english"][data-field="t"]',
          )?.value === "窗口B接管后修改英语",
      );
    } finally {
      await ctxMachine1.close();
      await ctxMachine2.close();
      server.close();
      syncDb.close();
    }
  }

  console.log(
    "多窗口100次交替编辑、IME组字保护、本窗撤销隔离、冲突保留双方与同步主窗接管全部通过",
  );
} finally {
  await browser.close();
}
