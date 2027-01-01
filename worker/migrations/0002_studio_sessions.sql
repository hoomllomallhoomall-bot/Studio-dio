CREATE TABLE IF NOT EXISTS studio_sessions (
  id TEXT PRIMARY KEY,
  touch_code TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL,
  project_name TEXT NOT NULL,
  project_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_studio_sessions_touch_code ON studio_sessions(touch_code);
