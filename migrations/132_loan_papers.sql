-- 132: Papers for the bank (tracker 1.46, owner 9 Dec 2026). A checklist of the papers a bank asks for a loan or
-- overdraft (KYC, GST, Udyam, licences, income tax returns, bank statements, GST returns, rent agreements, net
-- worth statement, property papers, quotations, and any paper the bank adds). Each line links an uploaded business
-- document, the period it covers and the day it expires, so the page shows what is ready, missing or expiring.
-- Lines are never deleted: a removed line is kept as REMOVED with who and when.
-- Before this is run the page says so. Idempotent: safe to run more than once. No figures change.

CREATE TABLE IF NOT EXISTS acct_loan_paper_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  paper_key VARCHAR(40) NOT NULL,                  -- a standard paper (KYC_PAN, ITR ...) or CUSTOM
  custom_name VARCHAR(150) NULL,                   -- name of a paper the bank added (CUSTOM)
  document_id BIGINT UNSIGNED NULL,                -- the uploaded business document
  period_label VARCHAR(60) NULL,                   -- e.g. FY 2025-26, Apr 2026 to Nov 2026, Main Road shop
  expires_on DATE NULL,
  not_needed TINYINT(1) NOT NULL DEFAULT 0,        -- the bank does not need this paper from us
  note VARCHAR(300) NULL,
  status ENUM('ACTIVE','REMOVED') NOT NULL DEFAULT 'ACTIVE',
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_by BIGINT UNSIGNED NULL,
  removed_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  KEY idx_loan_papers (legal_business_id, status, paper_key),
  CONSTRAINT fk_loan_papers_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
