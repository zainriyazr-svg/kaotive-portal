-- Projects, deliverables, versions, files, comments, decisions, share links, audit trail.

-- 1. More roles. SQLite can't change a CHECK, so the users table is rebuilt.
--    Everyone is logged out once by this migration (sessions reference users).
PRAGMA defer_foreign_keys = on;
CREATE TABLE users_new (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name        TEXT NOT NULL,
  -- owner: everything. team: all studio work, no finance. reviewer: view and comment internally.
  -- freelancer: assigned work only. client: own published work only.
  role        TEXT NOT NULL CHECK (role IN ('owner','team','reviewer','freelancer','client')),
  client_id   TEXT REFERENCES clients(id) ON DELETE CASCADE,
  active      INTEGER NOT NULL DEFAULT 1,
  last_login  INTEGER,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK ((role = 'client') = (client_id IS NOT NULL))
);
INSERT INTO users_new SELECT id, email, name, role, client_id, active, last_login, created_at FROM users;
DELETE FROM sessions;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
CREATE INDEX users_client ON users(client_id);

-- 2. Per-client setting: does work need the client's approval by default?
ALTER TABLE clients ADD COLUMN review_required INTEGER NOT NULL DEFAULT 1;

-- 3. Client > project (or retainer cycle) > deliverable
CREATE TABLE projects (
  id          TEXT PRIMARY KEY,
  client_id   TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'project' CHECK (kind IN ('project','retainer')),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed')),
  due_on      TEXT,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX projects_client ON projects(client_id);

CREATE TABLE deliverables (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title               TEXT NOT NULL,
  type                TEXT NOT NULL DEFAULT 'other',
  brief               TEXT,
  stage               TEXT NOT NULL DEFAULT 'todo'
                      CHECK (stage IN ('todo','in_progress','internal_review','client_review','approved','delivered')),
  -- Exceptions are kept apart from the normal stages.
  hold                TEXT CHECK (hold IN ('blocked','on_hold')),
  hold_reason         TEXT,
  cancelled_at        INTEGER,
  cancel_reason       TEXT,
  assignee_id         TEXT REFERENCES users(id) ON DELETE SET NULL,
  external_name       TEXT,          -- freelancer without a login
  due_on              TEXT,          -- YYYY-MM-DD
  current_version_id  TEXT,          -- latest version, draft or submitted
  created_by          TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at          INTEGER NOT NULL DEFAULT (unixepoch()),
  delivered_at        INTEGER
);
CREATE INDEX deliverables_project ON deliverables(project_id);
CREATE INDEX deliverables_stage ON deliverables(stage);
CREATE INDEX deliverables_assignee ON deliverables(assignee_id);

-- A version is editable until submitted_at is set, then locked for good.
CREATE TABLE versions (
  id              TEXT PRIMARY KEY,
  deliverable_id  TEXT NOT NULL REFERENCES deliverables(id) ON DELETE CASCADE,
  number          INTEGER NOT NULL,
  caption         TEXT,
  link_url        TEXT,
  created_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
  submitted_at    INTEGER,
  published_at    INTEGER,           -- set once it has been sent to the client
  published_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (deliverable_id, number)
);

CREATE TABLE files (
  id              TEXT PRIMARY KEY,
  deliverable_id  TEXT NOT NULL REFERENCES deliverables(id) ON DELETE CASCADE,
  version_id      TEXT REFERENCES versions(id) ON DELETE CASCADE,
  category        TEXT NOT NULL CHECK (category IN ('review','working','final')),
  name            TEXT NOT NULL,
  mime            TEXT NOT NULL,
  size            INTEGER NOT NULL,
  store           TEXT NOT NULL DEFAULT 'r2',   -- lets old files move to another provider later
  storage_key     TEXT NOT NULL UNIQUE,
  upload_id       TEXT,
  status          TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','ready')),
  uploaded_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
  released_at     INTEGER,                      -- set when the client may download it
  CHECK ((category = 'review') = (version_id IS NOT NULL))
);
CREATE INDEX files_deliverable ON files(deliverable_id);
CREATE INDEX files_version ON files(version_id);

CREATE TABLE upload_parts (
  file_id  TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  part     INTEGER NOT NULL,
  etag     TEXT NOT NULL,
  PRIMARY KEY (file_id, part)
);

CREATE TABLE comments (
  id              TEXT PRIMARY KEY,
  deliverable_id  TEXT NOT NULL REFERENCES deliverables(id) ON DELETE CASCADE,
  version_id      TEXT REFERENCES versions(id) ON DELETE SET NULL,
  visibility      TEXT NOT NULL CHECK (visibility IN ('internal','client')),
  author_id       TEXT REFERENCES users(id) ON DELETE SET NULL,
  author_name     TEXT NOT NULL,
  body            TEXT NOT NULL,
  created_at      INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX comments_deliverable ON comments(deliverable_id);

-- Every decision belongs to one exact version.
CREATE TABLE decisions (
  id              TEXT PRIMARY KEY,
  deliverable_id  TEXT NOT NULL REFERENCES deliverables(id) ON DELETE CASCADE,
  version_id      TEXT NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  decision        TEXT NOT NULL CHECK (decision IN ('approved','changes','exempt')),
  source          TEXT NOT NULL CHECK (source IN ('portal','link','external','studio')),
  by_user         TEXT REFERENCES users(id) ON DELETE SET NULL,
  by_name         TEXT NOT NULL,      -- who decided
  note            TEXT,               -- what they said
  channel         TEXT,               -- external approvals: WhatsApp, call, email...
  evidence        TEXT,               -- external approvals: team only
  decided_on      TEXT,               -- external approvals: the day it happened
  recorded_by     TEXT,               -- external approvals and exemptions: who recorded it
  created_at      INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX decisions_deliverable ON decisions(deliverable_id);

-- Links for clients without a login. Only the token's hash is stored.
CREATE TABLE share_links (
  id              TEXT PRIMARY KEY,
  token_hash      TEXT NOT NULL UNIQUE,
  deliverable_id  TEXT NOT NULL REFERENCES deliverables(id) ON DELETE CASCADE,
  version_id      TEXT REFERENCES versions(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN ('review','download')),
  recipient       TEXT NOT NULL,
  created_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at      INTEGER NOT NULL,
  revoked_at      INTEGER
);
CREATE INDEX share_links_deliverable ON share_links(deliverable_id);

-- Audit trail (team only).
CREATE TABLE events (
  id              TEXT PRIMARY KEY,
  deliverable_id  TEXT REFERENCES deliverables(id) ON DELETE CASCADE,
  actor           TEXT NOT NULL,
  action          TEXT NOT NULL,
  created_at      INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX events_deliverable ON events(deliverable_id);
