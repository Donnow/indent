import type { OutlineNode } from "@indent/shared/domain/outline.d.ts";
import {
  accountRequest,
  testAiConnection,
  type Account,
  type AiConnectionResult,
} from "../infrastructure/account.ts";
import { el } from "../ui/dom.js";

export type McpClient = "antigravity" | "claude" | "cursor";
export type McpTransport = "http" | "stdio";

export interface FreshGrant {
  id: string;
  label: string;
  root: string;
  scope: string;
  token: string;
  masked: boolean;
  client: McpClient;
  transport: McpTransport;
  testing: boolean;
  testOutput: AiConnectionResult | null;
}

export interface AiAuthState {
  fresh: FreshGrant | null;
  newLabel: string;
  newDays: number;
}

export function createAiAuthState(): AiAuthState {
  return {
    fresh: null,
    newLabel: "",
    newDays: 30,
  };
}

export function maskToken(token: string): string {
  const prefix = token.slice(0, Math.min(8, token.length));
  return prefix + "••••••••••••••••••••••••••••";
}

export function buildMcpSnippet(opts: {
  origin: string;
  token: string;
  client: McpClient;
  transport: McpTransport;
}): string {
  const base = opts.origin.replace(/\/+$/, "");
  const url = `${base}/api/ai`;
  if (opts.transport === "http") {
    if (opts.client === "claude") {
      return JSON.stringify(
        {
          mcpServers: {
            "indent-notes": {
              type: "streamable-http",
              url,
              headers: {
                Authorization: `Bearer ${opts.token}`,
              },
            },
          },
        },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        mcpServers: {
          indent: {
            url,
            headers: {
              Authorization: `Bearer ${opts.token}`,
            },
          },
        },
      },
      null,
      2,
    );
  }

  return JSON.stringify(
    {
      mcpServers: {
        indent: {
          command: "node",
          args: ["<indent项目目录>/backend/src/node/mcp.ts"],
          env: {
            INDENT_AI_URL: url,
            INDENT_AI_TOKEN: opts.token,
          },
        },
      },
    },
    null,
    2,
  );
}

export function formatScopePath(
  get: (id: string) => OutlineNode | undefined,
  rootId: string,
): string {
  if (!get(rootId)) return "节点不可用";
  const parts: string[] = [];
  const visited = new Set<string>();
  for (
    let cur: OutlineNode | undefined = get(rootId);
    cur && !visited.has(cur.id);
    cur = cur.p ? get(cur.p) : undefined
  ) {
    visited.add(cur.id);
    parts.unshift(cur.t || "未命名");
  }
  return parts.join(" › ");
}

export function formatGrantDate(expires: number): string {
  const date = new Date(expires);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatGrantLastUsed(
  used: number | null,
  now = Date.now(),
): string {
  if (!used) return "从未连接";
  const diff = Math.max(0, now - used);
  if (diff < 60000) return "刚刚访问";
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前访问`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前访问`;
  return `${new Date(used).toLocaleString()} 访问`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below when clipboard API is unavailable or blocked.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

export interface AiAuthContext {
  me: Account;
  state: AiAuthState;
  currentId: string;
  get: (id: string) => OutlineNode | undefined;
  notify: (text: string) => void;
  refresh: () => Promise<void>;
  runBusy: (fn: () => Promise<unknown>) => Promise<void>;
  repaint: () => void;
}

const CLIENT_TABS: [McpClient, string][] = [
  ["antigravity", "Antigravity"],
  ["claude", "Claude Desktop"],
  ["cursor", "Cursor"],
];

const PRESET_NAMES = ["Antigravity", "Claude Desktop", "Cursor"];

export function renderAiAuthSection(
  container: HTMLElement,
  ctx: AiAuthContext,
) {
  const { me, state } = ctx;
  const section = el(container, "section", "ai-section");

  const head = el(section, "div", "ai-head");
  const headText = el(head, "div", "");
  el(headText, "h4", "ai-title", "AI 只读授权（MCP）");
  el(
    headText,
    "p",
    "ai-sub",
    "令牌仅在签发时展示一次，服务端仅保存摘要，不记录正文日志",
  );
  el(head, "span", "ai-pill-ro", "仅只读 · 子树隔离");

  if (state.fresh) {
    renderFreshCard(section, state.fresh, ctx);
  }

  renderGrantList(section, me, ctx);
  renderCreateCard(section, me, ctx);
}

function renderFreshCard(
  parent: HTMLElement,
  fresh: FreshGrant,
  ctx: AiAuthContext,
) {
  const card = el(parent, "section", "ai-card ai-card-fresh");
  const top = el(card, "div", "ai-section-title ai-section-title-accent");
  el(top, "span", "", `新签发令牌 · ${fresh.label}（仅展示一次）`);
  const dismiss = el(
    top,
    "button",
    "ai-btn ai-btn-sm",
    "我已保存，收起",
    () => {
      ctx.state.fresh = null;
      ctx.repaint();
    },
  );
  dismiss.type = "button";

  const scopeLine = el(card, "p", "ai-fresh-scope");
  scopeLine.append("授权范围：");
  el(scopeLine, "strong", "", fresh.scope);
  scopeLine.append("（含备注、折叠项与未来新增子项，仅只读）");

  const tokenRow = el(card, "div", "ai-token-row");
  const tokenBox = el(
    tokenRow,
    "div",
    "ai-token-box",
    fresh.masked ? maskToken(fresh.token) : fresh.token,
  );
  tokenBox.setAttribute("data-testid", "ai-fresh-token");
  const toggleBtn = el(
    tokenRow,
    "button",
    "ai-btn ai-btn-sm",
    fresh.masked ? "显示" : "隐藏",
    () => {
      fresh.masked = !fresh.masked;
      ctx.repaint();
    },
  );
  toggleBtn.type = "button";

  const copyTokenBtn = el(
    tokenRow,
    "button",
    "ai-btn ai-btn-primary ai-btn-sm",
    "一键复制令牌",
    async () => {
      const ok = await copyText(fresh.token);
      ctx.notify(ok ? "已复制令牌到剪贴板" : "复制失败，请手动选中复制");
    },
  );
  copyTokenBtn.type = "button";

  const snippetBar = el(card, "div", "ai-snippet-bar");
  const tabs = el(snippetBar, "div", "ai-tabs");
  for (const [id, name] of CLIENT_TABS) {
    const tab = el(
      tabs,
      "button",
      "ai-tab" + (fresh.client === id ? " active" : ""),
      name,
      () => {
        fresh.client = id;
        ctx.repaint();
      },
    );
    tab.type = "button";
  }

  const controls = el(snippetBar, "div", "ai-snippet-controls");
  const transport = el(controls, "select", "ai-input ai-select-sm");
  transport.setAttribute("aria-label", "MCP 传输方式");
  const httpOpt = el(transport, "option", "", "Streamable HTTP 直连");
  httpOpt.value = "http";
  const stdioOpt = el(transport, "option", "", "本机 stdio 桥接");
  stdioOpt.value = "stdio";
  transport.value = fresh.transport;
  transport.onchange = () => {
    fresh.transport = transport.value === "stdio" ? "stdio" : "http";
    ctx.repaint();
  };

  const realSnippet = buildMcpSnippet({
    origin: location.origin,
    token: fresh.token,
    client: fresh.client,
    transport: fresh.transport,
  });
  const displaySnippet = fresh.masked
    ? buildMcpSnippet({
        origin: location.origin,
        token: maskToken(fresh.token),
        client: fresh.client,
        transport: fresh.transport,
      })
    : realSnippet;

  const copySnippetBtn = el(
    controls,
    "button",
    "ai-btn ai-btn-sm",
    "复制配置",
    async () => {
      const ok = await copyText(realSnippet);
      ctx.notify(ok ? "已复制客户端 MCP 配置片段" : "复制失败，请手动复制配置");
    },
  );
  copySnippetBtn.type = "button";

  el(card, "pre", "ai-code-snippet", displaySnippet);

  const testBar = el(card, "div", "ai-test-bar");
  el(
    testBar,
    "span",
    "ai-test-hint",
    "直接向 /api/ai 发起只读握手与范围连通诊断",
  );
  const testBtn = el(
    testBar,
    "button",
    "ai-btn ai-btn-sm",
    fresh.testing ? "测试中…" : "测试连接",
    async () => {
      if (fresh.testing) return;
      fresh.testing = true;
      ctx.repaint();
      try {
        fresh.testOutput = await testAiConnection(fresh.token);
      } finally {
        fresh.testing = false;
        ctx.repaint();
      }
    },
  );
  testBtn.type = "button";
  testBtn.disabled = fresh.testing;

  if (fresh.testOutput) {
    const res = el(
      card,
      "div",
      "ai-test-result " + (fresh.testOutput.ok ? "ok" : "err"),
      fresh.testOutput.text,
    );
    res.setAttribute("role", "status");
  }
}

function renderGrantList(parent: HTMLElement, me: Account, ctx: AiAuthContext) {
  const block = el(parent, "div", "ai-block");
  const title = el(block, "div", "ai-section-title");
  el(title, "span", "", `已签发授权（${me.grants.length}）`);

  if (!me.grants.length) {
    el(block, "p", "small ai-empty", "暂无已签发的 AI 只读授权。");
    return;
  }

  const list = el(block, "div", "ai-grant-list");
  for (const grant of me.grants) {
    const row = el(list, "div", "ai-grant-row");
    const info = el(row, "div", "ai-grant-info");
    const nameRow = el(info, "div", "ai-grant-name");
    el(nameRow, "span", "ai-status-dot" + (grant.used ? "" : " idle"));
    el(nameRow, "span", "", grant.label);

    const meta = el(info, "div", "ai-grant-meta");
    el(meta, "span", "", `范围：${formatScopePath(ctx.get, grant.root)}`);
    el(meta, "span", "", `到期：${formatGrantDate(grant.expires)}`);
    el(meta, "span", "", `状态：${formatGrantLastUsed(grant.used)}`);

    const actions = el(row, "div", "ai-grant-actions");
    const renameBtn = el(
      actions,
      "button",
      "ai-btn ai-btn-sm",
      "重命名",
      () => {
        void ctx.runBusy(async () => {
          const next = prompt("重命名该 AI 授权：", grant.label);
          if (next === null) return;
          const trimmed = next.trim();
          if (!trimmed) throw Error("应用名称不能为空");
          if (trimmed.length > 64) throw Error("应用名称不能超过 64 个字符");
          await accountRequest("rename_grant", {
            id: grant.id,
            label: trimmed,
          });
          if (ctx.state.fresh?.id === grant.id) {
            ctx.state.fresh.label = trimmed;
          }
          ctx.notify("已更新授权名称");
          await ctx.refresh();
        });
      },
    );
    renameBtn.type = "button";

    if (me.aiEnabled) {
      const renewBtn = el(
        actions,
        "button",
        "ai-btn ai-btn-sm",
        "续期 +30天",
        () => {
          void ctx.runBusy(async () => {
            await accountRequest("renew_grant", { id: grant.id, days: 30 });
            ctx.notify(`已为「${grant.label}」续期`);
            await ctx.refresh();
          });
        },
      );
      renewBtn.type = "button";
    }

    const revokeBtn = el(
      actions,
      "button",
      "ai-btn ai-btn-sm ai-btn-danger",
      "撤销",
      () => {
        void ctx.runBusy(async () => {
          if (!confirm(`确认撤销「${grant.label}」？撤销后该令牌立即失效。`))
            return;
          await accountRequest("remove", { id: grant.id });
          ctx.notify("授权已撤销");
          await ctx.refresh();
        });
      },
    );
    revokeBtn.type = "button";
  }
}

function renderCreateCard(
  parent: HTMLElement,
  me: Account,
  ctx: AiAuthContext,
) {
  const card = el(parent, "section", "ai-card ai-card-subtle");
  const title = el(card, "div", "ai-section-title");
  el(title, "span", "", "新建只读授权");

  if (!me.aiEnabled) {
    el(card, "p", "small ai-empty", "云端 AI 入口未启用。");
    return;
  }
  if (ctx.currentId === "home") {
    el(
      card,
      "p",
      "small ai-empty",
      "进入要授权的子页面后再打开账号设置（首页不可直接授权）。",
    );
    return;
  }

  const root = ctx.currentId;
  const scopePath = formatScopePath(ctx.get, root);

  const banner = el(card, "div", "ai-scope-banner");
  const scopeSpan = el(banner, "span", "");
  scopeSpan.append("授权子树：");
  el(scopeSpan, "code", "", scopePath);
  scopeSpan.append("（当前页面及全部子项）");
  el(banner, "span", "ai-scope-tag", "仅只读");

  const grid = el(card, "div", "ai-form-grid");
  const left = el(grid, "div", "");
  const labelInput = el(left, "input", "ai-input");
  labelInput.placeholder = "为该连接命名（如 Antigravity 办公室 Mac）";
  labelInput.maxLength = 64;
  labelInput.value = ctx.state.newLabel;
  labelInput.oninput = () => {
    ctx.state.newLabel = labelInput.value;
  };

  const chips = el(left, "div", "ai-chips");
  for (const preset of PRESET_NAMES) {
    const chip = el(chips, "button", "ai-chip", preset, () => {
      ctx.state.newLabel = preset;
      labelInput.value = preset;
      labelInput.focus();
    });
    chip.type = "button";
  }

  const right = el(grid, "div", "ai-form-actions");
  const duration = el(right, "select", "ai-input ai-days-select");
  duration.setAttribute("aria-label", "授权有效期");
  for (const days of [7, 30, 90]) {
    const opt = el(duration, "option", "", `${days} 天`);
    opt.value = String(days);
  }
  duration.value = String(ctx.state.newDays);
  duration.onchange = () => {
    ctx.state.newDays = Number(duration.value) || 30;
  };

  const issueBtn = el(
    right,
    "button",
    "ai-btn ai-btn-primary ai-issue-btn",
    "签发令牌",
    () => {
      void ctx.runBusy(async () => {
        const label = labelInput.value.trim();
        if (!label) {
          labelInput.focus();
          throw Error("请填写应用名称");
        }
        if (
          !confirm("此授权包含该分支的备注、折叠内容和未来新增的子项。继续吗？")
        )
          return;
        const days = Number(duration.value) || 30;
        const issued = await accountRequest<{
          id?: string;
          token: string;
          expires?: number;
        }>("grant", {
          root,
          label,
          days,
        });
        ctx.state.fresh = {
          id: issued.id || "",
          label,
          root,
          scope: scopePath,
          token: issued.token,
          masked: false,
          client: "antigravity",
          transport: "http",
          testing: false,
          testOutput: null,
        };
        ctx.state.newLabel = "";
        ctx.notify(`已签发「${label}」只读令牌`);
        await ctx.refresh();
      });
    },
  );
  issueBtn.type = "button";
}
