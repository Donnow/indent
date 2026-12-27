import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFileSync, globSync } from "node:fs";
import { resolve, extname } from "node:path";
import assert from "node:assert/strict";
import { hashPasscode } from "../../scripts/hash-passcode.mjs";

const origin = "https://private.test";
const firstPass = "first-user-passcode-1234";
const secondPass = "second-user-passcode-5678";
const authUsers = [
  `first@test.org:${hashPasscode(firstPass, 10000)}`,
  `second@test.org:${hashPasscode(secondPass, 10000)}`,
].join(",");

const mf = new Miniflare(
  convertV4MiniflareOptions({
    cf: false,
    modules: true,
    scriptPath: resolve("backend/dist-edge/cloud.js"),
    compatibilityDate: "2026-01-01",
    bindings: {
      APP_ORIGIN: origin,
      AUTH_USERS: authUsers,
    },
    d1Databases: ["DB"],
    d1Persist: false,
    serviceBindings: {
      ASSETS: async (req) => {
        const path = new URL(req.url).pathname;
        const file = path === "/" ? "/index.html" : path;
        if (!/^\/[\w./-]+$/.test(file) || file.includes(".."))
          return new Response(null, { status: 404 });
        const type =
          {
            ".html": "text/html",
            ".css": "text/css",
            ".js": "text/javascript",
            ".webmanifest": "application/manifest+json",
            ".svg": "image/svg+xml",
            ".png": "image/png",
          }[extname(file)] || "application/octet-stream";
        try {
          return new Response(readFileSync("frontend/dist-edge" + file), {
            headers: { "Content-Type": type },
          });
        } catch {
          return new Response(null, { status: 404 });
        }
      },
    },
  }),
);
const server = createServer(async (req, res) => {
  const headers = new Headers(req.headers);
  if (headers.get("Origin") === "http://" + req.headers.host)
    headers.set("Origin", origin);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const response = await mf.dispatchFetch(origin + req.url, {
    headers,
    method: req.method,
    body: chunks.length ? Buffer.concat(chunks) : undefined,
  });
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
});
let browser;
try {
  const db = await mf.getD1Database("DB");
  await db.exec(
    readFileSync("backend/cloud.sql", "utf8")
      .split("\n")
      .filter((line) => line.startsWith("CREATE"))
      .join("\n"),
  );
  assert.equal((await mf.dispatchFetch(origin + "/")).status, 200);
  assert.equal(
    (
      await mf.dispatchFetch(origin + "/api/sync", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "head" }),
      })
    ).status,
    401,
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/";
  const executablePath =
    process.env.CHROME ||
    globSync(
      process.env.HOME +
        "/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell",
    ).at(-1);
  browser = await chromium.launch({ executablePath });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", (err) => console.error(err));
  page.on("dialog", (d) => d.accept());
  const click = (text) => page.getByText(text, { exact: true }).click();
  const menu = () => page.locator("aside [title=工作区菜单]").click();
  const row = page.locator("article .row textarea").first();
  const passwordInput = page.locator("input[name=password]");
  const login = async (passcode) => {
    await page.goto(url);
    await passwordInput.waitFor();
    await passwordInput.fill(passcode);
    await click("登录并打开笔记");
    await row.waitFor();
  };
  await page.goto(url);
  await passwordInput.waitFor();
  await passwordInput.fill("wrong-passcode");
  await click("登录并打开笔记");
  await page.getByText("口令不正确").waitFor();

  await passwordInput.fill(firstPass);
  await click("登录并打开笔记");
  await row.waitFor();

  await row.fill("only on first device");
  await page.waitForFunction(
    () => document.querySelector("#status")?.textContent === "已保存",
  );
  await menu();
  await click("账号与设备");
  await click("移除此设备上的数据");
  await page.getByText(/请先连接云端并完成同步/).waitFor();
  await page.keyboard.press("Escape");
  await menu();
  await click("设备同步");
  await click("连接我的云端笔记");
  await page.getByText("已同步", { exact: true }).first().waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await menu();
  await click("账号与设备");
  await click("允许这台设备离线启动");
  await page.getByText("关闭离线启动").waitFor();
  await context.setOffline(true);
  await page.reload();
  await row.waitFor();
  assert.equal(await row.inputValue(), "only on first device");
  await row.fill("pending offline");
  await page.waitForFunction(
    () => document.querySelector("#status")?.textContent === "已保存",
  );
  await context.setOffline(false);
  await page.getByText("已同步", { exact: true }).first().waitFor();
  const cached = await page.evaluate(async () =>
    Promise.all(
      (await caches.keys()).map(async (k) =>
        (await (await caches.open(k)).keys()).map((x) => x.url),
      ),
    ),
  );
  assert.ok(
    cached.flat().length > 0 && !cached.flat().some((x) => x.includes("/api/")),
  );

  // Switch to second account and verify isolation.
  await menu();
  await click("账号与设备");
  await click("退出登录，保留本机笔记");
  await passwordInput.waitFor();
  await login(secondPass);
  assert.equal(await row.inputValue(), "");

  // Switch back to first account.
  await menu();
  await click("账号与设备");
  await click("退出登录，保留本机笔记");
  await passwordInput.waitFor();
  await login(firstPass);
  assert.equal(await row.inputValue(), "pending offline");
  await page.getByText("已同步", { exact: true }).first().waitFor();

  const secondTab = await context.newPage();
  await secondTab.goto(url);
  await secondTab.locator("article .row").first().waitFor();
  await menu();
  await click("账号与设备");
  await click("移除此设备上的数据");
  await page.getByText("请先关闭同一账号的其他标签页").waitFor();
  await secondTab.close();
  await page.waitForFunction(
    async () =>
      (await navigator.locks.query()).held.filter((x) =>
        x.name.startsWith("indent-private-"),
      ).length === 1,
  );
  await page.getByText("已同步", { exact: true }).first().waitFor();
  await click("移除此设备上的数据");
  await passwordInput.waitFor();
  assert.equal(
    await page.evaluate(async () => (await indexedDB.databases()).length),
    1,
  );
  console.log(
    "Private Worker, Passcode Auth, D1 sync, offline restart, account switch and local removal passed",
  );
} finally {
  await browser?.close();
  server.close();
  await mf.dispose();
}
