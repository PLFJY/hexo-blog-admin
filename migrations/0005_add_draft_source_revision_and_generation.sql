ALTER TABLE drafts ADD COLUMN source_revision TEXT;
ALTER TABLE drafts ADD COLUMN generation_id TEXT;

UPDATE drafts
SET generation_id = lower(hex(randomblob(16)))
WHERE generation_id IS NULL OR generation_id = '';
