import { readFileSync } from "node:fs";
import { beforeEach, afterEach, expect, it } from "vitest";
import { sqlite } from "../src/node/sqlite.ts";
import { cloud, type Bindings } from "../src/cloud.ts";
import { hashPasscode, resetRateLimit } from "../src/cloud/access.ts";

const origin = "https://notes.example.org";
const passA = "alpha-passcode-1234";
const passB = "bravo-passcode-5678";
const hashA = await hashPasscode(passA);
const hashB = await hashPasscode(passB);

let env: Bindings;
let db: ReturnType<typeof sqlite>;
beforeEach(() => {
  resetRateLimit();
  db = sqlite();
  for (const statement of readFileSync(
    new URL("../cloud.sql", import.meta.url),
    "utf8",
  )
    .split("\n")
    .filter((s) => s.startsWith("CREATE")))
    db.prepare(statement).run();
  for (const [name, hash, role] of [
    ["alice", hashA, "admin"],
    ["bravo", hashB, "user"],
  ]) {
    db.prepare(
      "INSERT INTO accounts(id,subject,email,created,username,password_hash,role,enabled,auth_version) VALUES(?,?,?,0,?,?,?,1,?)",
    )
      .bind(
        crypto.randomUUID(),
        name,
        name + "@test.org",
        name,
        hash,
        role,
        crypto.randomUUID(),
      )
      .run();
  }
  env = {
    DB: db,
    APP_ORIGIN: origin,

    AI_ENABLED: "true",
    ASSETS: {
      async fetch() {
        return new Response("shell");
      },
    },
  };
});
afterEach(() => db.close());

function call(
  body: object,
  path = "/api/account",
  headers: Record<string, string> = {},
) {
  return cloud(
    new Request(origin + path, {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...headers,
      },
    }),
    env,
  );
}
async function login(password: string, ip = "198.51.100.1") {
  const res = await call(
    {
      action: "login",
      username: password === passB ? "bravo" : "alice",
      password,
      label: "test",
    },
    "/api/account",
    { "CF-Connecting-IP": ip },
  );
  expect(res.status).toBe(200);
  const cookie = res.headers.get("set-cookie");
  expect(cookie).toContain("HttpOnly; Secure; SameSite=Strict");
  expect(cookie).toContain("Max-Age=2592000");
  const { id, device } = await res.json();
  const headers = { Cookie: cookie!.split(";")[0], "X-Indent-Account": id };
  const request = (body: object, path?: string) => call(body, path, headers);
  const sync = (body: object) => request(body, "/api/sync");
  return { id, device, headers, request, sync };
}

it("serves the static shell and enforces passcode, origin, account header and rate limits", async () => {
  expect((await cloud(new Request(origin), env)).status).toBe(200);
  expect(
    (await cloud(new Request(origin, { method: "POST" }), env)).status,
  ).toBe(403);
  expect((await call({ action: "me" })).status).toBe(401);
  expect((await call({ action: "head" }, "/api/sync")).status).toBe(401);

  for (const password of ["wrong", "alpha-passcode-123", " "]) {
    expect(
      (
        await call({
          action: "login",
          username: "alice",
          password,
          label: "test",
        })
      ).status,
    ).toBe(401);
  }
  expect(
    (
      await call({
        action: "login",
        username: "alice",
        password: "",
        label: "test",
      })
    ).status,
  ).toBe(400);

  // Rate-limit repeated failures per client IP without blocking other IPs.
  for (let i = 0; i < 8; i++) {
    expect(
      (
        await call(
          {
            action: "login",
            username: "alice",
            password: "bad",
            label: "test",
          },
          "/api/account",
          {
            "CF-Connecting-IP": "203.0.113.9",
          },
        )
      ).status,
    ).toBe(401);
  }
  expect(
    (
      await call(
        { action: "login", username: "alice", password: passA, label: "test" },
        "/api/account",
        {
          "CF-Connecting-IP": "203.0.113.9",
        },
      )
    ).status,
  ).toBe(429);

  const a = await login(passA, "203.0.113.10");
  expect(
    (
      await call({ action: "me" }, "/api/account", {
        ...a.headers,
        Origin: "https://other.test",
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await call({ action: "head" }, "/api/sync", {
        ...a.headers,
        "X-Indent-Account": "wrong",
      })
    ).status,
  ).toBe(403);
  expect(
    (await a.sync({ action: "head" })).headers.get("Cache-Control"),
  ).toContain("no-store");
});

const op = crypto.randomUUID();
function push(id: string, text: string) {
  return {
    action: "push",
    id,
    op,
    cursor: 0,
    entries: [
      [
        "home",
        {
          id: "home",
          p: null as null,
          c: ["branch", "sibling"],
          t: "private root",
        },
      ],
      ["branch", { id: "branch", p: "home", c: [] as string[], t: text }],
      ["sibling", { id: "sibling", p: "home", c: [] as string[], t: "hidden" }],
    ],
  };
}

it("isolates revisions, data, replay receipts, single-device revocation and passcode rotation", async () => {
  const a = await login(passA),
    b = await login(passB),
    other = await login(passA);
  expect(a.id).toBe(other.id);
  expect(a.id).not.toBe(b.id);
  expect(await (await a.sync(push(a.id, "Alice"))).json()).toEqual({ ack: 1 });
  expect(
    await (await b.sync({ action: "receipt", id: b.id, op })).json(),
  ).toEqual({ ack: null });
  expect((await b.sync({ action: "pull", cursor: 0, id: a.id })).status).toBe(
    412,
  );
  expect(await (await b.sync(push(b.id, "Bob"))).json()).toEqual({ ack: 1 });
  for (const u of [a, b, a]) {
    const r = await (
      await u.sync({ action: "pull", cursor: 0, id: u.id })
    ).text();
    expect(r).toContain(u === a ? "Alice" : "Bob");
    expect(r).not.toContain(u === a ? "Bob" : "Alice");
  }
  await b.request({ action: "revoke", id: other.device });
  expect((await other.request({ action: "me" })).status).toBe(200);
  // Revoking one device invalidates only that device, keeping the current device active.
  await a.request({ action: "revoke", id: other.device });
  expect((await other.sync({ action: "head" })).status).toBe(401);
  expect((await a.request({ action: "me" })).status).toBe(200);

  // Rotating passcode invalidates old sessions while preserving the account ID and notes.
  const rotatedPass = "alpha-rotated-9999";
  expect(
    (
      await a.request({
        action: "password",
        current: passA,
        password: rotatedPass,
      })
    ).status,
  ).toBe(200);
  expect((await a.request({ action: "me" })).status).toBe(401);
  const relogin = await login(rotatedPass);
  expect(relogin.id).toBe(a.id);
  expect(
    await (
      await relogin.sync({ action: "pull", cursor: 0, id: relogin.id })
    ).text(),
  ).toContain("Alice");

  await relogin.request({ action: "logout" });
  expect((await relogin.request({ action: "me" })).status).toBe(401);
});

it("gates /api/ai behind AI_ENABLED and a live scoped AI capability", async () => {
  const a = await login(passA);
  await a.sync(push(a.id, "allowed"));
  const cmd = { action: "grant", label: "assistant", days: 7, root: "branch" };
  expect((await a.request({ ...cmd, root: "home" })).status).toBe(403);
  const { token } = await (await a.request(cmd)).json();
  const grant = (await (await a.request({ action: "me" })).json()).grants[0];
  expect(JSON.stringify(grant)).not.toContain(token);
  const headers = { Authorization: "Bearer " + token };
  const ai = (nodeId: string) =>
    call(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "get_subtree", arguments: { nodeId } },
      },
      "/api/ai",
      headers,
    );
  expect((await call({ action: "head" }, "/api/sync", headers)).status).toBe(
    401,
  );
  expect((await call({}, "/api/ai", a.headers)).status).toBe(401);
  const content = await (await ai("branch")).text();
  expect(content).toContain("allowed");
  expect(content).not.toContain("private root");
  expect((await (await ai("sibling")).json()).result.isError).toBe(true);
  const b = await login(passB);
  await b.request({ action: "remove", id: grant.id });
  expect((await ai("branch")).status).toBe(200);
  env.AI_ENABLED = "";
  expect((await ai("branch")).status).toBe(401);
  env.AI_ENABLED = "true";
  db.prepare("UPDATE accounts SET enabled=0 WHERE username='alice'").run();
  expect((await ai("branch")).status).toBe(401);
  db.prepare("UPDATE accounts SET enabled=1 WHERE username='alice'").run();
  await a.request({ action: "remove", id: grant.id });
  expect((await ai("branch")).status).toBe(401);
});

it("stops sync and AI reads when the device and grant expire", async () => {
  const a = await login(passA);
  await a.sync(push(a.id, "test"));
  const { token } = await (
    await a.request({
      action: "grant",
      root: "branch",
      label: "assistant",
      days: 1,
    })
  ).json();
  db.prepare("UPDATE devices SET expires=0").run();
  db.prepare("UPDATE grants SET expires=0").run();
  expect((await a.sync({ action: "head" })).status).toBe(401);
  expect(
    (
      await call({ method: "tools/list", jsonrpc: "2.0", id: 1 }, "/api/ai", {
        Authorization: "Bearer " + token,
      })
    ).status,
  ).toBe(401);
});

it("restricts management to admins and never exposes stored credentials", async () => {
  const admin = await login(passA),
    user = await login(passB);
  const create = {
    action: "create",
    username: "Third",
    email: "Third@example.org",
    password: passA,
    role: "admin",
  };
  for (const cmd of [
    create,
    { action: "users" },
    { action: "reset", id: admin.id, password: passB },
    { action: "enable", id: user.id, enabled: false },
  ]) {
    expect((await call(cmd)).status).toBe(401);
    expect((await user.request(cmd)).status).toBe(403);
  }
  expect((await admin.request({ ...create, password: "short" })).status).toBe(
    400,
  );
  expect((await admin.request(create)).status).toBe(200);
  expect(
    (
      await admin.request({
        ...create,
        username: "third",
        email: "different@test.org",
      })
    ).status,
  ).toBe(409);
  expect(
    (await admin.request({ ...create, username: "different" })).status,
  ).toBe(409);
  const { users } = await (await admin.request({ action: "users" })).json();
  expect(users).toHaveLength(3);
  expect(users).toContainEqual({
    id: expect.any(String),
    role: "user",
    email: "third@example.org",
    username: "third",
    enabled: 1,
  });
  expect(JSON.stringify(users)).not.toMatch(/password|pbkdf2|auth_version/);
  expect(
    (await admin.request({ action: "enable", id: admin.id, enabled: false }))
      .status,
  ).toBe(409);
  expect(
    (await admin.request({ action: "reset", id: admin.id, password: passB }))
      .status,
  ).toBe(409);
  expect(
    (
      await user.request({
        action: "password",
        current: "wrong",
        password: passA,
      })
    ).status,
  ).toBe(400);
  expect((await user.request({ action: "me" })).status).toBe(200);
});
it("keeps notes and permanently expires devices and AI grants across disable, re-enable and password reset", async () => {
  const admin = await login(passA),
    user = await login(passB);
  await user.sync(push(user.id, "saved"));
  const { token } = await (
    await user.request({
      action: "grant",
      label: "reader",
      root: "branch",
      days: 1,
    })
  ).json();
  const ai = () =>
    call({ jsonrpc: "2.0", id: 1, method: "tools/list" }, "/api/ai", {
      Authorization: "Bearer " + token,
    });
  expect((await ai()).status).toBe(200);
  const enable = (enabled: boolean) =>
    admin.request({ action: "enable", id: user.id, enabled });
  expect((await enable(false)).status).toBe(200);
  const attempt = (password: string) =>
    call({ action: "login", username: "BRAVO", label: "test", password });
  expect((await attempt(passB)).status).toBe(401);
  expect((await enable(true)).status).toBe(200);
  expect((await ai()).status).toBe(401);
  expect((await user.sync({ action: "head" })).status).toBe(401);
  const active = await login(passB);
  expect(
    (await (await active.request({ action: "me" })).json()).grants,
  ).toEqual([]);
  expect(
    (await admin.request({ action: "reset", id: user.id, password: passA }))
      .status,
  ).toBe(200);
  expect((await active.request({ action: "me" })).status).toBe(401);
  expect((await attempt(passB)).status).toBe(401);
  expect((await (await attempt(passA)).json()).id).toBe(user.id);
  expect(
    db.prepare("SELECT rev FROM revisions WHERE owner=?").bind(user.id).first()
      ?.rev,
  ).toBe(1);
});
it("rejects anonymous sync before consuming a large request", async () => {
  const req = new Request(origin + "/api/sync", {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      "Content-Length": "110000000",
    },
    body: "{}",
  });
  expect((await cloud(req, env)).status).toBe(401);
  expect(req.bodyUsed).toBe(false);
});
