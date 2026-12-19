import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
export interface NodeStartupConfig {
  host: string;
  port: number;
  origin?: string;
  dbPath: string;
  token: string;
  keyFile?: string;
  live: boolean;
  maxBodyBytes: number;
}

export function loadNodeConfig(
  env: Record<string, string | undefined> = process.env,
): NodeStartupConfig {
  const host = env.HOST || "127.0.0.1";
  const port = Number(env.PORT || 58242);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw Error("端口配置无效");
  const origin =
    env.APP_ORIGIN === undefined
      ? "http://127.0.0.1:58241"
      : env.APP_ORIGIN || undefined;
  const maxBodyMb = Number(env.SYNC_MAX_BODY_MB || 96);
  if (!Number.isFinite(maxBodyMb) || maxBodyMb <= 0)
    throw Error("请求体上限配置无效");
  const live = env.SYNC_LIVE !== "0" && env.SYNC_LIVE !== "false";

  const dir = join(homedir(), ".outline-sync");
  const dbPath = env.SYNC_DB || join(dir, "notes.sqlite");
  let token = env.SYNC_TOKEN?.trim() || "";
  let keyFile: string | undefined;
  if (!token) {
    keyFile = env.SYNC_KEY_FILE || join(dir, "key");
    mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
    if (!existsSync(keyFile))
      writeFileSync(keyFile, randomBytes(32).toString("hex"), {
        mode: 0o600,
        flag: "wx",
      });
    token = readFileSync(keyFile, "utf8").trim();
  }
  if (token.length < 32) throw Error("本机密钥无效");
  if (dbPath !== ":memory:")
    mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });

  return {
    host,
    port,
    origin,
    dbPath,
    token,
    keyFile,
    live,
    maxBodyBytes: Math.round(maxBodyMb * 1024 * 1024),
  };
}
