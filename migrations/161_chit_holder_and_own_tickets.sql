-- Author: Ravi Shanker Vidapalapati
-- Change (2 Jan 2027, owner 2 Jan 13:31: "i am not taking any profit from this chit fund i am just handling the cash";
-- "i take the percentage, but it has to be decided on everymonth"; "Abhiram Textiles is also one member in that chit").
-- 161: a chit group can be run for the chit holder: each month's leftover (dues less the chit value) is held for the
-- chit holder, not the business's income, less that month's management fee (the business's income, decided each
-- month); transfers to the chit holder are recorded. A ticket can be held by one of the business's own divisions
-- (Abhiram Textiles): its payments and its lift move only inside the books, never out of and back into the bank.
-- Before it is run: groups work as before (the leftover is the business's income); the new choices say this file is
-- needed.
-- Idempotent: safe to run more than once. No existing figures or posted entries change.

ALTER TABLE acct_chit_groups ADD COLUMN IF NOT EXISTS run_for ENUM('OWN','HOLDER') NOT NULL DEFAULT 'OWN' AFTER due_day;
ALTER TABLE acct_chit_members ADD COLUMN IF NOT EXISTS held_by_division_id BIGINT UNSIGNED NULL AFTER is_owner;
ALTER TABLE acct_chit_lifts ADD COLUMN IF NOT EXISTS fee_amount DECIMAL(14,2) NULL AFTER foreman_income;
ALTER TABLE acct_chit_lifts ADD COLUMN IF NOT EXISTS holder_amount DECIMAL(14,2) NULL AFTER fee_amount;
ALTER TABLE acct_chit_lifts MODIFY COLUMN paid_from ENUM('CASH','BANK','OWN_DIVISION') NOT NULL;
ALTER TABLE acct_chit_lifts MODIFY COLUMN payment_method ENUM('CASH','UPI','BANK_TRANSFER','CHEQUE','IN_BOOKS') NOT NULL;
ALTER TABLE acct_chit_receipts MODIFY COLUMN paid_into ENUM('CASH','BANK','OWN_DIVISION') NOT NULL;
ALTER TABLE acct_chit_receipts MODIFY COLUMN payment_method ENUM('CASH','UPI','BANK_TRANSFER','CHEQUE','IN_BOOKS') NOT NULL;

CREATE TABLE IF NOT EXISTS acct_chit_holder_payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  group_id BIGINT UNSIGNED NOT NULL,
  payment_no VARCHAR(24) NOT NULL,                  -- automatic, e.g. CHH-0001
  payment_date DATE NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  payment_method ENUM('CASH','UPI','BANK_TRANSFER','CHEQUE') NOT NULL,
  paid_from ENUM('CASH','BANK') NOT NULL,
  bank_account_id BIGINT UNSIGNED NULL,
  cash_account_id BIGINT UNSIGNED NULL,
  reference VARCHAR(60) NULL,
  status ENUM('RECORDED','CANCELLED') NOT NULL DEFAULT 'RECORDED',
  cancel_reason VARCHAR(300) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_chit_holder_payment_no (legal_business_id, payment_no),
  KEY idx_chit_holder_payment_group (legal_business_id, group_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Three ledger accounts, for every company (skipped where the code is already used).
INSERT INTO acct_chart_of_accounts (legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance,
                                    is_posting_account, is_system_account, requires_division, requires_branch, status, description)
SELECT b.id, a.code, a.name, a.type, a.subtype, a.side, 1, 1, 0, 0, 'ACTIVE', a.descr
  FROM acct_legal_businesses b
  JOIN (
    SELECT '2150' AS code, 'Chit money held for the chit holder' AS name, 'LIABILITY' AS type, 'CURRENT' AS subtype, 'CREDIT' AS side,
           'Each month''s chit leftover (dues less the chit value, less the fee) owed to the chit holder until transferred.' AS descr
    UNION ALL SELECT '4410', 'Chit management fee', 'REVENUE', 'OPERATING', 'CREDIT',
           'The fee the business keeps each month for running a chit for the chit holder.'
    UNION ALL SELECT '1145', 'Chit tickets we hold', 'ASSET', 'INVESTMENT', 'DEBIT',
           'Instalments a division of the business paid into a chit, less what it received when it lifted.'
  ) a
 WHERE NOT EXISTS (SELECT 1 FROM acct_chart_of_accounts c WHERE c.legal_business_id = b.id AND c.account_code = a.code);
