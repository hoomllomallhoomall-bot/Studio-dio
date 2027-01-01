CREATE TABLE IF NOT EXISTS api_credentials (
  id TEXT PRIMARY KEY NOT NULL,
  iv TEXT NOT NULL,
  api_key_ciphertext TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS api_credentials_expires_at_idx ON api_credentials (expires_at);
