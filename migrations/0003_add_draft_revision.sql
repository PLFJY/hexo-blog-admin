ALTER TABLE drafts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE drafts ADD COLUMN operation_token TEXT;
ALTER TABLE drafts ADD COLUMN publish_token TEXT;
ALTER TABLE drafts ADD COLUMN publish_started_at TEXT;
