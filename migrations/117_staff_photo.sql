-- 117: A photo for each staff member (owner, 4 Dec 2026), shown on their home page, the branch page and the staff record.
-- Before it is run the home pages work and show initials; uploading a photo says to run this file.
-- Idempotent: safe to run more than once. No figures change.

ALTER TABLE acct_employees ADD COLUMN IF NOT EXISTS photo_key VARCHAR(60) NULL;
