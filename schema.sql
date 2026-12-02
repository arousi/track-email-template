CREATE TABLE IF NOT EXISTS sent_emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tag TEXT NOT NULL UNIQUE,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  sent_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS opens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tag TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  user_agent TEXT,
  country TEXT,
  client_type TEXT DEFAULT 'unknown'
);

CREATE INDEX IF NOT EXISTS idx_opens_tag ON opens (tag);
