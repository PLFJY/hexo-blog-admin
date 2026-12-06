CREATE TABLE IF NOT EXISTS publish_operations (
  operation_id TEXT PRIMARY KEY,
  operation_kind TEXT NOT NULL,
  document_id TEXT NOT NULL,
  generation_id TEXT NOT NULL,
  expected_revision INTEGER NOT NULL,
  relative_id TEXT NOT NULL,
  asset_fingerprint TEXT NOT NULL,
  binding TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  commit_sha TEXT,
  markdown_sha TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
