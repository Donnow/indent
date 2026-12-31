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

test("旧版带 c[] 的库收到 protocol v2 推送时自动无损升格为 (p, rank) 并拒绝旧端回写", async () => {
  const db = sqlite();
  try {
    const repo = syncRepository(db),
      { id } = await repo.head();
    // 1. 先用旧客户端格式写入带 c[]、无 rank 的树
    await executeSync(repo, {
      action: "push",
      id,
      cursor: 0,
      op: crypto.randomUUID(),
      entries: [
        ["home", { id: "home", p: null, c: ["a", "b"], t: "首页" }],
        ["a", { id: "a", p: "home", c: [], t: "数学" }],
        ["b", { id: "b", p: "home", c: [], t: "英语" }],
      ],
    });

    // 2. 新客户端按 protocol v2 仅推送新增子节点和修改节点（不改父节点 home）
    const res = await executeSync(repo, {
      action: "push",
      protocol: 2,
      nodeViews: 1,
      id,
      cursor: 1,
      op: crypto.randomUUID(),
      entries: [
        ["a", { id: "a", p: "home", rank: "V", t: "高数" }],
        ["c1", { id: "c1", p: "b", rank: "V", t: "听力" }],
      ],
    });
    expect(res).toEqual({ ack: 2 });

    // 3. 确认快照已整体升格为纯 (p, rank)（不含 c[]）且保留原有顺序
    const snap = await repo.snapshot(await repo.head());
    expect(snap.size).toBe(4);
    for (const node of snap.values()) {
      expect(node).toHaveProperty("rank");
      expect(node).not.toHaveProperty("c");
    }
    expect((snap.get("a") as { t: string }).t).toBe("高数");
    expect((snap.get("c1") as { p: string; t: string }).p).toBe("b");

    // 4. 升级完成后拒绝未声明 protocol: 2 的旧客户端写入
    await expect(
      executeSync(repo, {
        action: "push",
        id,
        cursor: 2,
        op: crypto.randomUUID(),
        entries: [["b", { id: "b", p: "home", c: [], t: "旧端覆盖" }]],
      }),
    ).rejects.toThrow("协议 v2");
  } finally {
    db.close();
  }
});
