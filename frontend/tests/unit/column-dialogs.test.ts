import { test } from "vitest";
import assert from "node:assert/strict";
import {
  canResetDefaultTitle,
  countColumnRecords,
  validateColumnName,
  validateInlineHeader,
} from "../../src/features/editor/properties.ts";
import type { Column, OutlineNode } from "@indent/shared/domain/outline.d.ts";

const cols: Column[] = [
  { id: "title", name: "需求", width: 155, align: "left" },
  { id: "c1", name: "负责人", width: 155, align: "left" },
  { id: "c2", name: "状态", width: 155, align: "left" },
];

test("标题列与重命名属性列名称校验拦截空值与重名", () => {
  assert.equal(validateColumnName(cols, "title", 0, ""), "列名不能为空");
  assert.equal(validateColumnName(cols, "title", 0, "   "), "列名不能为空");
  assert.equal(
    validateColumnName(cols, "title", 0, "负责人"),
    "已存在同名列「负责人」，请换一个名称",
  );
  assert.equal(validateColumnName(cols, "title", 0, "需求"), "");
  assert.equal(validateColumnName(cols, "title", 0, "名称"), "");

  assert.equal(validateColumnName(cols, "rename", 1, ""), "列名不能为空");
  assert.equal(
    validateColumnName(cols, "rename", 1, "需求"),
    "已存在同名列「需求」，请换一个名称",
  );
  assert.equal(
    validateColumnName(cols, "rename", 1, "状态"),
    "已存在同名列「状态」，请换一个名称",
  );
  assert.equal(validateColumnName(cols, "rename", 1, "负责人"), "");
  assert.equal(validateColumnName(cols, "rename", 1, "执行人"), "");
});

test("添加属性校验允许已有属性列并拦截标题列同名", () => {
  assert.equal(validateColumnName(cols, "add", 0, ""), "属性名不能为空");
  assert.equal(
    validateColumnName(cols, "add", 0, "需求"),
    "不能与标题列「需求」同名，请先修改标题列名",
  );
  assert.equal(validateColumnName(cols, "add", 0, "负责人"), "");
  assert.equal(validateColumnName(cols, "add", 0, "优先级"), "");
});

test("恢复默认标题列名在存在同名属性时拦截", () => {
  assert.equal(canResetDefaultTitle(cols), "");
  assert.equal(
    canResetDefaultTitle([cols[0], { id: "c3", name: "名称" }]),
    "已有属性列叫「名称」，请先将该属性改名后再恢复默认",
  );
});

test("表格表头内联校验拦截空值与重名", () => {
  assert.equal(validateInlineHeader(cols, 0, ""), "列名不能为空");
  assert.equal(validateInlineHeader(cols, 1, "  "), "列名不能为空");
  assert.equal(validateInlineHeader(cols, 0, "负责人"), "与「负责人」列重名");
  assert.equal(validateInlineHeader(cols, 1, "需求"), "与「需求」列重名");
  assert.equal(validateInlineHeader(cols, 1, "负责人"), "");
  assert.equal(validateInlineHeader(cols, 1, "跟进人"), "");
});

test("统计重命名属性列影响的记录条数与示例值", () => {
  const nodes = new Map<string, OutlineNode>([
    [
      "g",
      {
        id: "g",
        p: "home",
        c: ["r1", "r2", "r3"],
        t: "需求表",
      },
    ],
    ["r1", { id: "r1", p: "g", c: ["p1"], t: "条目一" }],
    ["r2", { id: "r2", p: "g", c: [], t: "条目二" }],
    ["r3", { id: "r3", p: "g", c: ["p3"], t: "条目三" }],
    [
      "p1",
      {
        id: "p1",
        p: "r1",
        c: [],
        t: "",
        property: { id: "c1", name: "负责人" },
      },
    ],
    [
      "p3",
      {
        id: "p3",
        p: "r3",
        c: [],
        t: "Donnow",
        property: { id: "c1", name: "负责人" },
      },
    ],
  ]);
  const get = (id: string) => nodes.get(id);
  assert.deepEqual(countColumnRecords(get("g"), cols[1], get), {
    total: 3,
    filled: 2,
    sampleValue: "Donnow",
  });
  assert.deepEqual(
    countColumnRecords(
      { id: "empty", p: "home", c: [], t: "空组" },
      cols[1],
      get,
    ),
    { total: 0, filled: 0, sampleValue: "" },
  );
});
