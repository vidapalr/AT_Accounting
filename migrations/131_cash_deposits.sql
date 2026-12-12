-- 131: Deposit cash to bank (owner, 12 Dec 2026). Cash taken from a drawer to a group bank account at any time,
-- not only at the day's closing. The drawer's closing expects that much less; the books move it from the drawer
-- to the bank. A wrong deposit is cancelled (its entry in the books is reversed, nothing is deleted).
-- Before this is run the Deposit cash to bank screen says so; the closing works as before.
-- Idempotent: safe to run more than once. No figures or posted entries change.

CREATE TABLE IF NOT EXISTS acct_cash_deposits (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  deposit_no VARCHAR(40) NOT NULL,
  cash_account_id BIGINT UNSIGNED NOT NULL,
  bank_account_id BIGINT UNSIGNED NOT NULL,
  deposit_date DATE NOT NULL,
  amount DECIMAL(18,2) NOT NULL,
  reference VARCHAR(120) NULL,                      -- deposit slip or UTR number
  note VARCHAR(300) NULL,
  status ENUM('ACTIVE','CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  cancel_reason VARCHAR(300) NULL,
  cancelled_by BIGINT UNSIGNED NULL,
  cancelled_at TIMESTAMP NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_cash_deposits_no (legal_business_id, deposit_no),
  KEY idx_cash_deposits_drawer (legal_business_id, cash_account_id, deposit_date),
  CONSTRAINT fk_cash_deposits_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
