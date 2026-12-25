-- Files can also belong to a studio task, which has no deliverable.
-- SQLite can't drop a NOT NULL, so the files table is rebuilt. Uploads that were
-- halfway through (upload_parts) are dropped with the old table and have to be sent again.
PRAGMA defer_foreign_keys = on;
CREATE TABLE files_new (
  id              TEXT PRIMARY KEY,
  deliverable_id  TEXT REFERENCES deliverables(id) ON DELETE CASCADE,
  task_id         TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  version_id      TEXT REFERENCES versions(id) ON DELETE CASCADE,
  category        TEXT NOT NULL CHECK (category IN ('review','working','final')),
  name            TEXT NOT NULL,
  mime            TEXT NOT NULL,
  size            INTEGER NOT NULL,
  store           TEXT NOT NULL DEFAULT 'r2',
  storage_key     TEXT NOT NULL UNIQUE,
  upload_id       TEXT,
  status          TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','ready')),
  uploaded_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
  released_at     INTEGER,
  CHECK ((category = 'review') = (version_id IS NOT NULL)),
  CHECK ((deliverable_id IS NULL) != (task_id IS NULL)),
  CHECK (task_id IS NULL OR category = 'working')
);
INSERT INTO files_new (id, deliverable_id, version_id, category, name, mime, size, store, storage_key, upload_id, status, uploaded_by, created_at, released_at)
  SELECT id, deliverable_id, version_id, category, name, mime, size, store, storage_key, upload_id, status, uploaded_by, created_at, released_at FROM files;
DROP TABLE files;
ALTER TABLE files_new RENAME TO files;
CREATE INDEX files_deliverable ON files(deliverable_id);
CREATE INDEX files_version ON files(version_id);
CREATE INDEX files_task ON files(task_id);
