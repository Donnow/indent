import { chromium } from "playwright-core";
import { globSync } from "node:fs";
import { serve } from "../../backend/src/node/server.ts";
import { sqlite } from "../../backend/src/node/sqlite.ts";
import assert from "node:assert/strict";
const executablePath =
  process.env.CHROME ||
  globSync(
    process.env.HOME +
      "/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell",
  ).at(-1);
const browser = await chromium.launch({ executablePath });
const db = sqlite(),
  secret = crypto.randomUUID(),
  url = process.env.URL || "http://127.0.0.1:58241/";
const server = serve(db, { token: secret, origin: new URL(url).origin });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const endpoint = "http://127.0.0.1:" + server.address().port + "/api/sync";
const errors = [],
  clients = [];
const state = (p, value) =>
  p.waitForFunction(
    (text) => document.querySelector("#sync")?.textContent === text,
    value,
  );
const saved = (p) =>
  p.waitForFunction(
    () => document.querySelector("#status")?.textContent === "已保存",
  );
const row = (p, i = 0) => p.locator(".row textarea[data-field=t]").nth(i);
const value = (p, i, v) =>
  p.waitForFunction(
    ([i, v]) =>
      document.querySelectorAll(".row textarea[data-field=t]")[i]?.value === v,
    [i, v],
  );
async function client() {
  const p = await browser.newPage();
  clients.push(p);
  p.on("pageerror", (e) => {
    console.log(e);
    errors.push(e);
  });
  p.on("dialog", (d) => d.accept());
  p.setDefaultTimeout(8000);
  await p.goto(url);
  await saved(p);
  await p.click("#sync");
  await p.getByLabel("同步地址").fill(endpoint);
  await p.getByPlaceholder("服务密钥").fill(secret);
  await p.getByText("验证并连接").click();
  await state(p, "已同步");
  return p;
}
try {
  const legacy = await browser.newPage();
  await legacy.goto(new URL("/LICENSE.katex.txt", url).href);
  await legacy.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("wf-outline-1212", 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          const nodes = db.createObjectStore("nodes");
          const rows = [
            { id: "home", p: null, c: ["old"], t: "首页" },
            { id: "old", p: "home", c: [], t: "升级前笔记" },
          ];
          for (const x of rows) nodes.put(x, x.id);
          db.createObjectStore("meta").put(7, "rev");
          db.createObjectStore("history").put(
            { label: "旧提交", before: [] },
            7,
          );
          db.createObjectStore("backup").put({ rows }, 7);
        };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          req.result.close();
          resolve();
        };
      }),
  );
  const requests = [];
  legacy.on("request", (req) => {
    if (req.url().endsWith("/api/sync")) requests.push(req.url());
  });
  await legacy.goto(url);
  await state(legacy, "仅本地");
  await value(legacy, 0, "升级前笔记");
  await row(legacy).fill("升级后笔记");
  await saved(legacy);
  assert.deepEqual(
    await legacy.evaluate(async () => {
      const { openStore } = await import("/src/infrastructure/indexedDb.js");
      const store = await openStore();
      await store.load();
      return [
        store.revision(),
        (await store.read("history", 7)).label,
        (await store.read("backup", 7)).rows[1].t,
        (await store.queue()).base.size,
      ];
    }),
    [8, "旧提交", "升级前笔记", 0],
  );
  assert.deepEqual(requests, []);
  await legacy.close();
  console.log("旧版 IndexedDB 升级保留节点、历史和备份，默认不发送同步请求");
  const a = await client(),
    b = await client();
  await a.click("[title=首页]");
  await b.click("[title=首页]");
  await row(a).fill("学习 Go");
  await value(b, 0, "学习 Go");
  console.log("首次加入和前台通知通过");
  // Inject an input after the remote write is durable but before the
  // editor has observed transaction completion.
  await b.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "history" && args[0]?.label === "设备同步") {
        IDBObjectStore.prototype.put = original;
        this.transaction.addEventListener(
          "complete",
          () => {
            const field = document.querySelector(".row textarea[data-field=t]");
            field.value += " 语言";
            field.dispatchEvent(new Event("input", { bubbles: true }));
          },
          { capture: true, once: true },
        );
      }
      return original.apply(this, args);
    };
  });
  await row(a).fill("一起学习 Go");
  await value(b, 0, "一起学习 Go 语言");
  await value(a, 0, "一起学习 Go 语言");
  await state(b, "已同步");
  await b.reload();
  await value(b, 0, "一起学习 Go 语言");
  await row(a).fill("学习 Go");
  await value(b, 0, "学习 Go");
  console.log("同步落盘期间本地输入与远端修改重新合并，刷新一致");
  await b.context().setOffline(true);
  await row(b).fill("学习 Go 语言");
  await saved(b);
  await row(a).fill("今天学习 Go");
  await saved(a);
  await state(a, "已同步");
  await b.context().setOffline(false);
  await value(a, 0, "今天学习 Go 语言");
  await value(b, 0, "今天学习 Go 语言");
  console.log("离线非重叠变更收敛通过");
  await b.context().setOffline(true);
  await row(b).fill("版本乙");
  await saved(b);
  await row(a).fill("版本甲");
  await saved(a);
  await state(a, "已同步");
  await b.context().setOffline(false);
  await state(b, "有冲突");
  assert.equal(await row(b).inputValue(), "版本乙");
  await b.click("#sync");
  assert.match(await b.locator(".conflict").innerText(), /版本甲/);
  await b.getByText("采用远端版本").click();
  await value(b, 0, "版本甲");
  await state(b, "已同步");
  console.log("冲突暂停及人工恢复通过");
  let dropped = false;
  await b.route(endpoint, async (route) => {
    const req = route.request();
    if (!dropped && req.postDataJSON()?.action === "push") {
      await route.fetch();
      dropped = true;
      await route.abort();
      return;
    }
    await route.continue();
  });
  await row(b).fill("回执丢失");
  await saved(b);
  await value(a, 0, "回执丢失");
  await b.reload();
  await state(b, "已同步");
  assert.ok(dropped);
  assert.equal(await row(b).inputValue(), "回执丢失");
  console.log("重启后按操作编号恢复确认通过");
  await b.unroute(endpoint);
  await b.context().setOffline(true);
  await row(b).fill("断网保存");
  await saved(b);
  await b.context().setOffline(false);
  await b.reload();
  await value(a, 0, "断网保存");
  await state(b, "已同步");
  await b.context().setOffline(true);
  await row(b).fill("乙保留");
  await saved(b);
  await row(a).fill("甲保留");
  await saved(a);
  await state(a, "已同步");
  await b.context().setOffline(false);
  await state(b, "有冲突");
  await b.click("#sync");
  await b.getByText("两个版本都保留").click();
  await value(a, 0, "乙保留");
  await a.waitForFunction(() =>
    [...document.querySelectorAll(".row textarea")].some(
      (e) => e.value === "甲保留",
    ),
  );
  console.log("内容冲突两份保留通过");
  await b.context().setOffline(true);
  await b.evaluate(() => {
    const e = document.querySelector(".row textarea");
    for (let i = 0; i < 1000; i++) {
      e.value = "离线编辑" + i;
      e.dispatchEvent(new Event("input"));
    }
  });
  await saved(b);
  await b.context().setOffline(false);
  await value(a, 0, "离线编辑999");
  await state(b, "已同步");
  console.log("1000 次离线编辑批量上传通过");
  let network = 0;
  b.on("request", (req) => {
    if (req.url() === endpoint) network++;
  });
  await b.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      value: true,
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await row(b).fill("后台已保存");
  await saved(b);
  await b.waitForTimeout(1400);
  assert.equal(network, 0);
  await b.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await value(a, 0, "后台已保存");
  console.log("模拟隐藏页不发请求，恢复可见后同步通过");
  await state(b, "已同步");
  const reconnect = b.waitForResponse(
    (res) =>
      res.url() === endpoint &&
      res.request().postDataJSON()?.action === "watch" &&
      res.ok(),
  );
  server.closeAllConnections();
  await reconnect;
  await row(a).fill("通知恢复");
  await value(b, 0, "通知恢复");
  console.log("通知流中断后自动重连并接收更新通过");
  await a.locator(".title textarea").click();
  await a.keyboard.press("End");
  await a.keyboard.press("Enter");
  await a.keyboard.insertText("/表格");
  await a.keyboard.press("Enter");
  await a.getByRole("button", { name: "2 行 3 列" }).click();
  await b.locator(".sheet-more").first().click();
  await b.getByText("编辑 Markdown", { exact: true }).first().click();
  const draft = b.locator(".table-source");
  const content = (await draft.inputValue()).replace("|", "|草稿");
  await draft.fill(content);
  await a.locator(".cell").first().fill("远端新数据");
  await b.waitForFunction(
    () => document.querySelector(".cell")?.value === "远端新数据",
  );
  await b.getByText("应用", { exact: true }).click();
  await b.getByText(/请复制草稿/).waitFor();
  assert.equal(await draft.inputValue(), content);
  await b.keyboard.press("Escape");
  await saved(b);
  await b.reload();
  await state(b, "已同步");
  for (const p of [a, b])
    assert.equal(await p.locator(".cell").first().inputValue(), "远端新数据");
  console.log("过期表格弹窗保留草稿，刷新后远端内容完整");
  assert.deepEqual(errors, []);
  console.log("断网本地提交、页面重开和自动补发通过");
} catch (e) {
  for (const p of clients)
    console.log(
      await p.evaluate(() => [
        document.querySelector("#sync")?.textContent,
        document.querySelector("dialog")?.innerText,
        document.querySelector("#toast")?.innerText,
        document.querySelector(".row textarea")?.value,
      ]),
    );
  throw e;
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
