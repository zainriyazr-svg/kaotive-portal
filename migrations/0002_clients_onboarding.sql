-- Week 1–2: client social/ad accounts and onboarding answers

-- Account records only. NEVER store passwords here: Meta access goes through
-- Business Manager partner access; shared passwords live in Bitwarden.
CREATE TABLE social_accounts (
  id          TEXT PRIMARY KEY,
  client_id   TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  platform    TEXT NOT NULL CHECK (platform IN ('facebook','instagram','tiktok','meta_ads','google_business','youtube','linkedin','website','other')),
  handle      TEXT,          -- page name, @handle or ad account ID
  url         TEXT,
  access      TEXT NOT NULL DEFAULT 'pending' CHECK (access IN ('pending','partner','bitwarden','not_needed')),
  notes       TEXT,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX social_client ON social_accounts(client_id);

CREATE TABLE onboarding (
  client_id     TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  answers       TEXT NOT NULL DEFAULT '{}',   -- JSON, keyed by question id
  status        TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','submitted')),
  submitted_at  INTEGER,
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
