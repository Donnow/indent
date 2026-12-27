import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { verify } from "./verify-backup.mjs";
import { strict as assert } from "node:assert";
const openssl = process.env.OPENSSL || "openssl";
function run(cmd, args) {
  try {
    execFileSync(cmd, args, { stdio: "pipe" });
  } catch {
    throw Error(
      cmd.endsWith("wrangler")
        ? "Cloudflare 备份命令失败，请检查 D1、R2 权限和连接"
        : "OpenSSL 操作失败，请检查版本和证书",
    );
  }
}
export function backup(stage, selfTest = false) {
  const dir = mkdtempSync(resolve(tmpdir(), "indent-backup-"));
  const path = (file) => resolve(dir, file);
  const sql = path("data.sql"),
    cert = path("public.pem"),
    out = path("backup.cms");
  const wrangler = resolve("node_modules/.bin/wrangler");
  try {
    if (selfTest) {
      run(openssl, [
        "req",
        "-x509",
        "-newkey",
        "rsa:3072",
        "-nodes",
        "-keyout",
        path("test.key"),
        "-out",
        cert,
        "-days",
        "1",
        "-subj",
        "/CN=Test",
      ]);
      writeFileSync(
        sql,
        readFileSync("backend/cloud.sql", "utf8") +
          `
    INSERT INTO accounts(id,subject,email,created) VALUES ('u','id','test@example.org',1);
    INSERT INTO revisions VALUES ('u',1,'op',1);
    INSERT INTO fragments VALUES ('u','home',0,'{"id":"home","p":null,"t":"仅测试","c":[]}',1);`,
      );
    } else {
      assert.ok(["production", "staging"].includes(stage));
      assert.match(process.env.BACKUP_BUCKET, /^[a-z0-9][a-z0-9-]{2,62}$/);
      writeFileSync(cert, process.env.BACKUP_CERT);
      run(wrangler, [
        "d1",
        "export",
        "indent-" + stage,
        "--remote",
        "--skip-confirmation",
        "--output",
        sql,
      ]);
    }
    try {
      verify(readFileSync(sql, "utf8"));
    } catch {
      throw Error("备份试恢复失败");
    }
    run(openssl, [
      "cms",
      "-encrypt",
      "-aes-256-gcm",
      "-binary",
      "-in",
      sql,
      "-outform",
      "DER",
      "-out",
      out,
      "-recip",
      cert,
      "-keyopt",
      "rsa_padding_mode:oaep",
    ]);
    if (selfTest) {
      run(openssl, [
        "cms",
        "-decrypt",
        "-binary",
        "-inform",
        "DER",
        "-in",
        out,
        "-inkey",
        path("test.key"),
        "-out",
        path("restore.sql"),
      ]);
      const restored = readFileSync(path("restore.sql"), "utf8");
      assert.equal(restored, readFileSync(sql, "utf8"));
      assert.equal(verify(restored), 1);
      assert.throws(() => verify(restored.replace('"c":[]', '"c":["lost"]')));
      console.log("测试库加密、解密、恢复和损坏检测通过");
    } else {
      const object =
        process.env.BACKUP_BUCKET +
        "/" +
        stage +
        "/" +
        new Date().toISOString().replaceAll(":", "-") +
        ".sql.cms";
      run(wrangler, ["r2", "object", "put", object, "--remote", "--file", out]);
      run(wrangler, [
        "r2",
        "object",
        "get",
        object,
        "--remote",
        "--file",
        path("readback"),
      ]);
      if (!readFileSync(out).equals(readFileSync(path("readback"))))
        throw Error("备份回读失败");
      console.log("D1 备份试恢复、加密及 R2 回读通过");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main)
  backup(process.env.DEPLOY_ENV, process.argv[2] === "--test");
