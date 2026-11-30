-- 104: Receiving a stock move piece by piece (review WH-02). What arrived fine goes into stock, what arrived
-- damaged goes into stock and is written off as damaged, and what is missing stays open here until it is
-- found (added to stock) or written off as lost. Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS acct_stock_transfer_shortages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  division_id BIGINT UNSIGNED NOT NULL,
  transfer_id BIGINT UNSIGNED NOT NULL,
  transfer_line_id BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NOT NULL,
  quantity DECIMAL(14,3) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'OPEN',
  note VARCHAR(250) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_by BIGINT UNSIGNED NULL,
  resolved_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_transfer_shortage (legal_business_id, transfer_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE acct_stock_transfer_lines ADD COLUMN IF NOT EXISTS received_fine DECIMAL(14,3) NULL;
ALTER TABLE acct_stock_transfer_lines ADD COLUMN IF NOT EXISTS received_damaged DECIMAL(14,3) NULL;
