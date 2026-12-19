import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "vitest";
import assert from "node:assert/strict";
import { sqlite } from "../src/node/sqlite.ts";
import { loadNodeConfig } from "../src/node/config.ts";
import { serve } from "../src/node/server.ts";
test("Node 适配层复用 Hono 路由并支持环境变量配置", async () => {
  const token = "c".repeat(40);
  const cfg = loadNodeConfig({
    HOST: "127.0.0.1",
    PORT: "0",
    APP_ORIGIN: "",
    SYNC_DB: ":memory:",
    SYNC_TOKEN: token,
    SYNC_LIVE: "0",
    SYNC_MAX_BODY_MB: "1",
  });
  assert.equal(cfg.origin, undefined);
  assert.equal(cfg.live, false);
  assert.equal(cfg.maxBodyBytes, 1024 * 1024);
  assert.throws(() =>
    loadNodeConfig({ SYNC_TOKEN: "short", SYNC_DB: ":memory:" }),
  );

  const db = sqlite();
  const server = serve(db, { token, live: false, maxBodyBytes: 128 });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/sync`;
    const getRes = await fetch(base, {
      method: "GET",
      headers: { authorization: "Bearer " + token },
    });
    assert.equal(getRes.status, 405);
    const bigRes = await fetch(base, {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: JSON.stringify({ action: "head", pad: "x".repeat(200) }),
    });
    assert.equal(bigRes.status, 413);
    const headRes = await fetch(base, {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: JSON.stringify({ action: "head" }),
    });
    assert.equal(headRes.status, 200);
    const data = await headRes.json();
    assert.equal(data.rev, 0);
    assert.equal(data.live, undefined);
  } finally {
    server.closeAllConnections();
    server.close();
    db.close();
  }
});

test("独立 CLI 在端口 0 输出可访问的实际地址", async () => {
  const token = crypto.randomUUID();
  const child = spawn(process.execPath, ["src/node/main.ts"], {
    env: {
      ...process.env,
      SYNC_DB: ":memory:",
      SYNC_TOKEN: token,
      HOST: "127.0.0.1",
      PORT: "0",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [line] = await once(child.stdout, "data", {
      signal: AbortSignal.timeout(5000),
    });
    const [url] = String(line).match(/http:\/\/127\.0\.0\.1:\d+\/api\/sync/);
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: JSON.stringify({ action: "head" }),
    });
    assert.equal((await response.json()).rev, 0);
  } finally {
    const exited = once(child, "exit");
    if (child.kill()) await exited;
  }
});
