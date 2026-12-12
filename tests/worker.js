import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const [path] = globSync("dist-edge/*/wrangler.json");
const config = JSON.parse(readFileSync(path, "utf8"));
const secret = crypto.randomUUID();
const mf = new Miniflare(
  convertV4MiniflareOptions({
    cf: false,
    modules: true,
    scriptPath: join(dirname(path), config.main),
    compatibilityDate: config.compatibility_date,
    bindings: { SYNC_TOKEN: secret },
    d1Databases: ["DB"],
    d1Persist: false,
  }),
);
try {
  const db = await mf.getD1Database("DB");
  await db.exec(readFileSync("server/schema.sql", "utf8"));
  const call = async (body, key = secret) => {
    const response = await mf.dispatchFetch("https://local.test/api/sync", {
      method: "POST",
      headers: {
        authorization: "Bearer " + key,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const json = await response.json();
    return { status: response.status, json };
  };
  assert.equal((await call({ action: "head" }, "bad")).status, 401);
  const {
    json: { id, rev },
  } = await call({ action: "head" });
  assert.equal(rev, 0);
  const root = { id: "home", p: null, c: [], t: "本地 D1 测试" };
  const push = {
    action: "push",
    id,
    op: crypto.randomUUID(),
    cursor: 0,
    entries: [["home", root]],
  };
  assert.equal((await call(push)).json.ack, 1);
  assert.equal((await call(push)).json.ack, 1);
  assert.equal((await call({ ...push, op: crypto.randomUUID() })).status, 409);
  const result = await call({ action: "pull", id, cursor: 0 });
  assert.deepEqual(JSON.parse(result.json.parts[0].data), root);
  console.log(
    "Worker 构建产物在 workerd 和临时 D1 上通过鉴权、提交、幂等重发、过期游标和拉取测试",
  );
} finally {
  await mf.dispose();
}
