-- 116: Notes counted on every cash payment, not only bills (owner, 4 Dec 2026), and change settled another way.
-- 1. The note log says what it belongs to (bill, refund, expense, supplier payment, advance).
-- 2. Change settled by UPI or bank: we pay Rs 70 with a Rs 100 note and the person sends Rs 30 back by UPI
--    (cash drawer -100, bank +30), or a customer pays Rs 500 cash for Rs 470 and we send Rs 30 change by UPI
--    (drawer +500, bank -30). Kept as a money move between the drawer and the bank, linked to the payment.
-- Idempotent. Old bills keep their note log rows.

ALTER TABLE acct_cash_note_log ADD COLUMN IF NOT EXISTS source_type VARCHAR(30) NULL AFTER sale_id;
ALTER TABLE acct_cash_note_log ADD COLUMN IF NOT EXISTS source_id BIGINT UNSIGNED NULL AFTER source_type;

CREATE TABLE IF NOT EXISTS acct_change_settlements (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  cash_account_id BIGINT UNSIGNED NOT NULL,
  bank_account_id BIGINT UNSIGNED NOT NULL,
  direction ENUM('CASH_TO_BANK','BANK_TO_CASH') NOT NULL,
  amount DECIMAL(18,2) NOT NULL,
  moved_on DATE NOT NULL,
  source_type VARCHAR(30) NOT NULL,
  source_id BIGINT UNSIGNED NOT NULL,
  note VARCHAR(200) NULL,
  status ENUM('RECORDED','CANCELLED') NOT NULL DEFAULT 'RECORDED',
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_change_settlements_drawer (legal_business_id, cash_account_id, moved_on),
  KEY idx_change_settlements_source (legal_business_id, source_type, source_id),
  CONSTRAINT fk_change_settlements_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
