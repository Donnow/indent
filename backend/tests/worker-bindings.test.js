import { test, expect } from "vitest";
import worker from "../src/worker.ts";
import { sqlite } from "../src/node/sqlite.ts";

test("Worker 独立读取绑定，静态资源不接管同步端点", async () => {
  const db = sqlite();
  try {
    const env = {
      DB: db,
      SYNC_TOKEN: "k".repeat(40),
      APP_ORIGIN: "https://notes.example",
      ASSETS: { fetch: () => new Response("site") },
    };
    const request = (origin) =>
      new Request("https://notes.example/api/sync", {
        method: "POST",
        headers: { origin, authorization: "Bearer " + env.SYNC_TOKEN },
        body: JSON.stringify({ action: "head" }),
      });
    expect(
      (await worker.fetch(request("https://other.example"), env)).status,
    ).toBe(403);
    const response = await worker.fetch(request(env.APP_ORIGIN), env);
    expect(response.headers.get("access-control-allow-origin")).toBe(
      env.APP_ORIGIN,
    );
    expect(await response.json()).toMatchObject({ rev: 0 });
    const page = new Request("https://notes.example/");
    expect(await (await worker.fetch(page, env)).text()).toBe("site");
    expect((await worker.fetch(page, {})).status).toBe(404);
  } finally {
    db.close();
  }
});
