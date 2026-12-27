-- Run once on a backed-up v1 private database while the old Worker is stopped.
ALTER TABLE accounts ADD COLUMN username TEXT COLLATE NOCASE;
ALTER TABLE accounts ADD COLUMN password_hash TEXT;
ALTER TABLE accounts ADD COLUMN role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('admin','user'));
ALTER TABLE accounts ADD COLUMN enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1));
ALTER TABLE accounts ADD COLUMN auth_version TEXT;
CREATE UNIQUE INDEX account_username ON accounts(username);
ALTER TABLE grants ADD COLUMN login TEXT;
