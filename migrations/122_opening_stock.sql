-- 122: Opening stock without bills (tracker 3.22, owner 5 Dec 2026). Stock already on a shop's shelf with no
-- supplier bill is entered once: it goes into that place's stock, and in the books its value is money the
-- owner (or an investor of that branch) put in. No supplier is owed.
-- Before this is run the Opening stock page says so and saves nothing. Idempotent: safe to run twice.

CREATE TABLE IF NOT EXISTS acct_opening_stock (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  division_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NULL,
  location_id BIGINT UNSIGNED NOT NULL,
  entry_no VARCHAR(60) NOT NULL,
  entry_date DATE NOT NULL,
  brought_by ENUM('OWNER','INVESTOR') NOT NULL DEFAULT 'OWNER',
  funding_party_id BIGINT UNSIGNED NULL,
  funding_agreement_id BIGINT UNSIGNED NULL,
  line_count INT UNSIGNED NOT NULL DEFAULT 0,
  total_cost DECIMAL(18,2) NOT NULL DEFAULT 0,
  remarks VARCHAR(500) NULL,
  status ENUM('POSTED','VOID') NOT NULL DEFAULT 'POSTED',
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_opening_stock_no (legal_business_id, entry_no),
  KEY idx_opening_stock_place (legal_business_id, location_id, entry_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
