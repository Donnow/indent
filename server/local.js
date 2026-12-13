import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve, join } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { api } from "./worker.ts";
import { head } from "./sync/repository.ts";
import { safeEqual } from "./auth.ts";
export function sqlite(file = ":memory:") {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
  db.exec(readFileSync(new URL("schema.sql", import.meta.url), "utf8"));
  return {
    close: () => db.close(),
    prepare(sql) {
      const stmt = db.prepare(sql);
      let args = [];
      return {
        bind(...values) {
          args = values;
          return this;
        },
        first: () => stmt.get(...args),
        all: () => ({ results: stmt.all(...args) }),
        run: () => stmt.run(...args),
      };
    },
    batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const stmt of statements) stmt.run();
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
export function serve(db, token, origin = "http://127.0.0.1:58241") {
  const watchers = new Set();
  return createServer(async (req, res) => {
    try {
      if (
        req.url !== "/api/sync" ||
        (req.headers.origin && req.headers.origin !== origin)
      ) {
        res.writeHead(403);
        res.end();
        return;
      }
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader(
        "Access-Control-Allow-Headers",
        "content-type,authorization",
      );
      res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }
      if (
        req.method !== "POST" ||
        !safeEqual(req.headers.authorization, "Bearer " + token)
      ) {
        res.writeHead(401);
        res.end();
        return;
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 96 * 1024 * 1024) {
          res.writeHead(413);
          res.end();
          return;
        }
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      let command;
      try {
        command = JSON.parse(body.toString("utf8"));
      } catch {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "请求格式无效" }));
        return;
      }
      if (!command || typeof command !== "object" || Array.isArray(command)) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "无效请求" }));
        return;
      }
      if (command.action === "watch") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-store",
        });
        res.flushHeaders();
        watchers.add(res);
        res.on("close", () => watchers.delete(res));
        if ((await head(db)).rev !== command.cursor)
          res.write("data: refresh\n\n");
        return;
      }
      const reply = await api(
        new Request("http://localhost/api/sync", {
          method: "POST",
          headers: { authorization: req.headers.authorization },
          body,
        }),
        db,
        token,
      );
      res.writeHead(reply.status, Object.fromEntries(reply.headers));
      if (reply.ok && command.action === "head") {
        res.end(JSON.stringify({ ...(await reply.json()), live: true }));
        return;
      }
      if (reply.ok && command.action === "push")
        for (const stream of [...watchers]) {
          try {
            stream.write("data: refresh\n\n");
          } catch {
            watchers.delete(stream);
          }
        }
      res.end(await reply.text());
    } catch {
      res.writeHead(500);
      res.end();
    }
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const dir = join(homedir(), ".outline-sync");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "key");
  if (!existsSync(file))
    writeFileSync(file, randomBytes(32).toString("hex"), {
      mode: 0o600,
      flag: "wx",
    });
  const key = readFileSync(file, "utf8").trim();
  if (key.length < 32) throw Error("本机密钥无效");
  serve(sqlite(join(dir, "notes.sqlite")), key, process.env.APP_ORIGIN).listen(
    58242,
    "127.0.0.1",
    () =>
      console.log(
        "本机同步服务 http://127.0.0.1:58242/api/sync，密钥文件 " + file,
      ),
  );
}
