import { pbkdf2Sync, randomBytes } from "node:crypto";
import { createInterface } from "node:readline";

const ITERATIONS = 100000;

export function hashPasscode(passcode, iterations = ITERATIONS) {
  const salt = randomBytes(16);
  const digest = pbkdf2Sync(passcode, salt, iterations, 32, "sha256");
  return `pbkdf2$${iterations}$${salt.toString("hex")}$${digest.toString("hex")}`;
}

function readHidden(prompt) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    if (!stdin.isTTY) {
      let data = "";
      stdin.setEncoding("utf8");
      stdin.on("data", (chunk) => (data += chunk));
      stdin.on("end", () => resolve(data.replace(/[\r\n]+$/, "")));
      stdin.on("error", reject);
      return;
    }
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (ch) => {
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
        value = value.slice(0, -1);
        return;
      }
      value += ch;
    };
    stdin.on("data", onData);
  });
}

async function main() {
  let email = process.argv[2]?.trim().toLowerCase() || "";
  if (!email && process.stdin.isTTY) {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    email = await new Promise((resolve) =>
      rl.question("账号邮箱（用于标识独立笔记库）: ", (ans) => {
        rl.close();
        resolve(ans.trim().toLowerCase());
      }),
    );
  }
  if (!/^[^\s@:]+@[^\s@:]+\.[^\s@:]+$/.test(email)) {
    console.error("用法: node scripts/hash-passcode.mjs <email>");
    process.exit(1);
  }
  const passcode = await readHidden("输入登录口令（建议至少 12 位）: ");
  if (passcode.length < 8) {
    console.error("口令长度至少需要 8 位");
    process.exit(1);
  }
  if (process.stdin.isTTY) {
    const confirm = await readHidden("再次输入口令确认: ");
    if (confirm !== passcode) {
      console.error("两次输入的口令不一致");
      process.exit(1);
    }
  }
  console.log(`${email}:${hashPasscode(passcode)}`);
}

if (import.meta.main) void main();
