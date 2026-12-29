import type { BlockState } from "../../../types/ui.d.ts";
import type { OutlineNode as N } from "@indent/shared/domain/outline.d.ts";
import { make } from "@indent/shared/domain/model.ts";
import {
  asText,
  column,
  freshView,
  renameColumn,
  bindRecord,
} from "@indent/shared/domain/node-table.ts";
import { dialog, el } from "../../ui/dom.js";
export function propertyTools(app: BlockState) {
  const { get } = app;
  function changeView(x: N) {
    const table = x.view?.mode !== "table";
    app.change("切换显示方式", (tx) => {
      if (table) for (const id of x.c) bindRecord(get(id), x, get, tx);
      const view = get(x.id).view ?? freshView();
      tx.patch(x.id, {
        view: { ...view, mode: table ? "table" : "outline" },
        fold: false,
      });
    });
    app.render();
  }
  function restoreProperty(x: N) {
    const t = asText(x);
    app.change("解除属性", (tx) => tx.patch(x.id, { property: undefined, t }));
    app.render();
    app.focusNode(get(x.id), "t", t.length - x.t.length);
  }
  function assign(row: N, name: string, value: string, source?: N) {
    const group = get(row.p);
    if (!group) return false;
    const view = group.view ?? freshView();
    const c = view.columns.find((c) => c.name === name) ?? column(name);
    const existing = row.c.map(get).find((x) => x.property?.name === name);
    if (
      !name ||
      c.id === "title" ||
      (existing && source && existing.id !== source.id)
    ) {
      app.message(
        c.id === "title"
          ? "与标题列同名，请先修改标题列名"
          : "请填写未重复的属性名，原文已保留",
      );
      return false;
    }
    const target = source || existing || make();
    app.change("填写属性", (tx) => {
      if (!view.columns.includes(c))
        tx.patch(group.id, {
          view: { ...view, columns: [...view.columns, c] },
        });
      if (!source && !existing) tx.insert(row.id, row.c.length, [target]);
      tx.patch(target.id, { property: { name, id: c.id }, t: value });
      if (row.fold) tx.patch(row.id, { fold: false });
    });
    app.render();
    app.focusNode(get(target.id));
    return true;
  }
  function clearTitle(x: N) {
    if (x.view.columns.some((c, i) => i && c.name === "名称"))
      return app.message("请先将同名属性「名称」改名");
    app.change("清除标题列名", (tx) => renameColumn(tx, x, 0, "名称", get));
    app.render();
  }
  function editColumn(x: N, index = 0, property = false) {
    const owner = property ? get(x.p) : x;
    if (!owner) return;
    const view = owner.view ?? freshView();
    const d = dialog(
      property ? "添加属性" : index ? "重命名属性" : "设置标题列名",
    );
    const name = el(d, "input", "field");
    name.placeholder = property ? "属性名称" : "列名";
    name.value = property ? "" : (view.columns[index]?.name ?? "");
    const value = property ? el(d, "input", "field") : null;
    if (value) {
      value.placeholder = "属性值";
      const options = el(d, "datalist");
      options.id = "keys-" + crypto.randomUUID();
      name.setAttribute("list", options.id);
      for (const c of view.columns.slice(1))
        el(options, "option").value = c.name;
      name.oninput = () => {
        const a = x.c
          .map(get)
          .find((a) => a.property?.name === name.value.trim());
        if (a) value.value = a.t;
      };
    }
    const err = el(d, "p", "small");
    function apply() {
      if (get(owner.id) !== owner || get(x.id) !== x) {
        err.textContent = "内容已变化，请复制草稿后重试";
        return;
      }
      const k = name.value.trim();
      if (
        !k ||
        view.columns.some(
          (c, j) => c.name === k && (property ? !j : j !== index),
        )
      ) {
        err.textContent = "列名不能为空或与其他列重复";
        return;
      }
      if (property) {
        if (!assign(x, k, value.value)) return;
      } else {
        app.change("修改列名", (tx) => {
          if (!owner.view) tx.patch(owner.id, { view });
          renameColumn(tx, get(owner.id), index, k, get);
        });
        app.render();
      }
      d.close();
    }
    el(d, "button", "option", "保存", apply);
    d.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        if (value && e.target === name) value.focus();
        else apply();
      }
    };
    name.select();
  }
  return { changeView, restoreProperty, assign, clearTitle, editColumn };
}
