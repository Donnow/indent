import type {
  ConflictChoice,
  RebaseConflict,
} from "@indent/shared/domain/rebase.ts";
import type { StoredNode } from "@indent/shared/domain/outline.d.ts";
import { dialog, el } from "./dom.js";

export interface ConflictDialogOptions {
  title: string;
  sourceLabel: string;
  conflicts: RebaseConflict[];
  structural: boolean;
  exportLocal(): void;
  exportRemote(): void;
  resolve(choice: ConflictChoice): Promise<boolean | void>;
}

function summarize(node: StoredNode | null, field?: string): string {
  if (!node) return "已删除";
  const parts = [node.t || "（空）"];
  if (field && field !== "t" && field !== "image") {
    const val = Reflect.get(node, field);
    if (val !== undefined) parts.push(`${field}: ${JSON.stringify(val)}`);
  } else if (node.note) {
    parts.push("备注：" + node.note);
  }
  return parts.join(" · ").slice(0, 320);
}

/**
 * Shared conflict comparison & resolution dialog used for both same-machine
 * multi-window conflicts and cloud-sync conflicts. Closing or cancelling keeps
 * both versions untouched.
 */
export function showConflictDialog(options: ConflictDialogOptions) {
  const d = dialog(options.title);
  d.classList.add("conflict-dialog");
  el(
    d,
    "p",
    "small",
    `检测到与${options.sourceLabel}存在无法自动合并的修改（共 ${options.conflicts.length} 项）。取消后双方内容均保留；提交前会再次核对最新版本。`,
  );
  const hint = el(d, "p", "error");

  for (const item of options.conflicts.slice(0, 20)) {
    const box = el(d, "pre", "conflict");
    box.textContent = `[${item.reason}]\n本窗: ${summarize(item.local, item.field)}\n${options.sourceLabel}: ${summarize(item.remote, item.field)}`;
  }

  let busy = false;
  function actionButton(label: string, fn: () => Promise<boolean | void>) {
    el(d, "button", "option", label, async () => {
      if (busy) return;
      busy = true;
      hint.textContent = "";
      try {
        if ((await fn()) !== false) d.close();
      } catch (err) {
        hint.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        busy = false;
      }
    });
  }

  if (!options.structural) {
    actionButton("两个版本都保留", () => options.resolve("both"));
  }
  actionButton("采用本窗版本", () => options.resolve("local"));
  actionButton(`采用${options.sourceLabel}版本`, () =>
    options.resolve("remote"),
  );
  el(d, "button", "option", "导出本窗内容（JSON）", () =>
    options.exportLocal(),
  );
  el(d, "button", "option", `导出${options.sourceLabel}版本（JSON）`, () =>
    options.exportRemote(),
  );
  return d;
}
