import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import {
  username,
  email,
  newPassword,
} from "../backend/src/cloud/credentials.ts";
import { hashPasscode } from "../backend/src/cloud/access.ts";
function readHidden(prompt) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          value = Array.from(value).slice(0, -1).join("");
          continue;
        }
        value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

// Wrangler file imports have no parameter binding. Quote only validated literals.
function literal(value) {
  return "'" + value.replaceAll("'", "''") + "'";
}
export async function accountSQL(action, name, address, role, password) {
  const user = literal(username.parse(name));
  const version = crypto.randomUUID();
  const hash = literal(await hashPasscode(newPassword.parse(password)));
  const fields = "password_hash=" + hash + ",auth_version=" + literal(version);
  const first = "NOT EXISTS (SELECT 1 FROM accounts WHERE role='admin')";
  let sql;
  if (action === "reset") {
    sql =
      "UPDATE accounts SET " +
      fields +
      " WHERE username=" +
      user +
      " AND role='admin' AND enabled=1";
  } else {
    const mail = email.parse(address);
    if (action === "create") {
      sql =
        "INSERT INTO accounts(id,subject,email,created,username,password_hash,role,enabled,auth_version) SELECT " +
        [
          literal(crypto.randomUUID()),
          literal("local:" + mail),
          literal(mail),
          Date.now(),
          user,
          hash,
          "'admin'",
          1,
          literal(version),
        ].join(",") +
        " WHERE " +
        first;
    } else if (action === "attach" && ["admin", "user"].includes(role)) {
      sql =
        "UPDATE accounts SET " +
        fields +
        ",username=" +
        user +
        ",role=" +
        literal(role) +
        ",enabled=1 WHERE email=" +
        literal(mail) +
        " AND username IS NULL AND auth_version IS NULL" +
        (role === "admin" ? " AND " + first : "");
    } else throw Error("操作无效");
  }
  return { sql: sql + ";", version };
}
async function main() {
  const [action, stage, name, address, role, ...extra] = process.argv.slice(2);
  if (
    !process.stdin.isTTY ||
    !["staging", "production"].includes(stage) ||
    !username.safeParse(name).success ||
    extra.length ||
    (action === "reset"
      ? address !== undefined
      : !email.safeParse(address).success) ||
    (action === "attach"
      ? !["admin", "user"].includes(role)
      : role !== undefined)
  ) {
    throw Error(
      "请在终端指定环境、用户名及所需参数，详见 docs/private-cloud.md",
    );
  }
  const password = await readHidden(
    "为 " + stage + " 的 " + name + " 输入新密码（至少 15 个字符）: ",
  );
  if (
    !newPassword.safeParse(password).success ||
    password !== (await readHidden("再次输入密码: "))
  )
    throw Error("密码长度不符合要求或两次输入不一致");
  const { sql, version } = await accountSQL(
    action,
    name,
    address,
    role,
    password,
  );
  const dir = mkdtempSync(resolve(tmpdir(), "indent-admin-"));
  function execute(...args) {
    return execFileSync(
      resolve("node_modules/.bin/wrangler"),
      ["d1", "execute", "indent-" + stage, "--remote", "--json", ...args],
      { encoding: "utf8", stdio: "pipe" },
    );
  }
  try {
    const file = resolve(dir, "account.sql");
    writeFileSync(file, sql, { mode: 0o600 });
    execute("--file", file, "--yes");
    const result = JSON.parse(
      execute(
        "--command",
        "SELECT auth_version FROM accounts WHERE username=" +
          literal(username.parse(name)),
      ),
    );
    if (result[0]?.results?.[0]?.auth_version !== version) throw Error();
  } catch {
    throw Error(
      "未能确认账号变更。请检查 D1 权限、迁移状态、用户名或邮箱，再尝试登录。",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("已确认账号变更。");
}
if (import.meta.main)
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
