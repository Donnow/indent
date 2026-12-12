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
