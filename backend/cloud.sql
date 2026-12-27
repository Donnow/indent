-- Dedicated cloud database. Legacy single-user tables are never exposed.
CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, subject TEXT UNIQUE NOT NULL, email TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, username TEXT COLLATE NOCASE, password_hash TEXT, role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('admin','user')), enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)), auth_version TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS account_username ON accounts(username);
CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(id), digest TEXT UNIQUE NOT NULL, login TEXT NOT NULL, label TEXT NOT NULL, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS device_owner ON devices(owner,expires);
CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(id), digest TEXT UNIQUE NOT NULL, label TEXT NOT NULL, root TEXT NOT NULL, expires INTEGER NOT NULL, used INTEGER, login TEXT);
CREATE INDEX IF NOT EXISTS grant_owner ON grants(owner,expires);
CREATE TABLE IF NOT EXISTS revisions(owner TEXT NOT NULL REFERENCES accounts(id), rev INTEGER NOT NULL, op TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(owner,rev), UNIQUE(owner,op));
CREATE TABLE IF NOT EXISTS fragments(owner TEXT NOT NULL REFERENCES accounts(id), id TEXT NOT NULL, part INTEGER NOT NULL, data TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY(owner,id,part));
CREATE INDEX IF NOT EXISTS fragment_revision ON fragments(owner,rev,id,part);
