import { migrate } from "../shared/domain/model.ts";
import { markdown, parse } from "./markdown.js";
import { dialog, download, el, elHtml, popup } from "./ui/dom.js";

/**
 * @param {import("../types/ui.d.ts").DialogState} app
 * @param {ReturnType<typeof import("./features/outline/operations.ts").createOperations>} ops
 * @param {ReturnType<typeof import("./features/editor/blocks.ts").createBlocks>} blocks
 */
export function createDialogs(app, ops, blocks) {
  function help() {
    elHtml(
      dialog("编辑帮助"),
      "div",
      "guide",
      `空行输入 / 选择块类型，↑ ↓ 选择，回车确认。<br>⌘ Option T　插入表格，支持 Excel 粘贴<br>行内 $公式$，独立公式输入 $$ 回车<br>输入 &gt; 加空格创建引用，--- 回车插入分割线<br>图片可直接粘贴或通过 /image 选择文件。<br><br>Tab / Shift Tab　调整层级<br>Shift Enter　编辑备注<br>⌘ ⇧ L　切换普通条目和待办，支持多选<br>待办行首退格　转为普通条目<br>⌘ Enter　切换完成状态或退出代码块<br>Shift ↑ ↓ 或 Shift 点击　按节点多选，含子节点<br>⌘ C / X / V　复制、剪切、按缩进粘贴<br>⌘ Z / ⇧ ⌘ Z　撤销、重做<br><br>Markdown 在编辑时显示源码，离开后预览。<br># 到 ### 加空格表示标题，输入 [ ] 加空格创建待办。<br>**粗体**　*斜体*　~~删除~~　==高亮==　\`行内代码\`<br>输入 \`\`\`js 后回车创建代码块。Tab 插入两个空格。<br>Windows / Linux 请使用 Ctrl 代替 ⌘。`,
    );
  }

  function importFile() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".md,.txt,.json";
    input.onchange = async () => {
      try {
        const file = input.files[0],
          text = await file.text();
        if (/\.json$/i.test(file.name)) {
          const data = JSON.parse(text);
          if (data.version === 2) await app.replaceRows(data.rows);
          else if (data.root) await app.replaceRows(migrate(data.root));
          else throw Error("不支持的备份格式");
        } else {
          const rows = parse(text);
          if (rows.length) {
            app.change("导入", ({ insert }) =>
              insert(app.current, app.here().c.length, rows),
            );
            app.q = "";
            app.render();
            app.focusNode(rows[0]);
          }
        }
      } catch (err) {
        app.message("导入失败：" + err.message);
      }
    };
    input.click();
  }

  async function versions() {
    if (app.failure) {
      app.exportJSON();
      return;
    }
    const d = dialog("历史版本与备份");
    el(
      d,
      "p",
      "small",
      "仅保存在此浏览器。清除站点数据会同时删除备份，请定期导出 JSON。",
    );
    el(d, "button", "option", "导出当前完整备份", () => app.exportJSON());
    try {
      const { keys, history, rev } = await app.db.versions();
      const base = new Map(app.model.rows);
      for (const k of keys.reverse()) {
        const row = el(d, "div", "version", "自动备份 · v" + k);
        el(row, "button", "", "导出", async () =>
          app.exportJSON((await app.db.read("backup", k)).rows),
        );
        el(row, "button", "", "恢复", async () => {
          try {
            await app.replaceRows((await app.db.read("backup", k)).rows);
            d.close();
          } catch (err) {
            d.close();
            app.message(err.message);
          }
        });
      }
      for (let i = history.length - 1; i >= 0; i--) {
        const h = history[i];
        el(
          d,
          "button",
          "option",
          new Date(h.time).toLocaleString() +
            " · " +
            h.label +
            " 前  v" +
            (rev - history.length + i),
          async () => {
            const rows = new Map(base);
            for (let j = history.length - 1; j >= i; j--)
              for (const [id, x] of history[j].before)
                if (x) rows.set(id, x);
                else rows.delete(id);
            try {
              await app.replaceRows([...rows.values()]);
            } catch (err) {
              app.message(err.message);
            }
            d.close();
          },
        );
      }
    } catch (err) {
      el(d, "p", "", "历史不可用：" + err.message);
    }
  }

  function menu(x, a, isPage = false) {
    /** @type {[keyof typeof import("./ui/dom.js").paths, string, () => void][]} */
    const opts = [];
    if (!isPage)
      opts.push(
        ["home", "进入节点", () => app.go(x)],
        ["check", x.done ? "标为未完成" : "标为已完成", () => ops.complete(x)],
        [
          "box",
          (x.task ? "转为普通条目" : "转为待办事项") + "　⌘⇧L",
          () => ops.toggleTask(x),
        ],
        [
          "bold",
          x.bold ? "取消加粗" : "加粗",
          () => ops.edit(x, { bold: !x.bold }),
        ],
        [
          "note",
          "代码块 / 普通文本",
          () => {
            ops.edit(x, { lang: x.lang != null ? undefined : "" });
            app.focusNode(app.get(x.id));
          },
        ],
      );
    opts.push(
      ["note", x.note ? "编辑备注" : "添加备注", () => ops.openNote(x)],
      ["star", x.star ? "取消收藏" : "收藏", () => ops.star(x)],
      ["down", "全部展开", () => ops.fold(x, false, true)],
      ["right", "全部折叠", () => ops.fold(x, true, true)],
    );
    if (isPage)
      opts.push(
        ["left", "撤销", () => app.restore()],
        ["right", "重做", () => app.restore(true)],
        [
          "bold",
          app.md ? "关闭 Markdown" : "开启 Markdown",
          () => {
            app.md = !app.md;
            app.render();
          },
        ],
        [
          "save",
          "导出 Markdown",
          () =>
            download(
              markdown(app.model.walk(x.id)),
              (x.t.slice(0, 50) || "大纲") + ".md",
            ),
        ],
        ["save", "导出完整备份", () => app.exportJSON()],
        ["plus", "导入 Markdown / JSON", importFile],
        ["clock", "历史版本与备份", versions],
        ["save", "设备同步", () => app.sync?.panel()],
        ["note", "编辑帮助", help],
      );
    if (x.p)
      opts.push(
        ["copy", "创建副本", () => ops.duplicate(x)],
        ["trash", "删除", () => ops.removeNodes([x.id])],
      );
    if (x.kind) {
      const idx = opts.findIndex((o) => o[1] === "代码块 / 普通文本");
      if (idx >= 0) opts.splice(idx, 1);
      if (x.kind !== "table")
        opts.splice(1, 0, [
          "note",
          "转为普通文本",
          () => blocks.block(x.id, { t: x.t }, true),
        ]);
    }
    opts.unshift(
      ["plus", "插入表格", () => blocks.pickGrid(x.id)],
      ["plus", "插入图片", () => blocks.chooseImage(x.id)],
    );
    popup(app.pop, a, opts);
  }

  return { menu, help, importFile, versions };
}
