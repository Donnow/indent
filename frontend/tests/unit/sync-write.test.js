import assert from "node:assert/strict";
import { test } from "vitest";
import { createSyncWriter } from "../../src/document/applyRemote.ts";

test("写入期间多次输入只撤回一次，并恢复旧游标和待发基线", async () => {
  const writer = createSyncWriter(),
    calls = [];
  const db = {
    async commit(...args) {
      calls.push(args);
    },
  };
  const previous = { link: { cursor: 7 }, base: new Map([["x", null]]) };
  const changes = [["x", { t: "旧" }, { t: "新" }]];
  const pending = writer.commit(
    db,
    changes,
    { link: { cursor: 8 }, base: [] },
    previous,
  );
  writer.interrupt();
  writer.interrupt();
  await assert.rejects(pending, { retry: true });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1][0], [["x", { t: "新" }, { t: "旧" }]]);
  assert.deepEqual(calls[1][2], { link: previous.link, base: [["x", null]] });
  await writer.commit(db, changes, {}, previous);
  writer.interrupt();
  assert.equal(calls.length, 3);
});

test("同步和撤回同时失败时保留原始错误，释放写入状态", async () => {
  const writer = createSyncWriter();
  let count = 0;
  const db = {
    async commit() {
      throw Error(++count === 1 ? "原始错误" : "撤回失败");
    },
  };
  const pending = writer.commit(db, [["x", null, {}]], {});
  writer.interrupt();
  await assert.rejects(pending, /原始错误/);
  await writer.commit({ async commit() {} }, [], {});
});
