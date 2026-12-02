-- 109: Who sold each bill (tracker 1.25, phase D start; owner 2 Dec 2026).
-- Every bill made before this file counts as sold by the owner. From now on the billing screen asks
-- "Sold by": the owner or a staff member, for each person's sales, targets and ROI.
-- Idempotent: safe to run more than once. No amounts change.

ALTER TABLE acct_sales_headers ADD COLUMN IF NOT EXISTS sold_by_kind ENUM('OWNER','STAFF') NOT NULL DEFAULT 'OWNER';
ALTER TABLE acct_sales_headers ADD COLUMN IF NOT EXISTS sold_by_employee_id BIGINT UNSIGNED NULL;
CREATE INDEX IF NOT EXISTS idx_sales_sold_by ON acct_sales_headers (legal_business_id, sold_by_employee_id, invoice_date);
