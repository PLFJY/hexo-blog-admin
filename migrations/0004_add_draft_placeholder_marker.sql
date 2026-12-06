ALTER TABLE drafts ADD COLUMN is_placeholder INTEGER NOT NULL DEFAULT 0;

UPDATE drafts SET is_placeholder = 1
WHERE revision = 1 AND markdown = '' AND title = '' AND source_relative_id IS NULL
  AND EXISTS (SELECT 1 FROM draft_assets WHERE draft_assets.draft_id = drafts.id);
