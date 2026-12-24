-- Tasks: small steps inside a deliverable, or studio jobs that belong to no client.
-- Clients never see these.
CREATE TABLE tasks (
  id              TEXT PRIMARY KEY,
  deliverable_id  TEXT REFERENCES deliverables(id) ON DELETE CASCADE,  -- empty for a studio task
  title           TEXT NOT NULL,
  note            TEXT,
  assignee_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
  external_name   TEXT,          -- freelancer without a login
  due_on          TEXT,          -- YYYY-MM-DD
  done_at         INTEGER,
  done_by         TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX tasks_deliverable ON tasks(deliverable_id);
CREATE INDEX tasks_open ON tasks(done_at, due_on);
