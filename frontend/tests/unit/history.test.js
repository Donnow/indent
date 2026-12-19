import assert from "node:assert/strict";
import { test } from "vitest";
import { Outline } from "@indent/shared/domain/model.ts";
import { createHistory } from "../../src/document/history.ts";

function fixture() {
  let time = 0;
  const history = createHistory(() => time);
  const model = new Outline([{ id: "home", p: null, c: [], t: "" }]);
  function type(t, ms = 1) {
    time += ms;
    const changes = model.change(({ patch }) => patch("home", { t }));
    history.record({ group: "home:t", changes });
    return changes;
  }
  return { history, model, type, value: () => model.rows.get("home").t };
}

test("连续输入共用撤销记录，待保存的前一笔变更保持独立", () => {
  const { history, model, type, value } = fixture();
  const first = type("甲");
  type("甲乙");
  assert.equal(first[0][2].t, "甲");
  history.restore(model);
  assert.equal(value(), "");
  history.restore(model, true);
  assert.equal(value(), "甲乙");
});

test("切换焦点和超时拆开撤销组，新编辑和远端更新清理过期历史", () => {
  const { history, model, type, value } = fixture();
  type("甲");
  history.endGroup();
  type("乙");
  type("丙", 800);
  history.restore(model);
  assert.equal(value(), "乙");
  history.restore(model);
  assert.equal(value(), "甲");
  type("丁");
  assert.equal(history.restore(model, true), undefined);
  history.restore(model);
  history.clear();
  assert.equal(history.restore(model), undefined);
  assert.equal(history.restore(model, true), undefined);
});
