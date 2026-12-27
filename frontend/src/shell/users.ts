import { accountRequest, type UserSummary } from "../infrastructure/account.ts";
import { dialog, el } from "../ui/dom.js";

// Keep account forms separate from the editor and the device list.
function credentialsDialog(title: string, description: string) {
  const d = dialog(title);
  d.classList.add("account-panel");
  el(d, "p", "small", description);
  const form = el(d, "form", "account-form");
  form.method = "post";
  function field(
    label: string,
    name: string,
    type: string,
    autocomplete: AutoFill,
  ) {
    const input = el(el(form, "label", "", label), "input", "sync-input");
    input.name = name;
    input.type = type;
    input.required = true;
    input.autocomplete = autocomplete;
    input.maxLength = 256;
    return input;
  }
  function submit(label: string, save: (password: string) => Promise<void>) {
    const password = field("新密码", "password", "password", "new-password");
    password.placeholder = "至少 15 个字符";
    const repeat = field("确认新密码", "repeat", "password", "new-password");
    const error = el(form, "p", "small account-error");
    error.setAttribute("role", "alert");
    const button = el(form, "button", "account-login", label);
    button.type = "submit";
    form.querySelector("input").focus();
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (d.inert) return;
      if (Array.from(password.value.trim()).length < 15) {
        error.textContent = "请使用至少 15 个字符的密码";
        password.focus();
        return;
      }
      if (password.value !== repeat.value) {
        error.textContent = "两次输入的密码不一致";
        repeat.focus();
        return;
      }
      d.inert = true;
      d.oncancel = (e) => e.preventDefault();
      try {
        await save(password.value);
        d.close();
      } catch (err) {
        error.textContent = err.message;
      } finally {
        d.inert = false;
        d.oncancel = null;
      }
    };
  }
  return { field, submit };
}
export function editPassword(before: () => Promise<void>, relogin: () => void) {
  const form = credentialsDialog(
    "修改密码",
    "保存后所有设备需要重新登录，已有 AI 授权将失效。本机笔记保留。",
  );
  const current = form.field(
    "当前密码",
    "current",
    "password",
    "current-password",
  );
  form.submit("保存并重新登录", async (password) => {
    await before();
    await accountRequest("password", { current: current.value, password });
    relogin();
  });
}
export function userPanel() {
  const d = dialog("用户管理");
  d.classList.add("account-panel");
  const status = el(d, "p", "small");
  status.setAttribute("role", "status");
  el(d, "button", "account-login", "创建用户", () => {
    const form = credentialsDialog(
      "创建用户",
      "创建独立的空白笔记库。用户名为 3–32 位英文字母、数字、点、短横线或下划线，以字母或数字开头。邮箱仅用于标识账号。",
    );
    const name = form.field("用户名", "username", "text", "off");
    name.pattern = "[A-Za-z0-9][A-Za-z0-9_.\\-]{2,31}";
    name.maxLength = 32;
    const email = form.field("邮箱", "email", "email", "off");
    email.maxLength = 254;
    form.submit("确认创建", async (password) => {
      await accountRequest("create", {
        username: name.value,
        email: email.value,
        password,
      });
      await render("已创建 " + name.value);
    });
  });
  const list = el(d, "section");
  async function render(message: string) {
    status.textContent = "正在读取用户列表…";
    list.replaceChildren();
    try {
      const { users } = await accountRequest<{ users: UserSummary[] }>("users");
      if (!d.open) return;
      status.textContent = message;
      for (const user of users) {
        const row = el(list, "div", "account-user");
        el(row, "strong", "", user.username);
        el(
          row,
          "p",
          "small",
          user.email +
            " · " +
            (user.role === "admin"
              ? "管理员"
              : user.enabled
                ? "普通用户"
                : "已停用"),
        );
        if (user.role === "admin") continue;
        const id = user.id;
        if (user.enabled)
          el(row, "button", "", "重置密码", () => {
            const form = credentialsDialog(
              "重置 " + user.username + " 的密码",
              "所有设备和 AI 授权将失效。请通过安全渠道告知用户新密码。",
            );
            form.submit("确认重置", async (password) => {
              await accountRequest("reset", { id, password });
              await render("已重置 " + user.username + " 的密码");
            });
          });
        const action = user.enabled ? "停用" : "启用";
        el(
          row,
          "button",
          user.enabled ? "account-disable" : "",
          action,
          async () => {
            if (
              !confirm(
                action +
                  " " +
                  user.username +
                  "？" +
                  (user.enabled
                    ? "将撤销所有会话和 AI 授权，保留笔记。"
                    : "用户可使用原密码登录。"),
              )
            )
              return;
            d.inert = true;
            try {
              await accountRequest("enable", { id, enabled: !user.enabled });
              await render("已" + action + " " + user.username);
            } catch (err) {
              status.textContent = err.message;
            } finally {
              d.inert = false;
            }
          },
        );
      }
    } catch (err) {
      status.textContent = err.message;
    }
  }
  void render("仅管理员可创建和管理普通用户。");
}
