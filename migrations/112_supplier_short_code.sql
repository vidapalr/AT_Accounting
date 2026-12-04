-- 112: A short code for each supplier (owner, 4 Dec 2026), put at the end of the readable SKUs of items bought
-- from them: Srujana Boutique -> SR, so Kurta, M, Red becomes KURTA-M-RED-SR.
-- Empty = the first two letters of the supplier's name. Changed on the supplier's page.
-- Idempotent. Nothing else changes; SKUs are renamed only when the owner presses "Give all items readable SKUs".

ALTER TABLE acct_suppliers ADD COLUMN IF NOT EXISTS short_code VARCHAR(4) NULL AFTER supplier_name;
