import { expandTables } from "@indent/shared/domain/node-table.ts";
import { migrate } from "@indent/shared/domain/model.ts";
import { parse } from "../../rendering/markdown.js";
import { dialog, el } from "../../ui/dom.js";
/** @param {import("../../../types/ui.d.ts").DialogState} app */
export function createBackupDialogs(app) {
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
          if (data.version === 3 || data.version === 2)
            await app.replaceRows(data.rows);
          else if (data.root) await app.replaceRows(migrate(data.root));
          else throw Error("不支持的备份格式");
        } else {
          const rows = expandTables(parse(text));
          if (rows.length) {
            app.change("导入", ({ insert }) =>
              insert(app.current, app.here().c.length, rows),
            );
            app.search.clear();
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
    await app.session?.catchUp?.();
    const d = dialog("历史版本与备份");
    el(
      d,
      "p",
      "small",
      "仅保存在此浏览器。清除站点数据会同时删除备份，请定期导出 JSON。",
    );
    el(d, "button", "option", "导出当前完整备份", () => app.exportJSON());
    try {
      const tables = [...app.model.rows.values()].filter(
        (x) => x.kind === "table",
      );
      if (tables.length)
        el(
          d,
          "button",
          "option",
          "备份并升级旧表格（" + tables.length + "）",
          async () => {
            if (
              !confirm(
                "请先升级所有客户端和同步服务。将保存完整备份并转换旧表格，升级后清空内存撤销记录。继续吗？",
              )
            )
              return;
            const hold = dialog("正在备份并核对旧表格");
            hold.oncancel = (e) => e.preventDefault();
            hold.querySelector("button")?.remove();
            try {
              await app.upgradeTables();
              d.close();
              app.message("表格已升级，历史中保留迁移前备份");
            } catch (e) {
              app.message("升级失败：" + e.message);
            } finally {
              hold.close();
            }
          },
        );
      const { keys, history, rev } = await app.db.versions();
      const base = new Map(app.model.rows);
      for (const k of keys.reverse()) {
        const row = el(
          d,
          "div",
          "version",
          typeof k === "string" ? k : "自动备份 · v" + k,
        );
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

  return { importFile, versions };
}
