-- Finance. Owner only: every route is behind requireOwner, and nothing here is joined into studio or client pages.
-- Money is always whole laari or cents, never decimals. Quantities are hundredths. Percentages are hundredths of a percent.

CREATE TABLE fin_settings (
  id               INTEGER PRIMARY KEY CHECK (id = 1),
  business_name    TEXT NOT NULL DEFAULT '',
  address          TEXT NOT NULL DEFAULT '',
  email            TEXT NOT NULL DEFAULT '',
  phone            TEXT NOT NULL DEFAULT '',
  tin              TEXT NOT NULL DEFAULT '',
  bank_mvr         TEXT NOT NULL DEFAULT '',
  bank_usd         TEXT NOT NULL DEFAULT '',
  gst_registered   INTEGER NOT NULL DEFAULT 0,
  gst_bp           INTEGER NOT NULL DEFAULT 800,
  quote_days       INTEGER NOT NULL DEFAULT 14,
  invoice_days     INTEGER NOT NULL DEFAULT 7,
  quote_terms      TEXT NOT NULL DEFAULT '',
  invoice_terms    TEXT NOT NULL DEFAULT '',
  website          TEXT NOT NULL DEFAULT '',
  tagline          TEXT NOT NULL DEFAULT '',
  pay_qr           TEXT,                          -- the text inside the PayMV QR code, exactly as the bank made it
  pay_qr_bits      TEXT                           -- the same code as squares, ready to draw
);
-- The same details as the last invoice layout in Zoho.
INSERT INTO fin_settings (id, business_name, address, website, tagline, quote_terms)
  VALUES (1, 'Kaotive Studios', 'Malé, Maldives', 'www.kaotive.com', 'Bringing ideas into focus', 'Includes 2 rounds of revisions.');

-- Numbers are handed out only when a document is issued, so there are never gaps.
CREATE TABLE fin_counters (
  kind    TEXT PRIMARY KEY CHECK (kind IN ('quote','invoice','credit','receipt')),
  prefix  TEXT NOT NULL,
  next    INTEGER NOT NULL DEFAULT 1 CHECK (next > 0)
);
-- Quotes carry on from the last one made in Zoho, KS-2026-0015.
INSERT INTO fin_counters (kind, prefix, next) VALUES ('quote','KS',16), ('invoice','INV',1), ('credit','CN',1), ('receipt','RCT',1);

-- Billing details are private to Finance, not part of the shared client record.
CREATE TABLE fin_clients (
  client_id     TEXT PRIMARY KEY REFERENCES clients(id),
  legal_name    TEXT,
  attention     TEXT,
  address       TEXT,
  tin           TEXT,
  email         TEXT,
  currency      TEXT NOT NULL DEFAULT 'MVR' CHECK (currency IN ('MVR','USD')),
  invoice_days  INTEGER            -- empty means the studio default
);

CREATE TABLE fin_retainers (
  id           TEXT PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES clients(id),
  title        TEXT NOT NULL,
  detail       TEXT,
  currency     TEXT NOT NULL CHECK (currency IN ('MVR','USD')),
  amount       INTEGER NOT NULL CHECK (amount > 0),
  next_on      TEXT NOT NULL,      -- first day of the next cycle, billed in advance
  day          INTEGER NOT NULL,   -- day of the month the cycle starts on
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE fin_docs (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL CHECK (kind IN ('quote','invoice','credit')),
  number          TEXT UNIQUE,
  status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','accepted','declined','void')),
  client_id       TEXT NOT NULL REFERENCES clients(id),
  project_id      TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title           TEXT NOT NULL,
  currency        TEXT NOT NULL CHECK (currency IN ('MVR','USD')),
  days            INTEGER NOT NULL DEFAULT 7,     -- quote: valid for. invoice: due in.
  issued_on       TEXT,
  due_on          TEXT,                           -- quote: valid until. invoice: due date.
  discount_kind   TEXT NOT NULL DEFAULT 'percent' CHECK (discount_kind IN ('percent','amount')),
  discount_value  INTEGER NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  tax_bp          INTEGER NOT NULL DEFAULT 0,
  subtotal        INTEGER NOT NULL DEFAULT 0,
  discount        INTEGER NOT NULL DEFAULT 0,
  tax             INTEGER NOT NULL DEFAULT 0,
  total           INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  terms           TEXT,
  schedule        TEXT,                           -- quote: JSON [{label, percent}]
  source_id       TEXT REFERENCES fin_docs(id),   -- invoice: its quote. credit note: its invoice.
  stage           INTEGER,                        -- which step of the quote's schedule this invoice bills
  retainer_id     TEXT REFERENCES fin_retainers(id),
  seller          TEXT,                           -- JSON copies, frozen when issued
  buyer           TEXT,
  sent_at         INTEGER,
  sent_to         TEXT,
  void_reason     TEXT,
  created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (status = 'draft' OR (number IS NOT NULL AND issued_on IS NOT NULL AND seller IS NOT NULL AND buyer IS NOT NULL))
);
CREATE INDEX fin_docs_client ON fin_docs(client_id);
CREATE INDEX fin_docs_source ON fin_docs(source_id);
-- Each step of a quote can be billed once.
CREATE UNIQUE INDEX fin_docs_stage ON fin_docs(source_id, stage) WHERE stage IS NOT NULL AND status != 'void';

CREATE TABLE fin_lines (
  id           TEXT PRIMARY KEY,
  doc_id       TEXT NOT NULL REFERENCES fin_docs(id) ON DELETE CASCADE,
  position     INTEGER NOT NULL,
  description  TEXT NOT NULL,
  detail       TEXT,
  qty          INTEGER NOT NULL CHECK (qty > 0),
  rate         INTEGER NOT NULL CHECK (rate >= 0),
  amount       INTEGER NOT NULL CHECK (amount >= 0)
);
CREATE INDEX fin_lines_doc ON fin_lines(doc_id);

-- Money in (each one is a numbered receipt) and money back.
CREATE TABLE fin_payments (
  id           TEXT PRIMARY KEY,
  invoice_id   TEXT NOT NULL REFERENCES fin_docs(id),
  kind         TEXT NOT NULL CHECK (kind IN ('payment','refund')),
  number       TEXT UNIQUE,
  amount       INTEGER NOT NULL CHECK (amount > 0),
  paid_on      TEXT NOT NULL,
  method       TEXT NOT NULL,
  reference    TEXT,
  balance_after INTEGER NOT NULL,  -- what the invoice still owed right after this
  sent_at      INTEGER,
  void_at      INTEGER,
  void_reason  TEXT,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK ((kind = 'payment') = (number IS NOT NULL))
);
CREATE INDEX fin_payments_invoice ON fin_payments(invoice_id);

-- The transfer slip a client sent, kept with the payment it proves.
CREATE TABLE fin_slips (
  id           TEXT PRIMARY KEY,
  payment_id   TEXT NOT NULL REFERENCES fin_payments(id),
  name         TEXT NOT NULL,
  mime         TEXT NOT NULL,
  size         INTEGER NOT NULL,
  hash         TEXT NOT NULL,
  storage_key  TEXT NOT NULL UNIQUE,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX fin_slips_payment ON fin_slips(payment_id);
CREATE INDEX fin_slips_hash ON fin_slips(hash);

-- What the studio spends, and money in that isn't from an invoice. Unlike invoices these stay editable.
CREATE TABLE fin_repeats (
  id           TEXT PRIMARY KEY,
  category     TEXT NOT NULL,
  title        TEXT NOT NULL,
  payee        TEXT,
  amount       INTEGER NOT NULL CHECK (amount > 0),
  currency     TEXT NOT NULL CHECK (currency IN ('MVR','USD')),
  method       TEXT NOT NULL,
  project_id   TEXT REFERENCES projects(id),
  next_on      TEXT NOT NULL,
  day          INTEGER NOT NULL,             -- day of the month it repeats on
  auto         INTEGER NOT NULL DEFAULT 0,   -- 1 when it's charged by itself, 0 when someone has to pay it
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE fin_entries (
  id           TEXT PRIMARY KEY,
  flow         TEXT NOT NULL DEFAULT 'out' CHECK (flow IN ('out','in')),
  category     TEXT NOT NULL,
  title        TEXT NOT NULL,
  payee        TEXT,
  amount       INTEGER NOT NULL CHECK (amount > 0),
  currency     TEXT NOT NULL CHECK (currency IN ('MVR','USD')),
  spent_on     TEXT NOT NULL,                -- the day it was paid or came in, or is due while paid = 0
  method       TEXT NOT NULL,
  note         TEXT,
  project_id   TEXT REFERENCES projects(id),
  repeat_id    TEXT REFERENCES fin_repeats(id),
  paid         INTEGER NOT NULL DEFAULT 1,
  receipt_key  TEXT,
  receipt_mime TEXT,
  receipt_size INTEGER,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX fin_entries_day ON fin_entries(spent_on);

CREATE TABLE fin_events (
  id          TEXT PRIMARY KEY,
  doc_id      TEXT REFERENCES fin_docs(id) ON DELETE CASCADE,
  client_id   TEXT,
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX fin_events_doc ON fin_events(doc_id);

-- One place that works out what is still owed.
CREATE VIEW fin_invoices AS
SELECT x.*, x.total - x.credited - x.paid AS balance FROM (
  SELECT d.*,
    COALESCE((SELECT SUM(k.total) FROM fin_docs k WHERE k.source_id = d.id AND k.kind = 'credit' AND k.status = 'issued'), 0) AS credited,
    COALESCE((SELECT SUM(CASE p.kind WHEN 'payment' THEN p.amount ELSE -p.amount END) FROM fin_payments p WHERE p.invoice_id = d.id AND p.void_at IS NULL), 0) AS paid
  FROM fin_docs d WHERE d.kind = 'invoice'
) x;

-- Issued documents are locked by the database itself, whatever the code does.
CREATE TRIGGER fin_docs_locked BEFORE UPDATE ON fin_docs
WHEN OLD.status != 'draft' AND (
  NEW.kind IS NOT OLD.kind OR NEW.number IS NOT OLD.number OR NEW.client_id IS NOT OLD.client_id OR NEW.title IS NOT OLD.title
  OR NEW.currency IS NOT OLD.currency OR NEW.issued_on IS NOT OLD.issued_on OR NEW.due_on IS NOT OLD.due_on
  OR NEW.subtotal IS NOT OLD.subtotal OR NEW.discount_kind IS NOT OLD.discount_kind OR NEW.discount_value IS NOT OLD.discount_value OR NEW.discount IS NOT OLD.discount OR NEW.tax_bp IS NOT OLD.tax_bp OR NEW.tax IS NOT OLD.tax
  OR NEW.total IS NOT OLD.total OR NEW.terms IS NOT OLD.terms OR NEW.schedule IS NOT OLD.schedule OR NEW.source_id IS NOT OLD.source_id
  OR NEW.seller IS NOT OLD.seller OR NEW.buyer IS NOT OLD.buyer OR NEW.status = 'draft')
BEGIN SELECT RAISE(ABORT, 'issued documents are locked'); END;
CREATE TRIGGER fin_docs_kept BEFORE DELETE ON fin_docs WHEN OLD.status != 'draft'
BEGIN SELECT RAISE(ABORT, 'issued documents are kept'); END;
CREATE TRIGGER fin_lines_no_insert BEFORE INSERT ON fin_lines WHEN (SELECT status FROM fin_docs WHERE id = NEW.doc_id) != 'draft'
BEGIN SELECT RAISE(ABORT, 'issued documents are locked'); END;
CREATE TRIGGER fin_lines_no_update BEFORE UPDATE ON fin_lines WHEN (SELECT status FROM fin_docs WHERE id = OLD.doc_id) != 'draft'
BEGIN SELECT RAISE(ABORT, 'issued documents are locked'); END;
CREATE TRIGGER fin_lines_no_delete BEFORE DELETE ON fin_lines WHEN (SELECT status FROM fin_docs WHERE id = OLD.doc_id) != 'draft'
BEGIN SELECT RAISE(ABORT, 'issued documents are locked'); END;
CREATE TRIGGER fin_payments_locked BEFORE UPDATE ON fin_payments
WHEN NEW.invoice_id IS NOT OLD.invoice_id OR NEW.kind IS NOT OLD.kind OR NEW.number IS NOT OLD.number OR NEW.amount IS NOT OLD.amount
  OR NEW.paid_on IS NOT OLD.paid_on OR NEW.method IS NOT OLD.method OR NEW.reference IS NOT OLD.reference OR NEW.balance_after IS NOT OLD.balance_after OR (OLD.void_at IS NOT NULL AND NEW.void_at IS NOT OLD.void_at)
BEGIN SELECT RAISE(ABORT, 'payments are locked'); END;
CREATE TRIGGER fin_payments_kept BEFORE DELETE ON fin_payments
BEGIN SELECT RAISE(ABORT, 'payments are kept'); END;

-- Final files can wait for the owner's go-ahead. The team sees "Release pending" and nothing about why.
ALTER TABLE projects ADD COLUMN release_hold INTEGER NOT NULL DEFAULT 0;
