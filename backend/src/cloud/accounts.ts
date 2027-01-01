import { readJsonBody } from "../http/body.ts";
import { management, manage, username } from "./credentials.ts";
import { z } from "zod";
import { Outline } from "@indent/shared/domain/model.ts";

import { createAiReader, handleMcpRequest } from "../ai/reader.ts";
import { syncRepository, type Database } from "../storage/repository.ts";
import {
  clearFailures,
  hash,
  isRateLimited,
  randomToken,
  recordFailure,
  verifyPasscode,
  type Settings,
} from "./access.ts";
import { syncResponse } from "../sync/route.ts";

export const SESSION_DAYS = 30;
const SESSION_MAX_AGE = SESSION_DAYS * 86400;
const SESSION_MS = SESSION_MAX_AGE * 1000;

export function reject(status = 403, message?: string) {
  const fallback =
    status === 401
      ? "请重新登录"
      : status === 429
        ? "尝试过于频繁，请稍后再试"
        : "请求被拒绝";
  return Response.json({ error: message ?? fallback }, { status });
}
const label = z.string().trim().min(1).max(64);
const action = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("login"),
    username,
    password: z.string().min(1).max(256),
    label,
  }),
  ...management,
  z.object({ action: z.literal("me") }),
  z.object({ action: z.literal("logout") }),
  z.object({ action: z.literal("revoke"), id: z.uuid() }),
  z.object({
    action: z.literal("grant"),
    label,
    root: z.string().min(1).max(256),
    days: z.number().int().min(1).max(90),
  }),
  z.object({ action: z.literal("rename_grant"), id: z.uuid(), label }),
  z.object({
    action: z.literal("renew_grant"),
    id: z.uuid(),
    days: z.number().int().min(1).max(90),
  }),
  z.object({ action: z.literal("remove"), id: z.uuid() }),
]);
const cookie = "__Host-indent";
function respond(value: object, token?: string) {
  const headers = new Headers();
  if (token !== undefined)
    headers.set(
      "Set-Cookie",
      cookie +
        "=" +
        token +
        "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=" +
        (token ? SESSION_MAX_AGE : 0),
    );
  return Response.json(value, { headers });
}
export async function userRequest(
  db: Database,
  request: Request,
  body: unknown,
  sync: boolean,
  aiEnabled: boolean,
) {
  const parsed = action.safeParse(body);
  if (!sync && !parsed.success) return reject(400);
  const cmd = sync ? undefined : parsed.data;
  const now = Date.now();
  if (cmd?.action === "login") {
    const client = request.headers.get("CF-Connecting-IP") || "unknown";
    if (isRateLimited(client, now)) return reject(429);
    const account = await db
      .prepare(
        "SELECT id,password_hash,auth_version FROM accounts WHERE username=? AND enabled=1",
      )
      .bind(cmd.username)
      .first();
    if (
      !(await verifyPasscode(account?.password_hash, cmd.password)) ||
      typeof account?.id !== "string" ||
      typeof account.auth_version !== "string"
    ) {
      recordFailure(client, now);
      return reject(401, "用户名或密码不正确");
    }
    clearFailures(client);
    const token = randomToken(),
      id = crypto.randomUUID();
    await db.batch([
      db.prepare("DELETE FROM devices WHERE expires<=?").bind(now),
      db
        .prepare(
          "INSERT INTO devices(id,owner,digest,login,label,expires) VALUES(?,?,?,?,?,?)",
        )
        .bind(
          id,
          account.id,
          await hash(token),
          account.auth_version,
          cmd.label,
          now + SESSION_MS,
        ),
    ]);
    return respond({ id: account.id, device: id }, token);
  }
  const secret = request.headers
    .get("Cookie")
    ?.match(/(?:^|;\s*)__Host-indent=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!secret) return reject(401);
  const session = await db
    .prepare(
      "SELECT d.id AS device, d.login AS login, a.id AS owner, a.email AS email,a.username,a.role FROM devices d JOIN accounts a ON a.id=d.owner WHERE a.enabled=1 AND a.auth_version=d.login AND d.digest=? AND d.revoked=0 AND d.expires>?",
    )
    .bind(await hash(secret), now)
    .first();
  if (
    typeof session?.device !== "string" ||
    typeof session.owner !== "string" ||
    typeof session.email !== "string" ||
    typeof session.role !== "string" ||
    typeof session.login !== "string"
  )
    return reject(401);
  const owner = session.owner;
  // Refuse stale browser tabs even if a different account has a valid cookie.
  if (request.headers.get("X-Indent-Account") !== owner && cmd?.action !== "me")
    return reject();
  if (sync)
    return syncResponse(
      syncRepository(db, owner),
      await readJsonBody(request, 96 * 1024 * 1024),
    );
  if (!cmd) return reject(400);
  switch (cmd.action) {
    case "me": {
      const devices = await db
        .prepare(
          "SELECT id,label,expires FROM devices WHERE owner=? AND login=? AND revoked=0 AND expires>? ORDER BY expires DESC",
        )
        .bind(owner, session.login, now)
        .all();
      const grants = await db
        .prepare(
          "SELECT id,label,root,expires,used FROM grants WHERE owner=? AND login=? AND expires>? ORDER BY expires DESC",
        )
        .bind(owner, session.login, now)
        .all();
      return respond({
        id: owner,
        email: session.email,
        username: session.username,
        role: session.role,
        device: session.device,
        devices: devices.results,
        grants: grants.results,
        aiEnabled,
      });
    }
    case "logout":
    case "revoke": {
      const id = cmd.action === "logout" ? session.device : cmd.id;
      await db.batch([
        db
          .prepare("UPDATE devices SET revoked=1 WHERE owner=? AND id=?")
          .bind(owner, id),
      ]);
      return respond({ ok: true }, id === session.device ? "" : undefined);
    }
    case "grant": {
      if (
        !aiEnabled ||
        cmd.root === "home" ||
        !(await db
          .prepare(
            "SELECT id FROM fragments WHERE owner=? AND id=? AND part=0 AND data!='null'",
          )
          .bind(owner, cmd.root)
          .first())
      )
        return reject();
      const id = crypto.randomUUID();
      const token = crypto.randomUUID() + crypto.randomUUID();
      const expires = now + cmd.days * 86400000;
      await db.batch([
        db
          .prepare(
            "INSERT INTO grants(id,owner,digest,label,root,expires,login) VALUES(?,?,?,?,?,?,?)",
          )
          .bind(
            id,
            owner,
            await hash(token),
            cmd.label,
            cmd.root,
            expires,
            session.login,
          ),
      ]);
      return respond({ id, token, expires });
    }
    case "rename_grant": {
      const updated = await db
        .prepare(
          "UPDATE grants SET label=? WHERE owner=? AND login=? AND id=? AND expires>? RETURNING id,label",
        )
        .bind(cmd.label, owner, session.login, cmd.id, now)
        .first();
      if (!updated) return reject(404, "授权不存在或已失效");
      return respond({ ok: true, id: updated.id, label: updated.label });
    }
    case "renew_grant": {
      if (!aiEnabled) return reject(403, "云端 AI 只读入口未启用");
      const existing = await db
        .prepare(
          "SELECT id,expires FROM grants WHERE owner=? AND login=? AND id=? AND expires>?",
        )
        .bind(owner, session.login, cmd.id, now)
        .first();
      if (!existing || typeof existing.expires !== "number")
        return reject(404, "授权不存在或已失效");
      const maxExpires = now + 90 * 86400000;
      const nextExpires = Math.min(
        Math.max(existing.expires, now) + cmd.days * 86400000,
        maxExpires,
      );
      const updated = await db
        .prepare(
          "UPDATE grants SET expires=? WHERE owner=? AND login=? AND id=? AND expires>? RETURNING id,expires",
        )
        .bind(nextExpires, owner, session.login, cmd.id, now)
        .first();
      if (!updated) return reject(404, "授权不存在或已失效");
      return respond({ ok: true, id: updated.id, expires: updated.expires });
    }
    case "remove":
      await db.batch([
        db
          .prepare("DELETE FROM grants WHERE owner=? AND id=?")
          .bind(owner, cmd.id),
      ]);
      return respond({ ok: true });
    default:
      return manage(db, cmd, owner, session.login, session.role);
  }
}
export async function aiRequest(
  db: Database,
  env: Settings,
  request: Request,
  body: unknown,
) {
  if (env.AI_ENABLED !== "true")
    return Response.json(
      { error: "云端 AI 只读入口未启用", code: "ai_disabled" },
      { status: 401 },
    );
  const token = request.headers
    .get("Authorization")
    ?.match(/^Bearer ([a-f0-9-]{72})$/)?.[1];
  if (!token)
    return Response.json(
      { error: "缺少有效的 AI 授权令牌", code: "invalid_token" },
      { status: 401 },
    );
  const grant = await db
    .prepare(
      "SELECT g.id,g.owner,g.root FROM grants g JOIN accounts a ON a.id=g.owner WHERE a.enabled=1 AND g.login=a.auth_version AND g.digest=? AND g.expires>?",
    )
    .bind(await hash(token), Date.now())
    .first();
  if (
    typeof grant?.owner !== "string" ||
    typeof grant.root !== "string" ||
    !grant.root ||
    grant.root === "home"
  )
    return Response.json(
      {
        error: "授权令牌无效、已撤销、已过期或账号凭据已更新",
        code: "unauthorized",
      },
      { status: 401 },
    );
  const rpc = z
    .object({
      jsonrpc: z.literal("2.0"),
      id: z.union([z.string(), z.number(), z.null()]).optional(),
      method: z.string().min(1),
      params: z.record(z.string(), z.unknown()).optional(),
    })
    .safeParse(body);
  if (!rpc.success) {
    return Response.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: body === null ? -32700 : -32600,
          message:
            body === null
              ? "请求体不是合法的 JSON"
              : "无效的 JSON-RPC 2.0 请求",
        },
      },
      { status: 400 },
    );
  }
  const repo = syncRepository(db, grant.owner);
  const result = await handleMcpRequest(
    createAiReader(
      async () => {
        const rows = await repo.snapshot(await repo.head());
        return new Outline(Array.from(rows.values()));
      },
      { scopeRootId: grant.root },
    ),
    rpc.data,
  );
  await db.batch([
    db
      .prepare("UPDATE grants SET used=? WHERE id=?")
      .bind(Date.now(), grant.id),
  ]);
  return result ? respond(result) : new Response(null, { status: 202 });
}
