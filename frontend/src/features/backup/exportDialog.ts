import type { DialogState } from "../../../types/ui.d.ts";
import {
  buildExport,
  exportPlainText,
  collectExportEntries,
  type ExportFormat,
} from "../../rendering/exportFormats.ts";
import { dialog, download, el } from "../../ui/dom.js";

const FORMATS: { id: ExportFormat; label: string }[] = [
  { id: "markdown", label: "Markdown" },
  { id: "text", label: "纯文本" },
  { id: "html", label: "富文本" },
  { id: "opml", label: "OPML" },
  { id: "ai", label: "AI 上下文" },
  { id: "json", label: "JSON 备份" },
];

export function openExportDialog(
  app: DialogState,
  initialRootId = app.current,
  initialFormat: ExportFormat = "markdown",
) {
  const d = dialog("导出与预览");
  d.classList.add("export-dialog");

  let format: ExportFormat = initialFormat;
  let scope: "page" | "all" = initialRootId === "home" ? "all" : "page";
  const options = {
    includeNotes: true,
    includeDone: true,
    includeFolded: true,
  };

  const tabs = el(d, "div", "export-tabs");
  const tabButtons = new Map<ExportFormat, HTMLButtonElement>();
  for (const item of FORMATS) {
    const b = el(tabs, "button", "export-tab", item.label, () => {
      format = item.id;
      update();
    });
    tabButtons.set(item.id, b);
  }

  const controls = el(d, "div", "export-controls");
  const scopeWrap = el(controls, "div", "export-scope");
  const pageBtn = el(scopeWrap, "button", "scope-btn", "当前页", () => {
    scope = "page";
    update();
  });
  const allBtn = el(scopeWrap, "button", "scope-btn", "整个工作区", () => {
    scope = "all";
    update();
  });

  const checksWrap = el(controls, "div", "export-checks");
  function makeCheck(
    label: string,
    key: keyof typeof options,
  ): HTMLInputElement {
    const wrap = el(checksWrap, "label", "export-check");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = options[key];
    input.onchange = () => {
      options[key] = input.checked;
      update();
    };
    wrap.append(input, label);
    return input;
  }
  makeCheck("含备注", "includeNotes");
  makeCheck("含已完成", "includeDone");
  makeCheck("展开折叠项", "includeFolded");

  const previewWrap = el(d, "div", "export-preview");
  const footer = el(d, "div", "export-footer");
  const stats = el(footer, "span", "export-stats");
  const actions = el(footer, "div", "export-actions");

  let current = buildExport(app.model, initialRootId, format, options);

  function rootId() {
    return format === "json" || scope === "all" ? "home" : initialRootId;
  }

  function update() {
    const isJson = format === "json";
    for (const [id, b] of tabButtons)
      b.classList.toggle("active", id === format);
    controls.classList.toggle("disabled", isJson);
    pageBtn.classList.toggle("active", scope === "page" && !isJson);
    allBtn.classList.toggle("active", scope === "all" || isJson);
    pageBtn.disabled = isJson || initialRootId === "home";
    allBtn.disabled = isJson;
    checksWrap
      .querySelectorAll("input")
      .forEach((input) => (input.disabled = isJson));

    current = buildExport(app.model, rootId(), format, options);
    previewWrap.replaceChildren();
    if (current.previewHtml != null) {
      const rich = el(previewWrap, "div", "export-rich");
      rich.innerHTML = current.previewHtml;
    } else {
      const pre = el(previewWrap, "pre", "export-code", current.content);
      pre.tabIndex = 0;
    }
    stats.textContent = `${current.nodeCount} 个节点 · ${current.content.length} 字符`;
  }

  el(actions, "button", "export-btn", "打印 / PDF", () => {
    d.close();
    window.print();
  });

  el(actions, "button", "export-btn", "复制", async () => {
    try {
      if (
        format === "html" &&
        current.previewHtml &&
        typeof ClipboardItem !== "undefined" &&
        navigator.clipboard.write
      ) {
        const plain = exportPlainText(
          collectExportEntries(app.model, rootId(), options),
          options,
        );
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([current.previewHtml], { type: "text/html" }),
            "text/plain": new Blob([plain], { type: "text/plain" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(current.content);
      }
      app.message("已复制导出内容");
    } catch {
      app.message("无法访问剪贴板");
    }
  });

  el(actions, "button", "export-btn primary", "下载文件", () => {
    const title = app.model.rows.get(rootId())?.t?.slice(0, 50) || "一格大纲";
    const safe = title.replace(/[\\/:*?"<>|]+/g, "-").trim() || "一格大纲";
    download(current.content, safe + current.extension);
    app.message("已开始下载");
  });

  update();
}
