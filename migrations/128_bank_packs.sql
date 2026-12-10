-- 128: Monthly bank pack (tracker 1.45, owner 9 Dec 2026): the month's sales, purchases, stock at cost, profit,
-- balance sheet and drawing power for the overdraft, saved as a numbered version each time it is made ready for
-- the bank, so the copy sent can always be shown again exactly as it was.
-- Used by Reports > Monthly bank pack. Before this is run the page still shows the month but cannot save a
-- version or send it (it says so).
-- Idempotent: safe to run more than once. No figures or posted entries change.

CREATE TABLE IF NOT EXISTS acct_bank_packs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  pack_month CHAR(7) NOT NULL,                       -- YYYY-MM
  version INT UNSIGNED NOT NULL,                     -- 1, 2, 3 ... per month
  figures_json MEDIUMTEXT NOT NULL,                  -- the pack exactly as saved
  note VARCHAR(500) NULL,                            -- why a new version was made
  sent_to VARCHAR(200) NULL,
  sent_at TIMESTAMP NULL,
  sent_by BIGINT UNSIGNED NULL,
  status ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_bank_packs_version (legal_business_id, pack_month, version),
  KEY idx_bank_packs_business (legal_business_id, status),
  CONSTRAINT fk_bank_packs_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
