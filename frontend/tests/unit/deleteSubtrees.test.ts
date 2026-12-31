import { expect, test } from "vitest";
import { Outline } from "@indent/shared/domain/model.ts";
import { createEditSession } from "../../src/document/editSession.ts";
import { vi } from "vitest";

function fixture() {
  const model = new Outline([
    { id: "home", p: null, c: ["a", "b"], t: "首页" },
    { id: "a", p: "home", c: ["child"], t: "甲" },
    { id: "child", p: "a", c: ["hidden"], fold: true, t: "折叠" },
    { id: "hidden", p: "child", c: [], t: "隐藏", star: true },
    { id: "b", p: "home", c: [], t: "乙" },
  ]);
  return model;
}
function sessionFixture() {
  const model = fixture();
  const commit = vi.fn(async () => {});
  const events = {
    bookmark: () => ({ current: "home" }),
    status: vi.fn(),
    committed: vi.fn(),
    failed: vi.fn(),
  };
  return {
    model,
    commit,
    events,
    session: createEditSession(model, { commit }, events),
  };
}
test("祖先和后代乱序重复选中，隐藏后代和索引一起删除，单次撤销还原", async () => {
  const { model, session, commit } = sessionFixture();
  const result = session.deleteSubtrees(["child", "a", "a"]);
  expect(result.parentId).toBe("home");
  expect(await result.saved).toBe(true);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(commit).toHaveBeenCalledWith(
    expect.arrayContaining([["a", expect.anything(), undefined]]),
    "批量删除",
  );
  expect(model.rows.get("home").c).toEqual(["b"]);
  expect(model.search("隐藏").size).toBe(0);
  expect(model.stars.size).toBe(0);
  await session.restore().saved;
  expect(model.rows.get("home").c).toEqual(["a", "b"]);
  expect(model.rows.get("child").fold).toBe(true);
  expect(model.stars.has("hidden")).toBe(true);
  expect(model.search("隐藏").has("a")).toBe(true);
  expect(session.restore()).toBeUndefined();
  expect(commit).toHaveBeenCalledTimes(2);
});
test("根节点或过期选择使整次操作无效，不产生部分删除", () => {
  for (const ids of [["a", "home"], ["b", "gone"], []]) {
    const { model, session, commit } = sessionFixture();
    expect(session.deleteSubtrees(ids)).toBeUndefined();
    expect(commit).not.toHaveBeenCalled();
    expect(model.rows.size).toBe(5);
    expect(model.rows.get("home").c).toEqual(["a", "b"]);
  }
});
test("同时删除不同父节点的孩子，保留父节点与兄弟顺序", () => {
  const model = fixture();
  model.change((tx) => tx.removeSubtrees(["child", "b"]));
  expect(model.rows.get("home").c).toEqual(["a"]);
  expect(model.rows.get("a").c).toEqual([]);
  expect(model.rows.size).toBe(2);
});
test("本地保存失败后保留内存和撤销能力，停止继续写入及通知同步", async () => {
  const { model, session, commit, events } = sessionFixture();
  commit.mockRejectedValueOnce(Error("空间不足"));
  const removal = session.deleteSubtrees(["a"]);
  expect(model.rows.has("a")).toBe(false);
  expect(await removal.saved).toBe(false);
  expect(events.failed).toHaveBeenCalledOnce();
  expect(events.status).toHaveBeenLastCalledWith({
    pending: 0,
    failure: "空间不足",
  });
  expect(await session.restore().saved).toBe(false);
  expect(model.rows.has("hidden")).toBe(true);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(events.committed).not.toHaveBeenCalled();
});
test("远端提交成功才修改内存，保留无关节点撤销并失效被外部改写的撤销帧", async () => {
  const { model, session, commit } = sessionFixture();
  await session.deleteSubtrees(["b"]).saved;
  const gate = Promise.withResolvers<void>();
  commit.mockImplementationOnce(() => gate.promise);
  const before = model.rows.get("a");
  const pending = session.applyRemote(
    [["a", before, { ...before, t: "远端" }]],
    { link: null, base: [] },
  );
  expect(model.rows.get("a")).toBe(before);
  gate.resolve();
  await pending;
  expect(model.rows.get("a").t).toBe("远端");
  // 远端仅修改节点 a，本地对无关节点 b 的撤销能力保持可用且不覆盖 a
  const undone = session.restore();
  expect(undone).toBeDefined();
  await undone.saved;
  expect(model.rows.has("b")).toBe(true);
  expect(model.rows.get("a").t).toBe("远端");
});
