import { createBackupDialogs } from "../features/backup/dialogs.js";
import { openExportDialog } from "../features/backup/exportDialog.ts";
import { dialog, elHtml, popup } from "../ui/dom.js";

/**
 * @param {import("../../types/ui.d.ts").DialogState} app
 * @param {ReturnType<typeof import("../features/outline/operations.ts").createOperations>} ops
 * @param {ReturnType<typeof import("../features/editor/blocks.ts").createBlocks>} blocks
 */
export function createDialogs(app, ops, blocks) {
  function help() {
    elHtml(
      dialog("编辑帮助"),
      "div",
      "guide",
      `空行输入 / 选择块类型，↑ ↓ 选择，回车确认。<br>子节点输入 字段::值 回车创建属性，属性值开头退格恢复普通文本。<br>父节点菜单可切换「以表格显示 / 以大纲显示」及设置标题列名。<br>⌘ Option T　插入表格，支持 Excel 粘贴<br>行内 $公式$，独立公式输入 $$ 回车<br>输入 &gt; 加空格创建引用，--- 回车插入分割线<br>图片可直接粘贴或通过 /image 选择文件。<br><br>⌘ K　查找，⌘ ＼　切换目录<br>Tab / Shift Tab　调整层级<br>Shift Enter　编辑备注<br>⌘ ⇧ L　切换普通条目和待办，支持多选<br>待办行首退格　转为普通条目<br>⌘ Enter　切换完成状态或退出代码块<br>Shift ↑ ↓ 或 Shift 点击　按节点多选，含子节点<br>⌘ C / X / V　复制、剪切、按缩进粘贴<br>⌘ Z / ⇧ ⌘ Z　撤销、重做<br><br>Markdown 在编辑时显示源码，离开后预览。<br># 到 ### 加空格表示标题，输入 [ ] 加空格创建待办。<br>**粗体**　*斜体*　~~删除~~　==高亮==　\`行内代码\`<br>输入 \`\`\`js 后回车创建代码块。Tab 插入两个空格。<br>Windows / Linux 请使用 Ctrl 代替 ⌘。`,
    );
  }

  const { importFile, versions } = createBackupDialogs(app);
  function workspace(anchor, go) {
    popup(
      app.pop,
      anchor,
      [
        ["home", "回到首页", () => go(app.get("home"))],
        [
          "clock",
          "最近访问",
          () =>
            popup(
              app.pop,
              anchor,
              (app.recent.length ? app.recent : [app.current])
                .map(app.get)
                .filter(Boolean)
                .map((x) => ["clock", x.t || "未命名", () => go(x)]),
            ),
        ],
        ["plus", "导入 Markdown / JSON", importFile],
        [
          "save",
          "导出与预览…",
          () => openExportDialog(app, "home", "markdown"),
        ],
        ["save", "导出完整备份", () => app.exportJSON()],
        ["clock", "历史版本与备份", versions],
        ["cloud", "设备同步", () => app.sync?.panel()],
        ...(app.account
          ? [
              /** @type {["cloud",string,()=>void]} */ ([
                "cloud",
                "账号与设备",
                app.account,
              ]),
            ]
          : []),
        ["note", "编辑帮助", help],
      ],
      [2, 6],
    );
  }
  function menu(x, a, isPage = false) {
    /** @type {[keyof typeof import("../ui/dom.js").paths, string, () => void][]} */
    const opts = [];
    if (!isPage) opts.push(["home", "进入节点", () => app.go(x)]);
    opts.push(
      ["star", x.star ? "取消收藏" : "加入收藏", () => ops.star(x)],
      ["note", x.note ? "编辑备注" : "添加备注", () => ops.openNote(x)],
      [
        "plus",
        "插入内容…",
        () =>
          popup(app.pop, a, [
            ["plus", "插入表格", () => blocks.pickGrid(x.id)],
            ["plus", "插入图片", () => blocks.chooseImage(x.id)],
          ]),
      ],
    );
    if (isPage) {
      opts.push(
        ["bold", "规范中英文空格", () => ops.formatSpacing(x)],
        ["save", "导出与预览…", () => openExportDialog(app, x.id, "markdown")],
        ["undo", "撤销", () => app.restore()],
        ["redo", "重做", () => app.restore(true)],
      );
    } else {
      opts.push(
        [
          "box",
          (x.task ? "转为普通条目" : "转为待办事项") + "　⌘⇧L",
          () => ops.toggleTask(x),
        ],
        ["check", x.done ? "标为未完成" : "标为已完成", () => ops.complete(x)],
        [
          "bold",
          "格式与层级…",
          () => {
            /** @type {typeof opts} */
            const format = [
              [
                "bold",
                x.bold ? "取消加粗" : "加粗",
                () => ops.edit(x, { bold: !x.bold }),
              ],
            ];
            if (ops.canOutdent(x))
              format.push([
                "outdent",
                "减少缩进",
                () => ops.indent(x, true, false),
              ]);
            if (ops.canIndent(x))
              format.push([
                "indent",
                "缩进",
                () => ops.indent(x, false, false),
              ]);
            if (ops.canMoveSibling(x, -1))
              format.push(["up", "上移", () => ops.moveSibling(x, -1, false)]);
            if (ops.canMoveSibling(x, 1))
              format.push([
                "moveDown",
                "下移",
                () => ops.moveSibling(x, 1, false),
              ]);
            if (!x.kind)
              format.push([
                "note",
                x.lang != null ? "转为普通文本" : "转为代码块",
                () => {
                  ops.edit(x, { lang: x.lang != null ? undefined : "" });
                  app.focusNode(app.get(x.id));
                },
              ]);
            else if (x.kind !== "table")
              format.push([
                "note",
                "转为普通文本",
                () => blocks.block(x.id, { t: x.t }, true),
              ]);
            if (x.c.length)
              format.push(
                ["down", "全部展开", () => ops.fold(x, false, true)],
                ["right", "全部折叠", () => ops.fold(x, true, true)],
              );
            popup(app.pop, a, format);
          },
        ],
      );
    }
    if (!x.kind && x.lang == null) {
      opts.push(
        [
          "view",
          x.view?.mode === "table" ? "以大纲显示" : "以表格显示",
          () => blocks.changeView(x),
        ],
        ["note", "设置标题列名", () => blocks.editColumn(x)],
      );
      if (x.view && x.view.columns[0].name !== "名称")
        opts.push(["close", "清除标题列名", () => blocks.clearTitle(x)]);
      if (x.p)
        opts.push(["plus", "添加属性", () => blocks.editColumn(x, 0, true)]);
      if (x.property)
        opts.push(["note", "转为普通条目", () => blocks.restoreProperty(x)]);
    }
    const breaks = isPage ? [3, 4] : [2, 4];
    if (x.p) {
      breaks.push(opts.length);
      opts.push(
        ["copy", "创建副本", () => ops.duplicate(x)],
        ["trash", "删除", () => ops.removeNodes([x.id])],
      );
    }
    /** @type {[keyof typeof import("../ui/dom.js").paths, string, () => void, boolean?][]} */
    const quick = isPage
      ? []
      : [
          [
            "outdent",
            "减少缩进",
            () => ops.indent(x, true, false),
            !ops.canOutdent(x),
          ],
          [
            "indent",
            "缩进",
            () => ops.indent(x, false, false),
            !ops.canIndent(x),
          ],
          [
            "up",
            "上移",
            () => ops.moveSibling(x, -1, false),
            !ops.canMoveSibling(x, -1),
          ],
          [
            "moveDown",
            "下移",
            () => ops.moveSibling(x, 1, false),
            !ops.canMoveSibling(x, 1),
          ],
        ];
    popup(app.pop, a, opts, breaks, quick);
  }
  return { menu, workspace, help, importFile, versions };
}
