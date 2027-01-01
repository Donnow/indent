import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFileSync, globSync } from "node:fs";
import { resolve, extname } from "node:path";
import assert from "node:assert/strict";
import { accountSQL } from "../../scripts/admin.mjs";

const origin = "https://private.test";
const firstPass = "first-user-passcode-1234";
const secondPass = "second-user-passcode-5678";
const mf = new Miniflare(
  convertV4MiniflareOptions({
    cf: false,
    modules: true,
    scriptPath: resolve("backend/dist-edge/cloud.js"),
    compatibilityDate: "2026-01-01",
    bindings: {
      APP_ORIGIN: origin,
      AI_ENABLED: "true",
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
  await db.exec(
    (
      await accountSQL(
        "create",
        "first",
        "first@test.org",
        undefined,
        firstPass,
      )
    ).sql,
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
  let nextPromptText = null;
  page.on("dialog", (d) => {
    if (d.type() === "prompt") {
      d.accept(nextPromptText ?? d.defaultValue());
      nextPromptText = null;
    } else {
      d.accept();
    }
  });
  const click = (text) => page.getByText(text, { exact: true }).click();
  const menu = () => page.locator("aside [title=工作区菜单]").click();
  const row = page.locator("article .row textarea").first();
  const passwordInput = page.locator("input[name=password]");
  const usernameInput = page.locator("input[name=username]");
  const login = async (passcode, name = "first") => {
    // 退出或改密会触发应用刷新，等待登录表单，避免再次导航中断刷新。
    await usernameInput.waitFor();
    await usernameInput.fill(name);
    await passwordInput.fill(passcode);
    await click("登录并打开笔记");
    await row.waitFor();
  };
  await page.goto(url);
  await passwordInput.waitFor();
  for (const [width, height] of [
    [1280, 800],
    [930, 720],
    [390, 844],
    [320, 750],
  ]) {
    await page.setViewportSize({ width, height });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await usernameInput.fill("first");
  await passwordInput.fill("wrong-passcode");
  await click("登录并打开笔记");
  await page.getByText("用户名或密码不正确").waitFor();

  await page.setViewportSize({ width: 1280, height: 800 });
  await passwordInput.fill(firstPass);
  await click("登录并打开笔记");
  await row.waitFor();

  const topDialog = page.locator("dialog[open]").last();
  const fillNew = async (password) => {
    await topDialog.getByLabel("新密码", { exact: true }).fill(password);
    await topDialog.getByLabel("确认新密码").fill(password);
  };
  await menu();
  await click("账号与设备");
  await click("用户管理");
  await click("创建用户");
  await topDialog.getByLabel("用户名").fill("second");
  await topDialog.getByLabel("邮箱").fill("second@test.org");
  await fillNew(firstPass);
  await click("确认创建");
  await page.getByText("已创建 second").waitFor();
  await click("停用");
  await page.getByText("已停用 second").waitFor();
  await click("启用");
  await page.getByText("已启用 second").waitFor();
  await click("重置密码");
  await fillNew(secondPass);
  await click("确认重置");
  await page.getByText("已重置 second 的密码").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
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

  // Verify AI read-only grant issuance, snippet switching, live connection test, rename, renew and revoke.
  await page.locator("article .row .bullet").first().click();
  await page.locator("article .title").waitFor();
  await menu();
  await click("账号与设备");
  const aiDialog = page.locator("dialog.account-panel[open]").last();
  await aiDialog.getByText("AI 只读授权（MCP）").waitFor();
  await aiDialog.getByText("仅只读 · 子树隔离").waitFor();
  await aiDialog.getByRole("button", { name: "Cursor", exact: true }).click();
  await aiDialog.getByRole("button", { name: "签发令牌", exact: true }).click();
  await aiDialog.getByText(/新签发令牌 · Cursor/).waitFor();
  const tokenBox = aiDialog.getByTestId("ai-fresh-token");
  const rawToken = (await tokenBox.textContent())?.trim() || "";
  assert.equal(rawToken.length, 72);

  // Toggle mask, switch clients and transport modes.
  await aiDialog.getByRole("button", { name: "隐藏", exact: true }).click();
  assert.match((await tokenBox.textContent()) || "", /•••/);
  await aiDialog.getByRole("button", { name: "显示", exact: true }).click();
  assert.equal((await tokenBox.textContent())?.trim(), rawToken);
  await aiDialog
    .getByRole("button", { name: "Claude Desktop", exact: true })
    .first()
    .click();
  await aiDialog
    .locator(".ai-code-snippet")
    .getByText(/streamable-http/)
    .waitFor();
  await aiDialog.getByLabel("MCP 传输方式").selectOption("stdio");
  await aiDialog
    .locator(".ai-code-snippet")
    .getByText(/INDENT_AI_TOKEN/)
    .waitFor();
  await aiDialog.getByLabel("MCP 传输方式").selectOption("http");

  // Run real connection test against /api/ai.
  await aiDialog.getByRole("button", { name: "测试连接", exact: true }).click();
  await aiDialog
    .locator(".ai-test-result.ok")
    .getByText(/protocolVersion: 2025-03-26/)
    .waitFor();

  // Check mobile viewport layout has no horizontal overflow with AI panel open.
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.setViewportSize({ width: 1280, height: 800 });

  // Rename, renew, and revoke grant; verify revoked token returns HTTP 401 in live test.
  nextPromptText = "Cursor 研发本";
  await aiDialog.getByRole("button", { name: "重命名", exact: true }).click();
  await aiDialog
    .locator(".ai-grant-name", { hasText: "Cursor 研发本" })
    .waitFor();
  await aiDialog
    .getByRole("button", { name: "续期 +30天", exact: true })
    .click();
  await aiDialog.getByRole("button", { name: "撤销", exact: true }).click();
  await aiDialog.getByText("暂无已签发的 AI 只读授权。").waitFor();

  await aiDialog.getByRole("button", { name: "测试连接", exact: true }).click();
  await aiDialog
    .locator(".ai-test-result.err")
    .getByText(/HTTP 401/)
    .waitFor();

  await page.keyboard.press("Escape");
  await page.locator("#crumb button").first().click();
  await row.waitFor();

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
  await login(secondPass, "second");
  assert.equal(await row.inputValue(), "");

  await menu();
  await click("账号与设备");
  await click("修改密码");
  assert.equal(await page.getByText("用户管理", { exact: true }).count(), 0);
  await topDialog.getByLabel("当前密码").fill(secondPass);
  const changed = "changed-second-password";
  await fillNew(changed);
  await click("保存并重新登录");
  await login(changed, "second");
  // Switch back to first account.
  await menu();
  await click("账号与设备");
  await click("退出登录，保留本机笔记");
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
    "Private Worker, account administration, D1 sync, offline restart, account switch and local removal passed",
  );
} finally {
  await browser?.close();
  server.close();
  await mf.dispose();
}
