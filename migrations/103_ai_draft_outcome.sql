-- 103: Assistant drafts show what really happened when approved (review AI-01).
-- status now also PROCESSING (being saved) and FAILED (not saved, can be approved again);
-- result_link points at the record that was made. Idempotent: safe to run more than once.

ALTER TABLE acct_ai_drafts ADD COLUMN IF NOT EXISTS result_link VARCHAR(300) NULL;
ALTER TABLE acct_ai_drafts ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0;
