-- 127: Written chapters of the bank project report (DPR): business, market, strategy, expansion, manufacturing,
-- team, risks, compliance (owner, 9 Dec 2026). Chapters left as the app's draft are not stored.
-- Before this is run the report shows the drafts but cannot save your own wording (it says so).
-- Idempotent: safe to run more than once. No figures or posted entries change.

ALTER TABLE acct_bank_reports ADD COLUMN IF NOT EXISTS chapters_json MEDIUMTEXT NULL;
