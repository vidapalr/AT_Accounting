-- 130: One person in several roles (owner, 11 Dec 2026). A supplier can be linked to an investor when they are
-- the same person, so one statement shows both (kept as separate accounts: what we owe for bills, and the money
-- invested). Every payment to them can say which of their bank accounts it went to ("Paid to"), and one bank
-- transfer that pays several things (a supplier bill, capital back, profit) carries one transfer number.
-- Before this is run: no link, no "Paid to" and no "Pay a person" screen; everything else works as before.
-- Idempotent: safe to run more than once. No figures or posted entries change.

ALTER TABLE acct_suppliers ADD COLUMN IF NOT EXISTS funding_party_id BIGINT UNSIGNED NULL;
CREATE INDEX IF NOT EXISTS idx_suppliers_funding_party ON acct_suppliers (legal_business_id, funding_party_id);

ALTER TABLE acct_purchase_payments ADD COLUMN IF NOT EXISTS paid_to_bank_account_id BIGINT UNSIGNED NULL;
ALTER TABLE acct_purchase_payments ADD COLUMN IF NOT EXISTS transfer_no VARCHAR(30) NULL;
CREATE INDEX IF NOT EXISTS idx_purchase_payments_transfer ON acct_purchase_payments (legal_business_id, transfer_no);

ALTER TABLE acct_funding_transactions ADD COLUMN IF NOT EXISTS paid_to_bank_account_id BIGINT UNSIGNED NULL;
ALTER TABLE acct_funding_transactions ADD COLUMN IF NOT EXISTS transfer_no VARCHAR(30) NULL;
CREATE INDEX IF NOT EXISTS idx_funding_tx_transfer ON acct_funding_transactions (legal_business_id, transfer_no);
