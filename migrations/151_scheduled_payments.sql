-- Author: Ravi Shanker Vidapalapati
-- Change (22 Dec 2026, tracker 1.71, owner 22 Dec 19:44 "Yes, build it"): payments planned for a later date. A
-- scheduled payment is a plan only: it is not paid, and no cash, bank, books or dues change until someone pays it on
-- the day through the normal payment screen, which checks everything again then (bill still open, money in the drawer
-- or bank, month open) and marks the plan PAID in the same transaction as the payment. Money is still never entered
-- with a date after today (review D17).
-- 151: Scheduled payments (Due to pay).
-- Used by Accounting > Due to pay, and by the expense and supplier payment screens when paying a scheduled one.
-- Before it is run: Due to pay says this file is needed; every payment screen works as before.
-- Idempotent: safe to run more than once. No figures or posted entries change.

CREATE TABLE IF NOT EXISTS acct_scheduled_payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  division_id BIGINT UNSIGNED NULL,               -- the division of the expense, or the division paying the supplier
  branch_id BIGINT UNSIGNED NULL,                 -- the expense's branch (staff of that branch see it)
  kind VARCHAR(10) NOT NULL,                      -- EXPENSE (one confirmed expense) or SUPPLIER (a supplier's bills)
  expense_id BIGINT UNSIGNED NULL,
  supplier_id BIGINT UNSIGNED NULL,
  amount DECIMAL(14,2) NOT NULL,
  due_date DATE NOT NULL,                         -- the day it is planned to be paid
  payment_source VARCHAR(20) NOT NULL,            -- planned: BUSINESS_BANK, BUSINESS_CASH, OWNER_PERSONAL, ...
  payment_method VARCHAR(20) NOT NULL,            -- planned: CASH, UPI, BANK_TRANSFER, ...
  bank_account_id BIGINT UNSIGNED NULL,
  cash_account_id BIGINT UNSIGNED NULL,
  note VARCHAR(300) NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'SCHEDULED', -- SCHEDULED, PAID, CANCELLED
  paid_record_type VARCHAR(30) NULL,              -- EXPENSE_PAYMENT or SUPPLIER_PAYMENT
  paid_record_id BIGINT UNSIGNED NULL,            -- the expense payment
  paid_record_no VARCHAR(40) NULL,                -- the supplier payment number
  paid_on DATE NULL,                              -- the day it was really paid (the payment's own date)
  paid_by BIGINT UNSIGNED NULL,
  cancelled_by BIGINT UNSIGNED NULL,
  cancelled_at TIMESTAMP NULL,
  cancel_reason VARCHAR(300) NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,        -- raised on every change, so an old screen cannot overwrite a newer one
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_sched_due (legal_business_id, status, due_date),
  KEY idx_sched_expense (legal_business_id, expense_id, status),
  KEY idx_sched_supplier (legal_business_id, supplier_id, status),
  CONSTRAINT fk_sched_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
