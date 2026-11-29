-- 102: What each division sells (its trade). Chosen when a division is created; its forms follow it.
-- Every division that exists today is clothing, so nothing changes for them.
-- Idempotent: safe to run more than once.

ALTER TABLE acct_divisions ADD COLUMN IF NOT EXISTS trade_type VARCHAR(20) NOT NULL DEFAULT 'CLOTHING';
