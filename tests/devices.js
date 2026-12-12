import { chromium } from "playwright-core";
import { globSync } from "node:fs";
import { serve, sqlite } from "../server/local.js";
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
const server = serve(db, secret, new URL(url).origin);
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
  const a = await client(),
    b = await client();
  await a.click("[title=首页]");
  await b.click("[title=首页]");
  await row(a).fill("学习 Go");
  await value(b, 0, "学习 Go");
  console.log("首次加入和前台通知通过");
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
