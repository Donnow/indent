import { test } from "node:test";
import assert from "node:assert/strict";
import { sqlite } from "../server/local.js";
import { api, assemble } from "../server/api.js";
test("鉴权、响应丢失重发、并发 CAS、非法树和分段读写", async () => {
  const db = sqlite(),
    token = "a".repeat(40);
  const call = async (body, key = token) =>
    api(
      new Request("http://localhost", {
        method: "POST",
        headers: { authorization: "Bearer " + key },
        body: JSON.stringify(body),
      }),
      db,
      token,
    );
  assert.equal((await call({ action: "head" }, "wrong")).status, 401);
  const { id } = await (await call({ action: "head" })).json();
  const row = { id: "home", t: "你".repeat(125000), c: [], p: null };
  const push = {
    action: "push",
    cursor: 0,
    op: crypto.randomUUID(),
    entries: [["home", row]],
    id,
  };
  assert.equal((await (await call(push)).json()).ack, 1);
  assert.equal((await (await call(push)).json()).ack, 1);
  assert.equal((await call({ ...push, op: crypto.randomUUID() })).status, 409);
  assert.equal(
    (
      await call({
        ...push,
        op: crypto.randomUUID(),
        cursor: 1,
        entries: [["home", { ...row, c: ["home"] }]],
      })
    ).status,
    422,
  );
  const pull = await (await call({ id, action: "pull", cursor: 0 })).json();
  assert.deepEqual(assemble(pull.parts).get("home"), row);
  db.close();
});
test("拒绝非法 JSON、非法 entries 形态以及相似密钥", async () => {
  const db = sqlite(),
    token = "a".repeat(40);
  const raw = (body, key = token) =>
    api(
      new Request("http://localhost", {
        method: "POST",
        headers: { authorization: "Bearer " + key },
        body,
      }),
      db,
      token,
    );
  assert.equal(
    (await raw('{"action":"head"}', token.slice(0, -1))).status,
    401,
  );
  assert.equal(
    (await raw('{"action":"head"}', token.slice(0, -1) + "b")).status,
    401,
  );
  assert.equal((await raw("{bad json")).status, 400);
  assert.equal((await raw("[]")).status, 400);
  const { id } = await (await raw('{"action":"head"}')).json();
  for (const entries of [["not-a-tuple"], [["home"]], [["home", 123]]]) {
    const res = await raw(
      JSON.stringify({
        id,
        action: "push",
        cursor: 0,
        op: crypto.randomUUID(),
        entries,
      }),
    );
    assert.equal(res.status, 422);
  }
  db.close();
});
