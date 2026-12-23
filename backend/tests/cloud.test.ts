import { readFileSync } from "node:fs";
import { beforeEach, afterEach, expect, it } from "vitest";
import { generateKeyPair, SignJWT, createLocalJWKSet, exportJWK } from "jose";
import { sqlite } from "../src/node/sqlite.ts";
import { cloud, type Bindings } from "../src/cloud.ts";
const pair = await generateKeyPair("RS256");
const keys = createLocalJWKSet({ keys: [await exportJWK(pair.publicKey)] });
const origin = "https://notes.example.org",
  issuer = "https://indent.cloudflareaccess.com";
let env: Bindings;
let db: ReturnType<typeof sqlite>;
beforeEach(() => {
  db = sqlite();
  for (const statement of readFileSync(
    new URL("../cloud.sql", import.meta.url),
    "utf8",
  )
    .split("\n")
    .filter((s) => s.startsWith("CREATE")))
    db.prepare(statement).run();
  env = {
    DB: db,
    APP_ORIGIN: origin,
    ACCESS_ISSUER: issuer,
    ACCESS_AUD: "web",
    ALLOWED_EMAILS: "a@test.org,b@test.org",
    AI_AUD: "ai",
    AI_CLIENT_ID: "client",
    ASSETS: {
      async fetch() {
        return new Response("shell");
      },
    },
  };
});
afterEach(() => db.close());
function sign(sub: string, extra: Record<string, unknown> = {}) {
  return new SignJWT({
    sub,
    email: sub + "@test.org",
    type: "app",
    iss: issuer,
    aud: "web",
    exp: Math.floor(Date.now() / 1000) + 3600,
    nonce: crypto.randomUUID(),
    ...extra,
  })
    .setIssuedAt()
    .setProtectedHeader({ alg: "RS256" })
    .sign(pair.privateKey);
}
function call(
  jwt: string,
  body: object,
  path = "/api/account",
  headers: Record<string, string> = {},
) {
  return cloud(
    new Request(origin + path, {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        "Cf-Access-Jwt-Assertion": jwt,
        Origin: origin,
        "Content-Type": "application/json",
        ...headers,
      },
    }),
    env,
    keys,
  );
}
async function login(sub: string) {
  const jwt = await sign(sub);
  const res = await call(jwt, { action: "login", label: "test" });
  expect(res.status).toBe(200);
  const cookie = res.headers.get("set-cookie");
  expect(cookie).toContain("HttpOnly; Secure; SameSite=Strict");
  const { id, device } = await res.json();
  const headers = { Cookie: cookie.split(";")[0], "X-Indent-Account": id };
  const request = (body: object, path?: string) =>
    call(jwt, body, path, headers);
  const sync = (body: object) => request(body, "/api/sync");
  return { jwt, id, device, headers, request, sync };
}
it("requires a signed Access application token, an invited account and same origin", async () => {
  for (const jwt of [
    "",
    await sign("c"),
    await sign("a", { aud: "other" }),
    await sign("a", { iss: "other" }),
    await sign("a", { exp: 1 }),
    await sign("a", { type: "org" }),
    (await sign("a")) + "bad",
  ]) {
    expect((await call(jwt, { action: "login", label: "test" })).status).toBe(
      401,
    );
  }
  expect((await cloud(new Request(origin), env, keys)).status).toBe(401);
  const a = await login("a");
  expect(
    (
      await call(a.jwt, { action: "me" }, "/api/account", {
        ...a.headers,
        Origin: "https://other.test",
      })
    ).status,
  ).toBe(403);
  expect(
    (await call(await sign("b"), { action: "head" }, "/api/sync", a.headers))
      .status,
  ).toBe(401);
  expect(
    (
      await call(a.jwt, { action: "head" }, "/api/sync", {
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
it("isolates revisions, data, replay receipts and device revocation", async () => {
  const a = await login("a"),
    b = await login("b"),
    other = await login("a");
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
  await a.request({ action: "revoke", id: other.device });
  expect((await other.sync({ action: "head" })).status).toBe(401);
  expect(
    (await call(other.jwt, { action: "login", label: "again" })).status,
  ).toBe(401);
  await a.request({ action: "logout" });
  expect((await a.request({ action: "me" })).status).toBe(401);
});
it("requires a separate Access service identity and a live scoped AI capability", async () => {
  const a = await login("a");
  await a.sync(push(a.id, "allowed"));
  const cmd = { action: "grant", label: "assistant", days: 7, root: "branch" };
  expect((await a.request({ ...cmd, root: "home" })).status).toBe(403);
  const { token } = await (await a.request(cmd)).json();
  const grant = (await (await a.request({ action: "me" })).json()).grants[0];
  expect(JSON.stringify(grant)).not.toContain(token);
  const jwt = await sign("", { aud: "ai", common_name: "client" });
  const headers = { Authorization: "Bearer " + token };
  const ai = (nodeId: string) =>
    call(
      jwt,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "get_subtree", arguments: { nodeId } },
      },
      "/api/ai",
      headers,
    );
  expect(
    (await call(jwt, { action: "head" }, "/api/sync", headers)).status,
  ).toBe(401);
  expect((await call(a.jwt, {}, "/api/ai", headers)).status).toBe(401);
  const content = await (await ai("branch")).text();
  expect(content).toContain("allowed");
  expect(content).not.toContain("private root");
  expect((await (await ai("sibling")).json()).result.isError).toBe(true);
  const b = await login("b");
  await b.request({ action: "remove", id: grant.id });
  expect((await ai("branch")).status).toBe(200);
  env.ALLOWED_EMAILS = "b@test.org";
  expect((await ai("branch")).status).toBe(401);
  env.ALLOWED_EMAILS = "a@test.org,b@test.org";
  await a.request({ action: "remove", id: grant.id });
  expect((await ai("branch")).status).toBe(401);
});

it("stops sync and AI reads when the device and grant expire", async () => {
  const a = await login("a");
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
  const jwt = await sign("", { aud: "ai", common_name: "client" });
  expect(
    (
      await call(
        jwt,
        { method: "tools/list", jsonrpc: "2.0", id: 1 },
        "/api/ai",
        { Authorization: "Bearer " + token },
      )
    ).status,
  ).toBe(401);
});
