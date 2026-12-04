-- 113: Staff performance (tracker 1.25 phase D; owner decisions D4-D6, 2 Dec 2026).
-- 1. A helper on a bill (optional): the sale counts half to the person who sold it and half to the helper.
-- 2. Monthly sales targets per staff member (Staff > Performance and awards > Targets).
-- Idempotent. Bills already made have no helper; nothing in the books changes.

ALTER TABLE acct_sales_headers ADD COLUMN IF NOT EXISTS helper_employee_id BIGINT UNSIGNED NULL AFTER sold_by_employee_id;

CREATE TABLE IF NOT EXISTS acct_staff_targets (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  employee_id BIGINT UNSIGNED NOT NULL,
  target_month CHAR(7) NOT NULL,
  sales_target DECIMAL(18,2) NOT NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_staff_target (legal_business_id, employee_id, target_month),
  CONSTRAINT fk_staff_targets_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
