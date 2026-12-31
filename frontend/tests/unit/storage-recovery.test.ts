import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { Outline } from "@indent/shared/domain/model.ts";
import { createEditSession } from "../../src/document/editSession.ts";

function makeModel() {
  return new Outline([
    { id: "home", p: null, c: ["a"], t: "首页" },
    { id: "a", p: "home", c: [], t: "原文" },
  ]);
}

test("后台触发不可恢复存储故障时立即停止刷盘，保留防抖草稿与后续内存编辑", async () => {
  const model = makeModel();
  const commit = vi.fn(async () => {});
  const failed = vi.fn();
  const statuses: { pending: number; failure: string }[] = [];

  const session = createEditSession(
    model,
    { commit },
    {
      bookmark: () => ({ current: "home", focus: "a", field: "t", pos: 2 }),
      status: (state) => statuses.push(state),
      committed: () => {},
      failed,
    },
    { debounceMs: 500 },
  );

  const first = session.edit(
    "输入",
    ({ patch }) => patch("a", { t: "防抖中草稿" }),
    "a:t",
  );
  assert.ok(first);
  assert.equal(commit.mock.calls.length, 0);

  session.reportFault("检测到数据库版本升级，已停止当前窗口写入", {
    kind: "versionchange",
    code: "version_upgraded",
  });

  assert.equal(await first.saved, false);
  assert.equal(commit.mock.calls.length, 0);
  assert.equal(failed.mock.calls.length, 1);
  assert.deepEqual(failed.mock.calls[0][1], {
    kind: "versionchange",
    code: "version_upgraded",
  });
  assert.deepEqual(statuses.at(-1), {
    pending: 0,
    failure: "检测到数据库版本升级，已停止当前窗口写入",
  });

  // 故障后继续输入仍写入内存模型，保证导出含最后一次输入，且绝不再写入故障库
  const after = session.edit(
    "输入",
    ({ patch }) => patch("a", { t: "最后一次输入" }),
    "a:t",
  );
  assert.equal(await after?.saved, false);
  assert.equal(model.rows.get("a")?.t, "最后一次输入");
  assert.equal(commit.mock.calls.length, 0);
});

test("提交异常携带结构化诊断字段时透传给 failed 回调", async () => {
  const model = makeModel();
  const failed = vi.fn();
  const err = Object.assign(Error("本地数据库已丢失，已停止写入"), {
    kind: "unexpected_close",
    code: "database_missing",
    recoverable: false,
  });

  const session = createEditSession(
    model,
    {
      async commit() {
        throw err;
      },
    },
    {
      bookmark: () => ({ current: "home" }),
      status: () => {},
      committed: () => {},
      failed,
    },
    { debounceMs: 0 },
  );

  const edit = session.edit("输入", ({ patch }) => patch("a", { t: "新内容" }));
  assert.equal(await edit?.saved, false);
  assert.equal(failed.mock.calls.length, 1);
  assert.match(failed.mock.calls[0][0], /本地数据库已丢失/);
  assert.deepEqual(failed.mock.calls[0][1], {
    kind: "unexpected_close",
    code: "database_missing",
  });
  assert.equal(model.rows.get("a")?.t, "新内容");
});
