import { expect, test } from "vitest";
import {
  executeSync,
  InvalidBatch,
  WorkspaceChanged,
} from "../src/sync/service.ts";
import { Conflict } from "../src/sync/storage.ts";
import { syncRepository } from "../src/storage/repository.ts";
import { sqlite } from "../src/node/sqlite.ts";

test("库身份优先于回执，同一操作重发返回原版本，过期新操作被拒绝", async () => {
  const db = sqlite();
  try {
    const repo = syncRepository(db),
      { id } = await repo.head();
    const root: Record<string, unknown> = {
      id: "home",
      p: null,
      c: [],
      t: "初始",
    };
    const push = {
      action: "push" as const,
      id,
      cursor: 0,
      op: crypto.randomUUID(),
      entries: [["home", root] as [string, typeof root]],
    };
    expect(await executeSync(repo, push)).toEqual({ ack: 1 });
    await expect(executeSync(repo, { ...push, id: "other" })).rejects.toThrow(
      WorkspaceChanged,
    );
    expect(await executeSync(repo, push)).toEqual({ ack: 1 });
    await expect(
      executeSync(repo, { ...push, op: crypto.randomUUID() }),
    ).rejects.toThrow(Conflict);
    const invalid = { ...push, cursor: 1, op: crypto.randomUUID() };
    await expect(
      executeSync(repo, {
        ...invalid,
        entries: [
          ["home", null],
          ["home", root],
        ],
      }),
    ).rejects.toThrow(InvalidBatch);
    expect(await repo.receipt(invalid.op)).toBeNull();
    expect((await repo.snapshot(await repo.head())).get("home")).toEqual(root);
  } finally {
    db.close();
  }
});
test("读取分页期间版本改变时丢弃该页", async () => {
  const db = sqlite();
  try {
    const repo = syncRepository(db);
    const { id } = await repo.head();
    let rev = 0;
    await expect(
      executeSync(
        { ...repo, head: async () => ({ id, rev: rev++ }) },
        { action: "pull", id, cursor: 0, offset: 0 },
      ),
    ).rejects.toThrow(Conflict);
  } finally {
    db.close();
  }
});

test("节点视图启用后拒绝不识别新结构的旧客户端覆盖", async () => {
  const db = sqlite();
  try {
    const repo = syncRepository(db),
      { id } = await repo.head();
    const home: Record<string, unknown> = {
      id: "home",
      p: null,
      t: "首页",
      c: [],
    };
    const upgraded = {
      ...home,
      view: {
        mode: "table",
        columns: [{ id: "title", name: "名称", width: 155, align: "left" }],
      },
    };
    await executeSync(repo, {
      action: "push",
      id,
      cursor: 0,
      op: crypto.randomUUID(),
      nodeViews: 1,
      entries: [["home", upgraded]],
    });
    await expect(
      executeSync(repo, {
        action: "push",
        id,
        cursor: 1,
        op: crypto.randomUUID(),
        entries: [["home", home]],
      }),
    ).rejects.toThrow("升级客户端");
    expect((await repo.head()).rev).toBe(1);
  } finally {
    db.close();
  }
});
