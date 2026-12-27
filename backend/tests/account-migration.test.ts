import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { accountSQL } from "../../scripts/admin.mjs";
import { verifyPasscode } from "../src/cloud/access.ts";

it("attaches existing notes exactly once and recovers only the administrator", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE accounts(id TEXT PRIMARY KEY,subject TEXT UNIQUE NOT NULL,email TEXT UNIQUE NOT NULL,created INTEGER NOT NULL);
 CREATE TABLE grants(id TEXT PRIMARY KEY,owner TEXT, digest TEXT,label TEXT,root TEXT,expires INTEGER,used INTEGER);
 CREATE TABLE revisions(owner TEXT, rev INTEGER);
 INSERT INTO accounts VALUES('old','local:old@test.org','old@test.org',1);
 INSERT INTO accounts VALUES('other','local:other@test.org','other@test.org',2);
 INSERT INTO revisions VALUES('old',17);`);
    db.exec(
      readFileSync(
        new URL("../cloud-accounts-v2.sql", import.meta.url),
        "utf8",
      ),
    );
    expect(db.prepare("SELECT id FROM accounts WHERE enabled=1").all()).toEqual(
      [],
    );
    const password = "a test password for migration";
    const attach = await accountSQL(
      "attach",
      "owner",
      "old@test.org",
      "admin",
      password,
    );
    db.exec(attach.sql);
    const read = () =>
      db
        .prepare(
          "SELECT id,auth_version,password_hash,role,rev FROM accounts JOIN revisions ON owner=id WHERE enabled=1",
        )
        .get();
    expect(read()).toMatchObject({
      id: "old",
      role: "admin",
      rev: 17,
      auth_version: attach.version,
    });
    db.exec(
      (
        await accountSQL(
          "create",
          "second",
          "second@test.org",
          undefined,
          password,
        )
      ).sql,
    );
    db.exec(
      (await accountSQL("attach", "other", "other@test.org", "user", password))
        .sql,
    );
    expect(
      db.prepare("SELECT count(*) AS n FROM accounts WHERE enabled=1").get()?.n,
    ).toBe(2);
    const reset = await accountSQL(
      "reset",
      "owner",
      undefined,
      undefined,
      password + " changed",
    );
    db.exec(reset.sql);
    db.exec(attach.sql);
    expect(read()?.auth_version).toBe(reset.version);
    expect(
      await verifyPasscode(read()?.password_hash, password + " changed"),
    ).toBe(true);
    db.exec(
      (
        await accountSQL(
          "reset",
          "other",
          undefined,
          undefined,
          password + " changed",
        )
      ).sql,
    );
    expect(
      await verifyPasscode(
        db
          .prepare("SELECT password_hash FROM accounts WHERE username='other'")
          .get()?.password_hash,
        password,
      ),
    ).toBe(true);
  } finally {
    db.close();
  }
});
