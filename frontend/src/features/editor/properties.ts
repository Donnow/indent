import type { BlockState } from "../../../types/ui.d.ts";
import type {
  Column,
  OutlineNode as N,
} from "@indent/shared/domain/outline.d.ts";
import { make } from "@indent/shared/domain/model.ts";
import {
  asText,
  column,
  field,
  freshView,
  renameColumn,
  bindRecord,
} from "@indent/shared/domain/node-table.ts";
import { dialog, el } from "../../ui/dom.js";

export type ColumnDialogMode = "title" | "rename" | "add";

export function validateColumnName(
  columns: readonly Pick<Column, "id" | "name">[],
  mode: ColumnDialogMode,
  index: number,
  rawName: string,
): string {
  const k = rawName.trim();
  if (!k) return mode === "add" ? "属性名不能为空" : "列名不能为空";
  const conflict = columns.find((c, j) =>
    mode === "add" ? j === 0 && c.name === k : j !== index && c.name === k,
  );
  if (conflict) {
    return mode === "add"
      ? `不能与标题列「${conflict.name}」同名，请先修改标题列名`
      : `已存在同名列「${conflict.name}」，请换一个名称`;
  }
  return "";
}

export function validateInlineHeader(
  columns: readonly Pick<Column, "id" | "name">[],
  index: number,
  rawName: string,
): string {
  const k = rawName.trim();
  if (!k) return "列名不能为空";
  const conflict = columns.find((c, j) => j !== index && c.name === k);
  if (conflict) return `与「${conflict.name}」列重名`;
  return "";
}

export function canResetDefaultTitle(
  columns: readonly Pick<Column, "id" | "name">[],
): string {
  if (columns.some((c, j) => j > 0 && c.name === "名称")) {
    return "已有属性列叫「名称」，请先将该属性改名后再恢复默认";
  }
  return "";
}

export function countColumnRecords(
  owner: N,
  col: Column | undefined,
  get: (id: string) => N,
) {
  let filled = 0;
  let sampleValue = "";
  if (col) {
    for (const id of owner.c) {
      const row = get(id);
      if (!row) continue;
      const hit = field(row, col, get);
      if (hit) {
        filled++;
        if (!sampleValue && hit.t.trim()) sampleValue = hit.t.trim();
      }
    }
  }
  return { total: owner.c.length, filled, sampleValue };
}

function clipSample(text: string, fallback: string) {
  const trimmed = text.trim();
  if (!trimmed) return fallback;
  return trimmed.length > 24 ? trimmed.slice(0, 24) + "…" : trimmed;
}

function sampleRecordTitle(owner: N, get: (id: string) => N) {
  for (const id of owner.c) {
    const t = get(id)?.t?.trim();
    if (t) return clipSample(t, "示例条目");
  }
  return "示例条目";
}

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
    const mode: ColumnDialogMode = property
      ? "add"
      : index
        ? "rename"
        : "title";
    const targetCol = view.columns[index];
    const stats =
      mode === "rename" ? countColumnRecords(owner, targetCol, get) : null;
    const titleSample = mode === "title" ? sampleRecordTitle(owner, get) : "";
    const renameSample = stats ? clipSample(stats.sampleValue, "示例值") : "";

    const titleText =
      mode === "add"
        ? "添加属性"
        : mode === "rename"
          ? "重命名属性列"
          : "设置标题列名";
    const subText =
      mode === "title"
        ? "自定义标题列名后，大纲视图会显示「列名：」前缀；设为默认「名称」则不显示前缀。"
        : mode === "rename"
          ? stats.total === 0
            ? "当前分组暂无记录，修改后将更新列定义。"
            : stats.filled === stats.total
              ? `修改后将同步更新本组 ${stats.filled} 条记录中对应的属性名。`
              : `修改后将同步更新本组 ${stats.filled} / ${stats.total} 条已填写该属性的记录。`
          : "为当前记录填写属性；选择已有列会自动归入对应表格列。";

    const d = dialog(titleText);
    d.classList.add("column-dialog");
    d.replaceChildren();

    const baseId = "col-dlg-" + crypto.randomUUID().slice(0, 8);
    const titleId = baseId + "-title";
    const nameId = baseId + "-name";
    const valId = baseId + "-val";
    const alertId = baseId + "-alert";
    d.setAttribute("aria-labelledby", titleId);

    const shell = el(d, "div", "column-dialog-shell");
    const header = el(shell, "div", "column-dialog-header");
    const headCopy = el(header, "div");
    const heading = el(headCopy, "h3", "", titleText);
    heading.id = titleId;
    el(headCopy, "p", "column-dialog-sub", subText);
    const closeBtn = el(header, "button", "column-dialog-close", "✕", () =>
      d.close(),
    );
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭");

    const body = el(shell, "div", "column-dialog-body");

    const nameField = el(body, "div", "form-field");
    const nameLabel = el(nameField, "label", "form-label");
    nameLabel.htmlFor = nameId;
    el(nameLabel, "span", "", mode === "add" ? "属性名" : "列名称");
    el(
      nameLabel,
      "span",
      "form-meta",
      mode === "title" ? "默认：名称" : `当前共 ${view.columns.length} 列`,
    );
    const nameInput = el(nameField, "input", "form-input");
    nameInput.id = nameId;
    nameInput.type = "text";
    nameInput.autocomplete = "off";
    nameInput.placeholder =
      mode === "add" ? "例如：优先级、截止日期" : "输入新的列名称";
    nameInput.value = mode === "add" ? "" : (targetCol?.name ?? "");

    const existingProps = mode === "add" ? view.columns.slice(1) : [];
    const chipButtons: HTMLButtonElement[] = [];
    if (mode === "add" && existingProps.length) {
      const chips = el(nameField, "div", "form-chips");
      for (const c of existingProps) {
        const chip = el(chips, "button", "form-chip", "+ " + c.name, () => {
          nameInput.value = c.name;
          dirty = true;
          conflictMsg = "";
          fillExistingValue(c.name);
          sync();
          valueInput?.focus();
          valueInput?.select();
        });
        chip.type = "button";
        chip.dataset.name = c.name;
        chipButtons.push(chip);
      }
    }

    let valueInput: HTMLInputElement | null = null;
    if (mode === "add") {
      const valField = el(body, "div", "form-field");
      const valLabel = el(valField, "label", "form-label");
      valLabel.htmlFor = valId;
      el(valLabel, "span", "", "属性值");
      el(valLabel, "span", "form-meta", "留空也可先建列");
      valueInput = el(valField, "input", "form-input");
      valueInput.id = valId;
      valueInput.type = "text";
      valueInput.autocomplete = "off";
      valueInput.placeholder = "输入该项的属性内容";
    }

    const alertBox = el(body, "div", "form-alert");
    alertBox.id = alertId;
    alertBox.setAttribute("role", "alert");
    alertBox.hidden = true;

    const previewBox = el(body, "div", "form-preview");
    el(previewBox, "div", "form-preview-title", "实时效果预览");
    const previewGrid = el(previewBox, "div", "form-preview-grid");

    const footer = el(shell, "div", "column-dialog-footer");
    if (mode === "title" && (targetCol?.name ?? "名称") !== "名称") {
      const resetBtn = el(
        footer,
        "button",
        "form-btn form-btn-link",
        "恢复默认「名称」",
        resetDefault,
      );
      resetBtn.type = "button";
    }
    const actions = el(footer, "div", "column-dialog-actions");
    const cancelBtn = el(
      actions,
      "button",
      "form-btn form-btn-ghost",
      "取消",
      () => d.close(),
    );
    cancelBtn.type = "button";
    const saveBtn = el(
      actions,
      "button",
      "form-btn form-btn-primary",
      "保存",
      apply,
    );
    saveBtn.type = "button";

    let dirty = mode !== "add";
    let conflictMsg = "";
    let composing = false;

    function fillExistingValue(key: string) {
      if (!valueInput) return;
      const existing = x.c
        .map(get)
        .find((child) => child?.property?.name === key);
      if (existing) valueInput.value = existing.t;
    }

    function renderPreview(trimmed: string) {
      previewGrid.replaceChildren();
      const display = trimmed || "（未填写）";
      if (mode === "title") {
        const tableCard = el(previewGrid, "div", "form-preview-card");
        el(tableCard, "div", "form-preview-cap", "表格表头");
        el(tableCard, "strong", "", display);

        const outlineCard = el(previewGrid, "div", "form-preview-card");
        el(outlineCard, "div", "form-preview-cap", "大纲节点");
        const line = el(outlineCard, "div");
        if (trimmed && trimmed !== "名称") {
          el(line, "span", "form-preview-tag", trimmed + "：");
        }
        line.append(titleSample);
      } else if (mode === "rename") {
        const scopeCard = el(previewGrid, "div", "form-preview-card");
        el(scopeCard, "div", "form-preview-cap", "同步范围");
        const line = el(scopeCard, "div");
        if (stats.total === 0) {
          line.append("仅更新列定义");
        } else {
          line.append("更新 ");
          el(line, "strong", "", `${stats.filled} 条记录`);
          if (stats.filled < stats.total)
            line.append(`（共 ${stats.total} 条）`);
        }

        const outlineCard = el(previewGrid, "div", "form-preview-card");
        el(outlineCard, "div", "form-preview-cap", "大纲属性行");
        const propLine = el(outlineCard, "div");
        el(propLine, "span", "form-preview-tag", display + "：");
        propLine.append(renameSample);
      } else {
        const valText = clipSample(valueInput?.value ?? "", "示例值");
        const cellCard = el(previewGrid, "div", "form-preview-card");
        el(cellCard, "div", "form-preview-cap", "表格单元格");
        const cellLine = el(cellCard, "div");
        cellLine.append(display + " = ");
        el(cellLine, "strong", "", valText);

        const outlineCard = el(previewGrid, "div", "form-preview-card");
        el(outlineCard, "div", "form-preview-cap", "大纲子属性");
        const propLine = el(outlineCard, "div");
        el(propLine, "span", "form-preview-tag", display + "：");
        propLine.append(valText);
      }
    }

    function sync() {
      const trimmed = nameInput.value.trim();
      const validationErr = validateColumnName(
        view.columns,
        mode,
        index,
        nameInput.value,
      );
      const visibleErr = conflictMsg || (dirty || trimmed ? validationErr : "");

      nameInput.classList.toggle("is-error", Boolean(visibleErr));
      if (visibleErr) {
        alertBox.textContent = visibleErr;
        alertBox.hidden = false;
        nameInput.setAttribute("aria-invalid", "true");
        nameInput.setAttribute("aria-describedby", alertId);
      } else {
        alertBox.textContent = "";
        alertBox.hidden = true;
        nameInput.removeAttribute("aria-invalid");
        nameInput.removeAttribute("aria-describedby");
      }

      saveBtn.disabled = Boolean(validationErr);
      for (const chip of chipButtons) {
        chip.classList.toggle("active", chip.dataset.name === trimmed);
      }
      renderPreview(trimmed);
    }

    function hasConflict() {
      if (get(owner.id) !== owner || get(x.id) !== x) {
        conflictMsg =
          "节点内容已变化，当前输入的草稿已保留，请复制草稿后重试。";
        sync();
        return true;
      }
      return false;
    }

    function resetDefault() {
      if (hasConflict()) return;
      const err = canResetDefaultTitle(view.columns);
      if (err) {
        conflictMsg = err;
        sync();
        return;
      }
      app.change("清除标题列名", (tx) => {
        if (!owner.view) tx.patch(owner.id, { view });
        renameColumn(tx, get(owner.id), 0, "名称", get);
      });
      app.render();
      d.close();
      app.message("已恢复默认标题列名「名称」");
    }

    function apply() {
      dirty = true;
      conflictMsg = "";
      if (hasConflict()) return;
      const err = validateColumnName(
        view.columns,
        mode,
        index,
        nameInput.value,
      );
      if (err) {
        sync();
        return;
      }
      const k = nameInput.value.trim();
      if (mode === "add") {
        if (!assign(x, k, valueInput?.value ?? "")) return;
      } else if (owner.view && targetCol?.name === k) {
        d.close();
        return;
      } else if (!owner.view && mode === "title" && k === "名称") {
        d.close();
        return;
      } else {
        app.change("修改列名", (tx) => {
          if (!owner.view) tx.patch(owner.id, { view });
          renameColumn(tx, get(owner.id), index, k, get);
        });
        app.render();
      }
      d.close();
    }

    nameInput.addEventListener("input", () => {
      dirty = true;
      conflictMsg = "";
      if (mode === "add") fillExistingValue(nameInput.value.trim());
      sync();
    });
    valueInput?.addEventListener("input", () => {
      conflictMsg = "";
      sync();
    });

    d.addEventListener("compositionstart", () => {
      composing = true;
    });
    d.addEventListener("compositionend", () => {
      composing = false;
    });
    d.addEventListener("cancel", (e) => {
      if (composing) e.preventDefault();
    });
    d.addEventListener("click", (e) => {
      if (e.target === d) d.close();
    });
    d.addEventListener("keydown", (e) => {
      if (composing || e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        d.close();
        return;
      }
      if (e.key === "Enter") {
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        if (valueInput && e.target === nameInput) valueInput.focus();
        else apply();
      }
    });

    sync();
    nameInput.focus();
    if (mode !== "add") nameInput.select();
  }
  return { changeView, restoreProperty, assign, clearTitle, editColumn };
}
