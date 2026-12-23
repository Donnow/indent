import assert from "node:assert/strict";
import { test } from "vitest";
import { Outline } from "@indent/shared/domain/model.ts";
import { createEditSession } from "../../src/document/editSession.ts";

function makeModel() {
  return new Outline([
    { id: "home", p: null, c: ["a"], t: "首页" },
    { id: "a", p: "home", c: [], t: "" },
  ]);
}

test("连续文本输入在防抖窗口内合并为单次持久化提交", async () => {
  const model = makeModel();
  const commits: { changes: unknown[]; label: string }[] = [];
  const statuses: number[] = [];
  let localCommitted = 0;

  const session = createEditSession(
    model,
    {
      async commit(changes, label) {
        commits.push({ changes, label });
      },
    },
    {
      bookmark: () => ({ current: "home", focus: "a", field: "t", pos: 0 }),
      status: ({ pending }) => statuses.push(pending),
      committed: (source) => {
        if (source === "local") localCommitted++;
      },
      failed: () => {},
    },
    { debounceMs: 30 },
  );

  let lastSaved!: Promise<boolean>;
  for (const text of ["一", "一格", "一格笔", "一格笔记"]) {
    lastSaved = session.edit(
      "输入",
      ({ patch }) => patch("a", { t: text }),
      "a:t",
    )!.saved;
  }

  assert.equal(commits.length, 0);
  assert.ok(statuses.at(-1)! > 0);
  assert.equal(await lastSaved, true);
  assert.equal(commits.length, 1);
  assert.equal(localCommitted, 1);
  assert.equal(statuses.at(-1), 0);

  const [id, before, after] = commits[0].changes[0] as [
    string,
    { t: string },
    { t: string },
  ];
  assert.equal(id, "a");
  assert.equal(before.t, "");
  assert.equal(after.t, "一格笔记");
});

test("结构变更与结束输入组前会先刷盘已缓冲的文本编辑", async () => {
  const model = makeModel();
  const commits: string[] = [];

  const session = createEditSession(
    model,
    {
      async commit(_changes, label) {
        commits.push(label);
      },
    },
    {
      bookmark: () => ({ current: "home", focus: "a", field: "t", pos: 0 }),
      status: () => {},
      committed: () => {},
      failed: () => {},
    },
    { debounceMs: 500 },
  );

  session.edit("输入", ({ patch }) => patch("a", { t: "草稿" }), "a:t");
  assert.equal(commits.length, 0);

  const structural = session.edit("新增", ({ insert }) =>
    insert("home", 1, [{ id: "b", p: "home", c: [], t: "第二行" }]),
  );
  await structural?.saved;
  assert.deepEqual(commits, ["输入", "新增"]);

  session.edit("输入", ({ patch }) => patch("b", { t: "更新" }), "b:t");
  assert.equal(commits.length, 2);
  session.endGroup();
  await session.flush();
  assert.deepEqual(commits, ["输入", "新增", "输入"]);
});
