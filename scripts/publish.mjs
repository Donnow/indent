import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { backup } from "./backup.mjs";

const env = process.env;
const dry = process.argv[2] === "--test";
const stage = dry ? "staging" : env.DEPLOY_ENV;
assert.ok(["production", "staging"].includes(stage));
const config = JSON.parse(readFileSync("backend/wrangler.cloud.jsonc", "utf8"));
const wrangler = resolve("node_modules/.bin/wrangler");
const run = (...args) =>
  execFileSync(wrangler, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
const name = "indent-" + stage;
config.name = name;
config.main = "../../src/cloud.ts";
config.assets.directory = "../../../frontend/dist-edge";
const domain = dry ? "indent-staging.demo.workers.dev" : env.APP_HOST;
assert.match(domain, /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/);
config.workers_dev = domain.endsWith(".workers.dev");
if (config.workers_dev) assert.ok(domain.startsWith(name + "."));
else config.routes = [{ pattern: domain, custom_domain: true }];
const database = config.d1_databases[0];
database.database_name = name;
const vars = {
  APP_ORIGIN: "https://" + domain,
  AI_ENABLED: env.AI_ENABLED === "true" ? "true" : "",
};
config.vars = vars;
if (!dry) {
  const production = stage === "production";
  assert.equal(
    env.GITHUB_REF,
    production ? "refs/heads/main" : "refs/heads/dev",
  );
  assert.equal(
    env.GITHUB_EVENT_NAME,
    production ? "workflow_dispatch" : "push",
  );
  assert.equal(env.VITE_APP_ENV, stage);
  assert.ok(
    readFileSync("frontend/dist-edge/index.html", "utf8").includes(
      "manifest.webmanifest",
    ),
  );
  const info = JSON.parse(run("d1", "info", name, "--json"));
  assert.equal(info.name, name);
  assert.match(info.uuid, /^[a-f0-9-]{36}$/);
  database.database_id = info.uuid;
  const check = JSON.parse(
    run(
      "d1",
      "execute",
      name,
      "--remote",
      "--json",
      "--command",
      "SELECT count(*) AS admins, (SELECT login FROM grants LIMIT 0) AS schema_check FROM accounts WHERE role='admin' AND enabled=1 AND password_hash IS NOT NULL AND auth_version IS NOT NULL AND username IS NOT NULL",
    ),
  );
  assert.ok(check[0]?.results?.[0]?.admins > 0, "请先迁移账号并初始化管理员");
  backup(stage);
}
mkdirSync("backend/.wrangler", { recursive: true });
const dir = mkdtempSync(resolve("backend/.wrangler/release-"));
const path = resolve(dir, "wrangler.jsonc");
try {
  writeFileSync(path, JSON.stringify(config));
  try {
    run("deploy", "--config", path, ...(dry ? ["--dry-run"] : []));
  } catch {
    throw Error("Worker 发布检查失败，已隐藏配置和密钥输出");
  }
  console.log(dry ? "临时配置与私有 Worker 打包验证通过" : "已发布 " + name);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
