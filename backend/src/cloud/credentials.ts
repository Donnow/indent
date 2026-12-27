import { z } from "zod";
import type { Database } from "../storage/repository.ts";
import { hashPasscode, verifyPasscode } from "./access.ts";

export const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_.-]{2,31}$/);
export const email = z.email().toLowerCase().max(254);
export const newPassword = z
  .string()
  .max(256)
  .refine((value) => Array.from(value.trim()).length >= 15);
export const management = [
  z.object({
    action: z.literal("password"),
    current: z.string().min(1).max(256),
    password: newPassword,
  }),
  z.object({ action: z.literal("users") }),
  z.object({
    action: z.literal("create"),
    username,
    email,
    password: newPassword,
  }),
  z.object({ action: z.literal("reset"), id: z.uuid(), password: newPassword }),
  z.object({ action: z.literal("enable"), id: z.uuid(), enabled: z.boolean() }),
] as const;
type Command = z.infer<(typeof management)[number]>;
export async function manage(
  db: Database,
  cmd: Command,
  owner: string,
  version: string,
  role: string,
) {
  const conflict = () =>
    Response.json({ error: "账号状态已变化，请刷新后重试" }, { status: 409 });
  const denied = () =>
    Response.json({ error: "没有操作权限" }, { status: 403 });
  const next = crypto.randomUUID();
  if (cmd.action === "password") {
    const user = await db
      .prepare(
        "SELECT password_hash FROM accounts WHERE id=? AND enabled=1 AND auth_version=?",
      )
      .bind(owner, version)
      .first();
    if (!(await verifyPasscode(user?.password_hash, cmd.current)))
      return Response.json({ error: "当前密码不正确" }, { status: 400 });
    if (cmd.current === cmd.password)
      return Response.json(
        { error: "新密码不能与当前密码相同" },
        { status: 400 },
      );
    const updated = await db
      .prepare(
        "UPDATE accounts SET password_hash=?, auth_version=? WHERE id=? AND auth_version=? AND enabled=1 RETURNING id",
      )
      .bind(await hashPasscode(cmd.password), next, owner, version)
      .first();
    return updated ? Response.json({ ok: true }) : conflict();
  }
  if (role !== "admin") return denied();
  if (cmd.action === "users") {
    const users = await db
      .prepare(
        "SELECT id,username,email,role,enabled FROM accounts WHERE username IS NOT NULL ORDER BY role,username",
      )
      .all();
    return Response.json({ users: users.results });
  }
  // Recheck administrator authority at write time, including after hashing.
  const authorized =
    "EXISTS (SELECT 1 FROM accounts WHERE id=? AND role='admin' AND enabled=1 AND auth_version=?)";
  if (cmd.action === "create") {
    const id = crypto.randomUUID();
    const created = await db
      .prepare(
        "INSERT INTO accounts(id,subject,email,created,username,password_hash,auth_version,enabled) SELECT ?,?,?,?,?,?,?,1 WHERE " +
          authorized +
          " ON CONFLICT DO NOTHING RETURNING id",
      )
      .bind(
        id,
        "local:" + cmd.email,
        cmd.email,
        Date.now(),
        cmd.username,
        await hashPasscode(cmd.password),
        next,
        owner,
        version,
      )
      .first();
    return created
      ? Response.json({ id })
      : Response.json(
          { error: "用户名或邮箱已占用，或管理员会话已失效" },
          { status: 409 },
        );
  }
  const target =
    " WHERE id=? AND role='user' AND username IS NOT NULL AND " + authorized;
  const updated =
    cmd.action === "reset"
      ? await db
          .prepare(
            "UPDATE accounts SET password_hash=?, auth_version=?" +
              target +
              " AND enabled=1 RETURNING id",
          )
          .bind(await hashPasscode(cmd.password), next, cmd.id, owner, version)
          .first()
      : await db
          .prepare(
            "UPDATE accounts SET enabled=?, auth_version=?" +
              target +
              " AND enabled<>? RETURNING id",
          )
          .bind(
            Number(cmd.enabled),
            next,
            cmd.id,
            owner,
            version,
            Number(cmd.enabled),
          )
          .first();
  return updated ? Response.json({ ok: true }) : conflict();
}
