CREATE TABLE IF NOT EXISTS queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_handle TEXT NOT NULL,
  text TEXT NOT NULL,
  thread_parts TEXT,
  links TEXT,
  score REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending_approval',
  telegram_message_id INTEGER,
  error TEXT,
  created_at TEXT NOT NULL,
  approved_at TEXT,
  published_at TEXT,
  expires_at TEXT NOT NULL,
  UNIQUE(platform, source_id)
);
CREATE INDEX IF NOT EXISTS idx_queue_status_expiry ON queue(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_queue_created ON queue(created_at);

CREATE TABLE IF NOT EXISTS seen (
  platform TEXT NOT NULL,
  source_id TEXT NOT NULL,
  normalized_url TEXT NOT NULL,
  seen_at TEXT NOT NULL,
  PRIMARY KEY(platform, source_id)
);
CREATE INDEX IF NOT EXISTS idx_seen_url ON seen(normalized_url);
CREATE INDEX IF NOT EXISTS idx_seen_time ON seen(seen_at);

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS run_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  fetched INTEGER NOT NULL DEFAULT 0,
  drafted INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  note TEXT
);