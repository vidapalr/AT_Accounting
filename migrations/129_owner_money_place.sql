-- 129: Owner money by place (owner, 11 Dec 2026). "Owner money in and out" can now say which division or branch
-- the money was for, so Investors and owner > Money in each place shows what the owner put into, and took back
-- from, each place. Both empty = the group as a whole. Entries made before this file stay "Group" until the owner
-- sets their place (each change is written to the change history).
-- The books are not changed: the entry in the books stays as it was; the place is used for the report only.
-- Before this is run the page works as before and the place choice is hidden. Idempotent: safe to run more than once.

ALTER TABLE acct_owner_money ADD COLUMN IF NOT EXISTS division_id BIGINT UNSIGNED NULL;
ALTER TABLE acct_owner_money ADD COLUMN IF NOT EXISTS branch_id BIGINT UNSIGNED NULL;
CREATE INDEX IF NOT EXISTS idx_owner_money_place ON acct_owner_money (legal_business_id, division_id, branch_id);
