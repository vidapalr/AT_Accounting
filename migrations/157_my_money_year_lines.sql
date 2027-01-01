-- Author: Ravi Shanker Vidapalapati
-- Change (1 Jan 2027, owner 1 Jan 13:21 and 13:40 "build my personal income tax returns figures in my money"):
-- 157: My money > Year statements: income of the tax year from before My money started (bank interest, dividends,
-- fund sales, rent, other), typed once for the tax package. Before: the package could only see money from the start
-- date (1 Jan 2027), so April-December income was missing. Now: these lines count in the profit and loss and the ITR
-- figures only; they never change an account's balance (that money is already in the starting balances).
-- Used by My money > Year statements. Before it is run: the page shows the statements and says this file is needed
-- to add earlier income (nothing is taken as zero without saying so).
-- Idempotent: safe to run more than once. No figures or posted entries change.

CREATE TABLE IF NOT EXISTS acct_personal_year_lines (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  tax_year SMALLINT UNSIGNED NOT NULL,                 -- 2026 = 1 April 2026 to 31 March 2027
  kind ENUM('INTEREST_SAVINGS','INTEREST_DEPOSIT','DIVIDEND','GAIN_SHORT','GAIN_LONG','RENT','AGRICULTURE','OTHER') NOT NULL,
  amount DECIMAL(14,2) NOT NULL,                       -- a gain may be below zero (a loss)
  received_on DATE NULL,                               -- when it came (optional; before the My money start)
  note VARCHAR(300) NULL,                              -- e.g. Canara savings interest, SBI Small Cap sold
  status ENUM('ACTIVE','REMOVED') NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_personal_year_lines_owner (legal_business_id, owner_user_id, tax_year, status),
  CONSTRAINT fk_personal_year_lines_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
