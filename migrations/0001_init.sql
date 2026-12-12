-- Kaotive portal: core tables (week 1)

CREATE TABLE clients (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,              -- business / brand name
  contact_name  TEXT,
  phone         TEXT,                       -- WhatsApp number
  country       TEXT DEFAULT 'MV',
  onboarding    TEXT NOT NULL DEFAULT 'standard' CHECK (onboarding IN ('standard','light','international')),
  stage         TEXT NOT NULL DEFAULT 'onboarding' CHECK (stage IN ('onboarding','active','paused','completed')),
  notes         TEXT,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Everyone who can log in: Zain + partner (team) and client reviewers (max 2 per client, enforced in code).
CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('owner','team','client')),
  client_id   TEXT REFERENCES clients(id) ON DELETE CASCADE,
  active      INTEGER NOT NULL DEFAULT 1,
  last_login  INTEGER,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK ((role = 'client') = (client_id IS NOT NULL))
);
CREATE INDEX users_client ON users(client_id);

-- One-time email login codes (only the SHA-256 hash is stored).
CREATE TABLE login_codes (
  email       TEXT PRIMARY KEY COLLATE NOCASE,
  code_hash   TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  sent_at     INTEGER NOT NULL
);

-- Sessions (cookie holds a random token; only its hash is stored).
CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX sessions_user ON sessions(user_id);
