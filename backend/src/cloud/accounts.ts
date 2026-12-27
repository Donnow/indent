import { z } from "zod";
import { Outline } from "@indent/shared/domain/model.ts";

import { createAiReader, handleMcpRequest } from "../ai/reader.ts";
import { syncRepository, type Database } from "../storage/repository.ts";
import {
  allowed,
  clearFailures,
  findUser,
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
    password: z.string().min(1).max(256),
    label,
  }),
  z.object({ action: z.literal("me") }),
  z.object({ action: z.literal("logout") }),
  z.object({ action: z.literal("revoke"), id: z.uuid() }),
  z.object({
    action: z.literal("grant"),
    label,
    root: z.string().min(1).max(256),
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
  env: Settings,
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
    const verified = await verifyPasscode(env, cmd.password);
    if (!verified) {
      recordFailure(client, now);
      return reject(401, "口令不正确");
    }
    clearFailures(client);
    await db.batch([
      db
        .prepare(
          "INSERT OR IGNORE INTO accounts(id,subject,email,created) VALUES(?,?,?,?)",
        )
        .bind(crypto.randomUUID(), verified.subject, verified.email, now),
      db.prepare("DELETE FROM devices WHERE expires<=?").bind(now),
    ]);
    const account = await db
      .prepare("SELECT id FROM accounts WHERE subject=? AND email=?")
      .bind(verified.subject, verified.email)
      .first();
    if (typeof account?.id !== "string") return reject(500);
    const token = randomToken(),
      id = crypto.randomUUID();
    await db.batch([
      db
        .prepare(
          "INSERT INTO devices(id,owner,digest,login,label,expires) VALUES(?,?,?,?,?,?)",
        )
        .bind(
          id,
          account.id,
          await hash(token),
          verified.version,
          cmd.label,
          now + SESSION_MS,
        ),
    ]);
    return respond(
      { id: account.id, email: verified.email, device: id },
      token,
    );
  }
  const secret = request.headers
    .get("Cookie")
    ?.match(/(?:^|;\s*)__Host-indent=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!secret) return reject(401);
  const session = await db
    .prepare(
      "SELECT d.id AS device, d.login AS login, a.id AS owner, a.email AS email FROM devices d JOIN accounts a ON a.id=d.owner WHERE d.digest=? AND d.revoked=0 AND d.expires>?",
    )
    .bind(await hash(secret), now)
    .first();
  if (
    typeof session?.device !== "string" ||
    typeof session.owner !== "string" ||
    typeof session.email !== "string" ||
    typeof session.login !== "string"
  )
    return reject(401);
  const user = await findUser(env, session.email);
  if (!user || user.version !== session.login) return reject(401);
  const owner = session.owner;
  // Refuse stale browser tabs even if a different account has a valid cookie.
  if (request.headers.get("X-Indent-Account") !== owner && cmd?.action !== "me")
    return reject();
  if (sync) return syncResponse(syncRepository(db, owner), body);
  switch (cmd!.action) {
    case "me": {
      const devices = await db
        .prepare(
          "SELECT id,label,expires FROM devices WHERE owner=? AND revoked=0 AND expires>? ORDER BY expires DESC",
        )
        .bind(owner, now)
        .all();
      const grants = await db
        .prepare(
          "SELECT id,label,root,expires,used FROM grants WHERE owner=? AND expires>? ORDER BY expires DESC",
        )
        .bind(owner, now)
        .all();
      return respond({
        id: owner,
        email: session.email,
        device: session.device,
        devices: devices.results,
        grants: grants.results,
        aiEnabled,
      });
    }
    case "logout":
    case "revoke": {
      const id = cmd!.action === "logout" ? session.device : cmd!.id;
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
        cmd!.root === "home" ||
        !(await db
          .prepare(
            "SELECT id FROM fragments WHERE owner=? AND id=? AND part=0 AND data!='null'",
          )
          .bind(owner, cmd!.root)
          .first())
      )
        return reject();
      const token = crypto.randomUUID() + crypto.randomUUID();
      await db.batch([
        db
          .prepare(
            "INSERT INTO grants(id,owner,digest,label,root,expires) VALUES(?,?,?,?,?,?)",
          )
          .bind(
            crypto.randomUUID(),
            owner,
            await hash(token),
            cmd!.label,
            cmd!.root,
            now + cmd!.days * 86400000,
          ),
      ]);
      return respond({ token });
    }
    case "remove":
      await db.batch([
        db
          .prepare("DELETE FROM grants WHERE owner=? AND id=?")
          .bind(owner, cmd!.id),
      ]);
      return respond({ ok: true });
  }
}
export async function aiRequest(
  db: Database,
  env: Settings,
  request: Request,
  body: unknown,
) {
  if (env.AI_ENABLED !== "true") return reject(401);
  const token = request.headers
    .get("Authorization")
    ?.match(/^Bearer ([a-f0-9-]{72})$/)?.[1];
  if (!token) return reject(401);
  const grant = await db
    .prepare(
      "SELECT g.id,g.owner,g.root,a.email FROM grants g JOIN accounts a ON a.id=g.owner WHERE g.digest=? AND g.expires>?",
    )
    .bind(await hash(token), Date.now())
    .first();
  if (
    typeof grant?.owner !== "string" ||
    typeof grant.root !== "string" ||
    !grant.root ||
    grant.root === "home" ||
    typeof grant.email !== "string" ||
    !allowed(env, grant.email)
  )
    return reject(401);
  const rpc = z
    .object({
      jsonrpc: z.literal("2.0"),
      id: z.union([z.string(), z.number()]).optional(),
      method: z.string(),
      params: z.record(z.string(), z.unknown()).optional(),
    })
    .safeParse(body);
  if (!rpc.success) return reject(400);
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
  return result ? respond(result) : new Response(null, { status: 204 });
}
