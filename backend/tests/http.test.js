import { test } from "vitest";
import assert from "node:assert/strict";
import { sqlite } from "../src/node/sqlite.ts";
import { createSyncApp } from "../src/app.ts";
import { createNotifier } from "../src/notifier.ts";
import { syncRepository } from "../src/storage/repository.ts";
test("统一 Hono 应用按配置控制 CORS、方法、包体上限与实时通知流", async () => {
  const db = sqlite(),
    token = "b".repeat(40),
    origin = "http://127.0.0.1:58241";
  try {
    const stateless = createSyncApp({
      repository: syncRepository(db),
      token,
    });
    const statelessHead = await (
      await stateless.fetch(
        new Request("http://localhost/api/sync", {
          method: "POST",
          headers: { authorization: "Bearer " + token },
          body: JSON.stringify({ action: "head" }),
        }),
      )
    ).json();
    assert.equal(statelessHead.live, undefined);
    assert.equal(
      (
        await stateless.fetch(
          new Request("http://localhost/api/sync", {
            method: "POST",
            headers: { authorization: "Bearer " + token },
            body: JSON.stringify({ action: "watch", cursor: 0 }),
          }),
        )
      ).status,
      400,
    );

    const notifier = createNotifier();
    const app = createSyncApp({
      repository: syncRepository(db),
      token,
      origin,
      maxBodyBytes: 256,
      notifier,
    });
    assert.equal(
      (
        await app.fetch(
          new Request("http://localhost/api/sync", {
            method: "OPTIONS",
            headers: { origin },
          }),
        )
      ).status,
      204,
    );
    assert.equal(
      (
        await app.fetch(
          new Request("http://localhost/api/sync", {
            method: "POST",
            headers: {
              origin: "http://evil.example",
              authorization: "Bearer " + token,
            },
            body: JSON.stringify({ action: "head" }),
          }),
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await app.fetch(
          new Request("http://localhost/api/sync", {
            method: "GET",
            headers: { origin, authorization: "Bearer " + token },
          }),
        )
      ).status,
      405,
    );
    assert.equal(
      (
        await app.fetch(
          new Request("http://localhost/api/sync", {
            method: "POST",
            headers: { origin, authorization: "Bearer " + token },
            body: JSON.stringify({ action: "head", pad: "x".repeat(300) }),
          }),
        )
      ).status,
      413,
    );

    const headRes = await app.fetch(
      new Request("http://localhost/api/sync", {
        method: "POST",
        headers: { origin, authorization: "Bearer " + token },
        body: JSON.stringify({ action: "head" }),
      }),
    );
    assert.equal(headRes.headers.get("access-control-allow-origin"), origin);
    const { id, live } = await headRes.json();
    assert.equal(live, true);

    const abort = new AbortController();
    const watchRes = await app.fetch(
      new Request("http://localhost/api/sync", {
        method: "POST",
        headers: { origin, authorization: "Bearer " + token },
        body: JSON.stringify({ action: "watch", cursor: 0 }),
        signal: abort.signal,
      }),
    );
    assert.equal(watchRes.status, 200);
    assert.equal(watchRes.headers.get("content-type"), "text/event-stream");
    const reader = watchRes.body.getReader();
    const pushRes = await app.fetch(
      new Request("http://localhost/api/sync", {
        method: "POST",
        headers: { origin, authorization: "Bearer " + token },
        body: JSON.stringify({
          action: "push",
          id,
          cursor: 0,
          op: crypto.randomUUID(),
          entries: [["home", { id: "home", p: null, c: [], t: "通知" }]],
        }),
      }),
    );
    assert.equal(pushRes.status, 200);
    const chunk = await reader.read();
    assert.equal(new TextDecoder().decode(chunk.value), "data: refresh\n\n");
    abort.abort();
    assert.equal((await reader.read()).done, true);
  } finally {
    db.close();
  }
});
