import { cloud } from "../../infrastructure/account.ts";
import { dialog, el } from "../../ui/dom.js";
import type { OutlineNode, SyncLink } from "@indent/shared/domain/outline.d.ts";
type Action = () => Promise<boolean | void> | void;
type Conflict = {
  local: OutlineNode | null;
  remote: OutlineNode | null;
  fields: string[];
};
interface Panel {
  link: SyncLink | null;
  locked: boolean;
  state: string;
  error: string;
  problem?: {
    plan: {
      structural: boolean;
      conflicts: Conflict[];
      remote: Map<string, OutlineNode>;
    };
  };
  pending(): Promise<number>;
  connect(url: string, secret: string): Promise<boolean>;
  resolve(choice: "local" | "remote" | "both"): Promise<boolean | void>;
  disconnect(): Promise<void>;
  exportJSON(rows?: OutlineNode[]): void;
  runAction(action: Action): Promise<boolean>;
}
export function showSyncPanel({
  link,
  locked,
  state,
  error,
  problem,
  pending,
  connect,
  resolve,
  disconnect,
  exportJSON,
  runAction,
}: Panel) {
  const d = dialog("设备同步"),
    description = el(d, "p", "small");
  const hint = el(d, "p", "error");
  hint.textContent = error;
  function button(name: string, fn: Action) {
    return el(d, "button", "option", name, async () => {
      try {
        if (await runAction(fn)) d.close();
      } catch (err) {
        hint.textContent = err.message;
      }
    });
  }
  if (cloud && (!link || locked)) {
    description.textContent = link
      ? "登录已过期，待同步内容保留在本机。"
      : "首次同步前会确认上传或下载方向，并保留本机备份。";
    if (link) button("重新登录", () => location.reload());
    else button("连接我的云端笔记", () => connect("/api/sync", ""));
  } else if (!link || locked) {
    description.textContent =
      "个人同步 · 使用自己的服务。密钥仅保留在此标签页会话中。新设备首次加入会先备份，再下载整个远端大纲。";
    const url = el(d, "input", "sync-input");
    url.value =
      link?.url ||
      (location.hostname === "127.0.0.1"
        ? "http://127.0.0.1:58242/api/sync"
        : "/api/sync");
    url.readOnly = !!link;
    url.setAttribute("aria-label", "同步地址");
    const secret = el(d, "input", "sync-input");
    secret.type = "password";
    secret.placeholder = "服务密钥";
    secret.autocomplete = "off";
    button("验证并连接", () => connect(url.value, secret.value.trim()));
  } else {
    description.textContent =
      state +
      " · 远端版本 " +
      link.cursor +
      " · 本机 " +
      link.device.slice(0, 8);
    pending()
      .then((s) => (description.textContent += " · " + s + " 个待确认节点"))
      .catch(() => {});
    if (problem) {
      el(
        d,
        "p",
        "",
        "检测到不同版本。" +
          (problem.plan.structural
            ? "树结构或删除冲突，需要整库选择。"
            : "选择仅影响冲突字段。") +
          "可先分别导出两份 JSON。",
      );
      for (const item of problem.plan.conflicts.slice(0, 20)) {
        const p = el(d, "pre", "conflict");
        p.textContent =
          "本地　" +
          summary(item.local, item.fields) +
          "\n远端　" +
          summary(item.remote, item.fields);
      }
      el(d, "button", "option", "导出远端版本", () =>
        exportJSON([...problem.plan.remote.values()]),
      );
      if (
        !problem.plan.structural &&
        problem.plan.conflicts.every(
          (item) =>
            item.fields.every((k) =>
              ["t", "note", "table", "image", "property"].includes(k),
            ) ||
            ("kind" in item &&
              ["text", "table", "property", "delete_edit", "field"].includes(
                String(item.kind),
              )),
        )
      )
        button("两个版本都保留", () => resolve("both"));
      button("采用本地版本", () => resolve("local"));
      button("采用远端版本", () => resolve("remote"));
    } else button("立即同步", () => {});
  }
  el(d, "button", "option", "导出本地版本", () => exportJSON());
  if (link)
    button("断开同步，保留本地笔记", async () => {
      if (
        !confirm(
          "将清除待发送队列和连接信息。重新加入时以远端为准，建议先导出本地 JSON。继续吗？",
        )
      )
        return false;
      await disconnect();
    });
}
function summary(x: OutlineNode, fields: string[]) {
  if (!x) return "已删除";
  return (
    x.t +
    " " +
    fields
      .filter((k) => k !== "t" && k !== "image")
      .map((k) => JSON.stringify(Reflect.get(x, k)))
      .join(" ")
  ).slice(0, 350);
}
