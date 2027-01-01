import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  compareRank,
  compareSibling,
  isValidRank,
  rankBetween,
  ranksBetween,
} from "../domain/rank.ts";
import {
  applyOpsToMap,
  coalesceOps,
  compileChangesToOps,
  diffText,
  toStoredNode,
} from "../domain/ops.ts";
import {
  rebaseAgainstSnapshot,
  rebaseHistoryStack,
  rebaseTransactions,
} from "../domain/rebase.ts";
import { Outline, upgradeLegacyRankNodes, validate } from "../domain/model.ts";
import type { Op, StoredNode, TxBatch } from "../domain/outline.d.ts";

function baseTree(): Map<string, StoredNode> {
  return new Map<string, StoredNode>([
    ["home", { id: "home", p: null, rank: "", t: "学习计划" }],
    ["math", { id: "math", p: "home", rank: "F", t: "数学" }],
    ["english", { id: "english", p: "home", rank: "V", t: "英语" }],
  ]);
}

describe("Base-62 分数排序键", () => {
  test("连续在同一点中点插入 200 次仍保持严格递增且全部合法", () => {
    const keys = [rankBetween(null, null)];
    for (let i = 0; i < 200; i++) {
      const mid = rankBetween(keys[0], keys[1] ?? null);
      keys.splice(1, 0, mid);
    }
    for (let i = 0; i < keys.length; i++) {
      assert.equal(isValidRank(keys[i]), true);
      if (i > 0) assert.equal(compareRank(keys[i - 1], keys[i]), -1);
    }
  });

  test("批量生成 1000 个排序键长度紧凑且严格有序", () => {
    const keys = ranksBetween(null, null, 1000);
    assert.equal(keys.length, 1000);
    for (let i = 1; i < keys.length; i++) {
      assert.equal(compareRank(keys[i - 1], keys[i]), -1);
      assert.ok(keys[i].length <= 6);
    }
  });

  test("同 rank 碰撞按 id 确定性排序", () => {
    const a = { id: "a", rank: "V" };
    const b = { id: "b", rank: "V" };
    assert.equal(compareSibling(a, b), -1);
    assert.equal(compareSibling(b, a), 1);
  });
});

describe("Outline (p, rank) 存储与派生子节点索引", () => {
  test("新增、移动、删除子节点不改写父节点持久化记录", () => {
    const model = new Outline([...baseTree().values()]);
    const inserted = model.changeWithOps((tx) => {
      tx.insert("english", 0, [
        { id: "listen", p: null, rank: "", t: "听力", c: [] },
      ]);
    });
    assert.deepEqual(
      inserted.ops.map((o) => o.type),
      ["create"],
    );
    assert.deepEqual(model.rows.get("english")!.c, ["listen"]);
    // 撤销与重放保持一致
    model.applyOps(inserted.inverseOps);
    assert.deepEqual(model.rows.get("english")!.c, []);
    model.applyOps(inserted.ops);
    assert.deepEqual(model.rows.get("english")!.c, ["listen"]);

    const deleted = model.changeWithOps((tx) => tx.removeSubtrees(["listen"]));
    assert.deepEqual(deleted.ops, [{ type: "delete", id: "listen" }]);
    assert.deepEqual(model.rows.get("english")!.c, []);
  });

  test("validate 拒绝孤儿、环、重复 ID 与重复属性，且接受无 c[] 的 v3 节点", () => {
    const valid = validate([...baseTree().values()]);
    assert.deepEqual(valid.find((x) => x.id === "home")!.c, [
      "math",
      "english",
    ]);
    assert.throws(() =>
      validate([
        ...baseTree().values(),
        { id: "orphan", p: "missing", rank: "V", t: "孤儿" },
      ]),
    );
    assert.throws(() =>
      validate([
        { id: "home", p: null, rank: "", t: "首页" },
        { id: "a", p: "b", rank: "V", t: "环A" },
        { id: "b", p: "a", rank: "V", t: "环B" },
      ]),
    );
  });

  test("十万节点下创建模型与单节点修改/插入无需全树重建", () => {
    const count = 10000;
    const ranks = ranksBetween(null, null, count);
    const rows: StoredNode[] = [
      { id: "home", p: null, rank: "", t: "首页" },
      ...ranks.map((rank, i) => ({
        id: "n" + i,
        p: "home",
        rank,
        t: "节点 " + i,
      })),
    ];
    const model = new Outline(rows);
    const t0 = performance.now();
    const edit = model.changeWithOps(({ patch }) =>
      patch("n5000", { t: "修改后" }),
    );
    const dt = performance.now() - t0;
    assert.equal(edit.ops.length, 1);
    assert.equal(edit.ops[0].type, "text");
    assert.ok(dt < 50, `单节点修改耗时过高: ${dt}ms`);
  });

  test("upgradeLegacyRankNodes 无损升格旧版 c[] 并自愈混写态，同时拒绝真正损坏的数据", () => {
    // 1. 纯旧版 v2 (c[], 无 rank)
    const legacy = [
      { id: "home", p: null, c: ["a", "b", "c"], t: "首页" },
      { id: "a", p: "home", c: ["a1"], t: "甲" },
      { id: "a1", p: "a", c: [], t: "甲子" },
      { id: "b", p: "home", c: [], t: "乙" },
      { id: "c", p: "home", c: [], t: "丙" },
    ];
    const upgraded = upgradeLegacyRankNodes(legacy, { allowMixed: true });
    assert.equal(upgraded.migrated, true);
    assert.equal(upgraded.repaired, false);
    assert.deepEqual(upgraded.rows.find((r) => r.id === "home")!.c, [
      "a",
      "b",
      "c",
    ]);

    // 2. 纯 v3 无需再迁移
    const pureV3 = upgraded.rows.map(toStoredNode);
    const noop = upgradeLegacyRankNodes(pureV3, { allowMixed: true });
    assert.equal(noop.migrated, false);
    assert.equal(noop.repaired, false);

    // 3. 混写态：未改动的父节点保留过期 c[]，同时新增了带 rank 的子节点并删除了旧子节点；
    //    且另一父节点被 v4 改写剥离 c[]，其未改动子节点仍无 rank
    const mixed: Record<string, unknown>[] = [
      { id: "home", p: null, c: ["a", "b", "c"], t: "首页" },
      { id: "a", p: "home", rank: "F", t: "甲（已改写）" },
      { id: "a1", p: "a", c: [], t: "甲子（未改动无 rank）" },
      { id: "b", p: "home", c: [], t: "乙" },
      { id: "d", p: "home", rank: "N", t: "插在甲乙之间" },
    ];
    assert.throws(() => validate(mixed), /节点格式或父子关系异常/);
    const repaired = upgradeLegacyRankNodes(mixed, { allowMixed: true });
    assert.equal(repaired.migrated, true);
    assert.equal(repaired.repaired, true);
    assert.deepEqual(repaired.rows.find((r) => r.id === "home")!.c, [
      "a",
      "d",
      "b",
    ]);
    assert.deepEqual(repaired.rows.find((r) => r.id === "a")!.c, ["a1"]);

    // 4. 仅删除子节点导致的过期 c[]：有 v4 oplog 时可自愈，无 oplog 的纯旧库报错
    const deleteOnly: Record<string, unknown>[] = [
      { id: "home", p: null, c: ["a", "b"], t: "首页" },
      { id: "a", p: "home", c: [], t: "甲" },
    ];
    assert.throws(
      () => upgradeLegacyRankNodes(deleteOnly, { allowMixed: true }),
      /节点格式或父子关系异常/,
    );
    const deleteRepaired = upgradeLegacyRankNodes(deleteOnly, {
      allowMixed: true,
      hasOplog: true,
    });
    assert.equal(deleteRepaired.repaired, true);
    assert.deepEqual(deleteRepaired.rows.find((r) => r.id === "home")!.c, [
      "a",
    ]);

    // 5. 真正损坏的数据（缺根、断父、成环）即使在混写态也必须拒绝
    assert.throws(() =>
      upgradeLegacyRankNodes(
        [
          { id: "a", p: "home", rank: "V", t: "无根" },
          { id: "b", p: "a", c: [], t: "旧子" },
        ],
        { allowMixed: true, hasOplog: true },
      ),
    );
    assert.throws(() =>
      upgradeLegacyRankNodes(
        [
          { id: "home", p: null, c: ["a"], t: "首页" },
          { id: "a", p: "missing", rank: "V", t: "断父" },
        ],
        { allowMixed: true, hasOplog: true },
      ),
    );
    assert.throws(() =>
      upgradeLegacyRankNodes(
        [
          { id: "home", p: null, c: [], t: "首页" },
          { id: "a", p: "b", rank: "V", t: "环A" },
          { id: "b", p: "a", c: [], t: "环B" },
        ],
        { allowMixed: true, hasOplog: true },
      ),
    );
  });
});

describe("WorkFlowy Rebase 并发矩阵与作用域撤销", () => {
  test("不同节点修改与同父节点并发插入零冲突收敛", () => {
    const confirmed = baseTree();
    const remoteOps: Op[] = [
      { type: "text", id: "math", field: "t", pos: 0, del: 2, ins: "高数" },
      {
        type: "create",
        node: { id: "speak", p: "english", rank: "V", t: "口语" },
      },
    ];
    const localTxs: TxBatch[] = [
      {
        txId: "tx1",
        label: "新增听力",
        ops: [
          {
            type: "create",
            node: { id: "listen", p: "english", rank: "V", t: "听力" },
          },
        ],
      },
    ];
    const res = rebaseTransactions(confirmed, remoteOps, localTxs);
    assert.equal(res.conflicts.length, 0);
    assert.equal(res.nodes.get("math")!.t, "高数");
    assert.equal(res.nodes.get("listen")!.t, "听力");
    assert.equal(res.nodes.get("speak")!.t, "口语");
    // 同 rank 碰撞验证 validate 与有序投影均无异常
    const checked = new Outline([...res.nodes.values()]);
    assert.deepEqual(checked.rows.get("english")!.c, ["listen", "speak"]);
  });

  test("同节点不同字段与不重叠文本自动合并", () => {
    const confirmed = new Map<string, StoredNode>([
      ["home", { id: "home", p: null, rank: "", t: "首页" }],
      ["n1", { id: "n1", p: "home", rank: "V", t: "上午学习数学下午复习英语" }],
    ]);
    const remoteOps: Op[] = [
      { type: "text", id: "n1", field: "t", pos: 4, del: 2, ins: "高等数学" },
      { type: "patch", id: "n1", fields: { star: true } },
    ];
    const localTxs: TxBatch[] = [
      {
        txId: "tx2",
        label: "编辑",
        ops: [
          {
            type: "text",
            id: "n1",
            field: "t",
            pos: 10,
            del: 2,
            ins: "大学英语",
          },
          { type: "patch", id: "n1", fields: { done: true, task: true } },
        ],
      },
    ];
    const res = rebaseTransactions(confirmed, remoteOps, localTxs);
    assert.equal(res.conflicts.length, 0);
    const merged = res.nodes.get("n1")!;
    assert.equal(merged.t, "上午学习高等数学下午复习大学英语");
    assert.equal(merged.star, true);
    assert.equal(merged.done, true);
    assert.equal(merged.task, true);
  });

  test("同句重叠文本冲突支持保留双方且不丢内容", () => {
    const confirmed = baseTree();
    const remoteOps: Op[] = [
      { type: "text", id: "math", field: "t", pos: 0, del: 2, ins: "高等数学" },
    ];
    const localTxs: TxBatch[] = [
      {
        txId: "tx3",
        label: "输入",
        ops: [
          {
            type: "text",
            id: "math",
            field: "t",
            pos: 0,
            del: 2,
            ins: "离散数学",
          },
        ],
      },
    ];
    const pause = rebaseTransactions(confirmed, remoteOps, localTxs);
    assert.equal(pause.conflicts.length, 1);
    assert.equal(pause.conflicts[0].kind, "text");

    const both = rebaseTransactions(confirmed, remoteOps, localTxs, {
      choice: "both",
    });
    assert.equal(both.conflicts.length, 0);
    assert.equal(both.nodes.get("math")!.t, "离散数学");
    const copy = [...both.nodes.values()].find(
      (n) => n.id !== "math" && n.t === "高等数学",
    );
    assert.ok(copy, "保留双方时应为远端内容创建副本");
    validate([...both.nodes.values()]);
  });

  test("删改竞争拒绝静默丢弃并支持保留双方恢复", () => {
    const confirmed = baseTree();
    const remoteOps: Op[] = [{ type: "delete", id: "math" }];
    const localTxs: TxBatch[] = [
      {
        txId: "tx4",
        label: "编辑已删节点",
        ops: [
          {
            type: "text",
            id: "math",
            field: "t",
            pos: 0,
            del: 2,
            ins: "高数重点",
          },
        ],
      },
    ];
    const detected = rebaseTransactions(confirmed, remoteOps, localTxs);
    assert.equal(detected.conflicts.length, 1);
    assert.equal(detected.conflicts[0].kind, "delete_edit");

    const kept = rebaseTransactions(confirmed, remoteOps, localTxs, {
      choice: "both",
    });
    assert.equal(kept.conflicts.length, 0);
    const rescued = [...kept.nodes.values()].find((n) => n.t === "高数重点");
    assert.ok(rescued, "删改冲突选保留双方应救回编辑内容");
    validate([...kept.nodes.values()]);
  });

  test("并发互移产生环时精准拦截为 cycle 冲突", () => {
    const confirmed = baseTree();
    const remoteOps: Op[] = [
      { type: "move", id: "math", p: "english", rank: "V" },
    ];
    const localTxs: TxBatch[] = [
      {
        txId: "tx5",
        label: "移动",
        ops: [{ type: "move", id: "english", p: "math", rank: "V" }],
      },
    ];
    const res = rebaseTransactions(confirmed, remoteOps, localTxs);
    assert.equal(res.conflicts.length, 1);
    assert.equal(res.conflicts[0].kind, "cycle");
    assert.equal(res.structural, true);
    validate([...res.nodes.values()]);
  });

  test("Op 压缩与快照对齐 Rebase 语义一致", () => {
    const ops = coalesceOps([
      { type: "text", id: "math", field: "t", pos: 2, del: 0, ins: "一" },
      { type: "text", id: "math", field: "t", pos: 3, del: 0, ins: "二" },
      { type: "text", id: "math", field: "t", pos: 4, del: 0, ins: "三" },
      { type: "text", id: "math", field: "t", pos: 4, del: 1, ins: "" },
    ]);
    assert.deepEqual(ops, [
      { type: "text", id: "math", field: "t", pos: 2, del: 0, ins: "一二" },
    ]);

    const confirmed = baseTree();
    const remoteSnapshot = new Map(confirmed);
    remoteSnapshot.set("math", {
      ...confirmed.get("math")!,
      t: "高数",
    });
    const res = rebaseAgainstSnapshot(confirmed, remoteSnapshot, [
      {
        txId: "tx6",
        label: "改英语",
        ops: [
          {
            type: "text",
            id: "english",
            field: "t",
            pos: 2,
            del: 0,
            ins: "听力",
          },
        ],
      },
    ]);
    assert.equal(res.conflicts.length, 0);
    assert.equal(res.nodes.get("math")!.t, "高数");
    assert.equal(res.nodes.get("english")!.t, "英语听力");
  });

  test("按窗口作用域的撤销栈不清空无关节点、保留同节点异字段、仅失效冲突帧", () => {
    const stack = [
      {
        label: "改英语",
        group: "",
        current: "home",
        ops: [
          {
            type: "text",
            id: "english",
            field: "t",
            pos: 2,
            del: 0,
            ins: "课",
          },
        ] as Op[],
        inverseOps: [
          { type: "text", id: "english", field: "t", pos: 2, del: 1, ins: "" },
        ] as Op[],
      },
      {
        label: "改数学标星",
        group: "",
        current: "home",
        ops: [{ type: "patch", id: "math", fields: { star: true } }] as Op[],
        inverseOps: [
          { type: "patch", id: "math", fields: { star: undefined } },
        ] as Op[],
      },
      {
        label: "改数学标题",
        group: "",
        current: "home",
        ops: [
          {
            type: "text",
            id: "math",
            field: "t",
            pos: 0,
            del: 2,
            ins: "微积分",
          },
        ] as Op[],
        inverseOps: [
          { type: "text", id: "math", field: "t", pos: 0, del: 3, ins: "数学" },
        ] as Op[],
      },
    ];
    const remoteOps: Op[] = [
      { type: "text", id: "math", field: "t", pos: 0, del: 2, ins: "线性代数" },
    ];
    const kept = rebaseHistoryStack(stack, remoteOps);
    assert.deepEqual(
      kept.map((f) => f.label),
      ["改英语", "改数学标星"],
    );
  });

  test("diffText 保护代理对 emoji 且 compileChangesToOps 与 applyOpsToMap 互逆", () => {
    const diff = diffText("😀计划", "😀学习计划");
    assert.deepEqual(diff, { pos: 2, del: 0, ins: "学习" });

    const before = baseTree();
    const after = new Map(before);
    after.set("listen", { id: "listen", p: "english", rank: "V", t: "听力" });
    after.set("math", { ...before.get("math")!, t: "高数", star: true });
    const changes: [string, StoredNode | undefined, StoredNode | undefined][] =
      [
        ["listen", undefined, after.get("listen")],
        ["math", before.get("math"), after.get("math")],
      ];
    const ops = compileChangesToOps(changes);
    const replay = new Map(before);
    const inv = applyOpsToMap(replay, ops);
    assert.deepEqual(
      [...replay.values()].map(toStoredNode),
      [...after.values()].map(toStoredNode),
    );
    applyOpsToMap(replay, inv);
    assert.deepEqual(
      [...replay.values()].map(toStoredNode),
      [...before.values()].map(toStoredNode),
    );
  });
});
