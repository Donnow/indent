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
  ACCESS_AUD: dry ? "test" : env.ACCESS_AUD,
  ACCESS_ISSUER: dry
    ? "https://example.cloudflareaccess.com"
    : env.ACCESS_ISSUER,
  AI_AUD: env.AI_AUD || "",
  AI_CLIENT_ID: env.AI_CLIENT_ID || "",
};
assert.match(
  vars.ACCESS_ISSUER,
  /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/,
);
assert.ok(vars.ACCESS_AUD && vars.ACCESS_AUD !== vars.AI_AUD);
assert.equal(!!vars.AI_AUD, !!vars.AI_CLIENT_ID);
config.vars = vars;
const emails = dry ? "test@example.org" : env.ALLOWED_EMAILS;
assert.ok(
  emails
    ?.split(",")
    .every((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())),
);
if (!dry) {
  assert.equal(env.GITHUB_REF, "refs/heads/main");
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
  backup(stage);
}
mkdirSync("backend/.wrangler", { recursive: true });
const dir = mkdtempSync(resolve("backend/.wrangler/release-"));
const path = resolve(dir, "wrangler.jsonc"),
  secrets = resolve(dir, "private.json");
try {
  writeFileSync(path, JSON.stringify(config));
  writeFileSync(secrets, JSON.stringify({ ALLOWED_EMAILS: emails }), {
    mode: 0o600,
  });
  try {
    run(
      "deploy",
      "--config",
      path,
      "--secrets-file",
      secrets,
      ...(dry ? ["--dry-run"] : []),
    );
  } catch {
    throw Error("Worker 发布检查失败，已隐藏配置和密钥输出");
  }
  console.log(dry ? "临时配置与私有 Worker 打包验证通过" : "已发布 " + name);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
