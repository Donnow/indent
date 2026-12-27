import {
  accountRequest,
  accountId,
  dbName,
  prefKey,
  allowOffline,
  forgetOffline,
  offlineKey,
  acceptAccount,
  trustedOffline,
} from "../infrastructure/account.ts";
import { editPassword, userPanel } from "./users.ts";
import { dialog, el } from "../ui/dom.js";
import type { AppState } from "../../types/ui.d.ts";
type AccountState = Pick<
  AppState,
  | "session"
  | "db"
  | "sync"
  | "current"
  | "get"
  | "here"
  | "failure"
  | "pending"
  | "ime"
  | "exportJSON"
>;
const lockKey = "indent-locked";
function loginScreen() {
  document.querySelector("aside").classList.add("off");
  document.body.classList.add("account-entry");
  document.title = "登录 · 一格";
  const main = document.querySelector("article");
  main.replaceChildren();
  const box = el(main, "section", "account-gate");
  el(box, "h1", "", "一格 · Indent");
  const hint = el(
    box,
    "p",
    "small",
    navigator.onLine
      ? "登录你的私人笔记"
      : "此设备未开启离线访问，或授权已到期。请联网登录。",
  );
  hint.setAttribute("role", "status");
  const form = el(box, "form", "account-form");
  form.method = "post";
  const username = el(el(form, "label", "", "用户名"), "input", "sync-input");
  username.type = "text";
  username.name = "username";
  username.autocomplete = "username";
  username.required = true;
  username.maxLength = 32;
  username.autocapitalize = "none";
  username.spellcheck = false;
  const input = el(el(form, "label", "", "密码"), "input", "sync-input");
  input.type = "password";
  input.name = "password";
  input.autocomplete = "current-password";
  input.maxLength = 256;
  input.required = true;
  const button = el(form, "button", "account-login", "登录并打开笔记");
  button.type = "submit";
  if (navigator.onLine) queueMicrotask(() => username.focus());
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const password = input.value;
    if (button.disabled) return;
    button.disabled = true;
    username.disabled = true;
    input.disabled = true;
    try {
      const { id } = await accountRequest("login", {
        username: username.value,
        password,
        label:
          navigator.userAgent.match(
            /iPhone|iPad|Android|Macintosh|Windows|Linux/,
          )?.[0] || "浏览器",
      });
      input.value = "";
      acceptAccount(id);
      forgetOffline();
      localStorage.setItem("indent-active", id);
      localStorage.removeItem(lockKey);
      location.reload();
    } catch (err) {
      hint.classList.add("account-error");
      hint.textContent =
        err instanceof Error && err.message
          ? err.message
          : "登录未完成。请检查密码或网络连接。";
      button.disabled = false;
      username.disabled = false;
      input.disabled = false;
      input.focus();
      input.select();
    }
  });
}
// An exclusive lease keeps another tab from queuing writes during removal.
let release: () => Promise<void>;
function hold(mode: LockMode) {
  return new Promise<boolean>((resolve, reject) => {
    const lease = navigator.locks
      .request(dbName(), { mode, ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(false);
          return;
        }
        return new Promise<void>((done) => {
          release = async () => {
            done();
            await lease;
          };
          resolve(true);
        });
      })
      .catch(reject);
  });
}
export async function enter() {
  try {
    const offline = trustedOffline();
    if (localStorage.getItem(lockKey)) throw Error();
    acceptAccount(offline || (await accountRequest("me")).id);
    if (!offline && localStorage.getItem(offlineKey)) {
      const grant = JSON.parse(localStorage.getItem(offlineKey));
      if (grant.id !== accountId()) forgetOffline();
      else allowOffline(accountId());
    }
    if (navigator.locks && !(await hold("shared")))
      throw Error("本地库正在清理");
    if ("serviceWorker" in navigator)
      void navigator.serviceWorker
        .register("/sw.js")
        .catch((): undefined => undefined);
    return true;
  } catch {
    loginScreen();
    return false;
  }
}
function conceal() {
  document.title = "已锁定 · 一格";
  document.body.style.visibility = "hidden";
  for (const d of document.querySelectorAll("dialog")) d.close();
}
async function flush(app: AccountState) {
  if (app.ime || !(await app.session.flush()) || app.failure || app.pending)
    throw Error("请先完成本地保存");
}
export function guardAccount(app: AccountState, signal: AbortSignal) {
  const hide = async () => {
    conceal();
    app.sync?.dispose();
    const saved = await app.session.flush();
    if (saved && !app.failure && !app.pending) location.reload();
    else {
      // Keep unsaved data in memory but require the same identity before showing it.
      const d = dialog("已锁定");
      d.style.visibility = "visible";
      d.oncancel = (event) => event.preventDefault();
      d.querySelector("button").remove();
      const hint = el(
        d,
        "p",
        "small",
        "仍有未保存内容，请用原账号重新验证后导出。",
      );
      el(d, "button", "option", "验证并导出", async () => {
        try {
          await accountRequest("me");
          app.exportJSON();
        } catch {
          hint.textContent = "请在另一个标签页用原账号登录后再试。";
        }
      });
    }
  };
  window.addEventListener(
    "storage",
    (e) => {
      if (
        (e.key === lockKey && e.newValue) ||
        (e.key === "indent-active" && e.newValue && e.newValue !== accountId())
      )
        void hide();
    },
    { signal },
  );
  const check = async () => {
    if (!navigator.onLine || document.hidden) return;
    try {
      await accountRequest("me");
    } catch (err) {
      if (err.auth) {
        forgetOffline();
        void hide();
      }
    }
  };
  window.addEventListener("online", check, { signal });
  window.addEventListener(
    "pageshow",
    (e) => {
      if (e.persisted) location.reload();
    },
    { signal },
  );
  window.addEventListener(
    "pagehide",
    (e) => {
      release?.();
      if (e.persisted) conceal();
    },
    { signal },
  );
  document.addEventListener("visibilitychange", check, { signal });
  const timer = setInterval(check, 300000);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
}
async function lock(app: AccountState) {
  await flush(app);
  await accountRequest("logout").catch((): undefined => undefined);
  lockLocal(app);
}
function lockLocal(app: AccountState) {
  forgetOffline();
  localStorage.setItem(lockKey, crypto.randomUUID());
  app.sync.dispose();
  conceal();
  location.reload();
}
async function exit(app: AccountState, remove: boolean) {
  if (!remove) return finishExit(app, false);
  if (!navigator.locks) throw Error("当前浏览器无法安全检查其他标签页");
  await release();
  try {
    if (!(await hold("exclusive"))) throw Error("请先关闭同一账号的其他标签页");
    await finishExit(app, true);
  } finally {
    if (document.body.style.visibility !== "hidden") {
      await release();
      if (!(await hold("shared"))) location.reload();
    }
  }
}
async function finishExit(app: AccountState, remove: boolean) {
  await flush(app);
  if (app.sync.isBusy()) throw Error("同步中，请稍后再试");
  if (remove) {
    const queue = await app.db.queue();
    if (!queue.link || queue.base.size || queue.link.flight)
      throw Error("请先连接云端并完成同步。退出登录可保留未同步内容。");
    if (!confirm("删除本账号在此浏览器的笔记、历史与备份？云端数据保留。"))
      return;
  }
  await accountRequest("logout");
  forgetOffline();
  localStorage.setItem(lockKey, crypto.randomUUID());
  app.sync.dispose();
  if (remove) {
    app.db.close();
    localStorage.removeItem("indent-active");
    localStorage.removeItem(prefKey());
    const req = indexedDB.deleteDatabase(dbName());
    req.onblocked = () => alert("请关闭同站点其他标签页以完成清理");
    req.onerror = () => {
      alert("清理失败，本地仍有数据");
      location.reload();
    };
    req.onsuccess = () => location.reload();
    conceal();
  } else {
    conceal();
    location.reload();
  }
}
export function accountPanel(app: AccountState) {
  const d = dialog("账号与设备");
  d.classList.add("account-panel");
  const hint = el(d, "p", "small");
  const list = el(d, "section", "");
  function button(name: string, fn: () => Promise<unknown>) {
    el(list, "button", "option", name, async () => {
      if (d.inert) return;
      d.inert = true;
      const block = (e: Event) => e.preventDefault();
      d.addEventListener("cancel", block);
      try {
        await fn();
      } catch (err) {
        hint.textContent = err.message;
      } finally {
        d.inert = false;
        d.removeEventListener("cancel", block);
      }
    });
  }
  async function render() {
    list.replaceChildren();
    hint.textContent = "正在读取账号信息…";
    button("锁定并重新登录", () => lock(app));
    try {
      const me = await accountRequest("me");
      if (!d.open) return;
      hint.textContent =
        me.username +
        " · " +
        (me.role === "admin" ? "管理员" : "普通用户") +
        " · " +
        me.email;
      button("修改密码", async () =>
        editPassword(
          async () => {
            await flush(app);
            if (app.sync.isBusy()) throw Error("同步中，请稍后再试");
          },
          () => lockLocal(app),
        ),
      );
      if (me.role === "admin") button("用户管理", async () => userPanel());
      button("退出登录，保留本机笔记", () => exit(app, false));
      button("移除此设备上的数据", () => exit(app, true));
      const trusted = !!localStorage.getItem(offlineKey);
      button(trusted ? "关闭离线启动" : "允许这台设备离线启动", async () => {
        if (trusted) forgetOffline();
        else {
          if (!navigator.serviceWorker?.controller)
            throw Error("离线资源尚未就绪，请联网刷新后再试");
          if (
            !confirm(
              "仅限私人设备。离线时无需重新登录即可读取本机笔记，授权自最近一次在线启动起有效 24 小时。本地数据库未加密。",
            )
          )
            return;
          allowOffline(me.id);
        }
        await render();
      });
      el(list, "h4", "", "登录设备");
      for (const device of me.devices) {
        const label =
          device.label +
          " · " +
          device.id.slice(0, 6) +
          " · " +
          new Date(device.expires).toLocaleDateString() +
          " 到期";
        if (device.id === me.device) el(list, "p", "small", label + "（本机）");
        else
          button("撤销 " + label, async () => {
            if (confirm("撤销这次登录？")) {
              await accountRequest("revoke", { id: device.id });
              await render();
            }
          });
      }
      el(list, "h4", "", "AI 只读授权");
      for (const grant of me.grants) {
        el(
          list,
          "p",
          "small",
          grant.label +
            " · " +
            (app.get(grant.root)?.t || "节点不可用") +
            " · " +
            new Date(grant.expires).toLocaleDateString() +
            " 到期 · " +
            (grant.used
              ? new Date(grant.used).toLocaleString() + " 访问"
              : "未使用"),
        );
        button("撤销授权", async () => {
          await accountRequest("remove", { id: grant.id });
          await render();
        });
      }
      if (!me.aiEnabled || app.current === "home") {
        el(
          list,
          "p",
          "small",
          me.aiEnabled
            ? "进入要授权的子页面后再打开账号设置。"
            : "云端 AI 入口未启用。",
        );
        return;
      }
      const root = app.current;
      const label = el(list, "input", "sync-input");
      label.placeholder = "应用名称";
      label.maxLength = 64;
      const duration = el(list, "select", "sync-input");
      for (const days of [7, 30, 90])
        el(duration, "option", "", days + " 天").value = String(days);
      button("授权读取「" + app.here().t + "」及全部子项", async () => {
        if (!label.value.trim()) throw Error("请填写应用名称");
        if (
          !confirm("此授权包含该分支的备注、折叠内容和未来新增的子项。继续吗？")
        )
          return;
        const { token } = await accountRequest<{ token: string }>("grant", {
          root,
          label: label.value,
          days: Number(duration.value),
        });
        await render();
        el(list, "p", "small", "只显示一次，请妥善保存令牌");
        const output = el(list, "input", "sync-input");
        output.readOnly = true;
        output.value = token;
        output.select();
      });
    } catch (err) {
      hint.textContent = err.message;
    }
  }
  void render();
}
