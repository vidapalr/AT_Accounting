-- Author: Ravi Shanker Vidapalapati
-- Change (1 Jan 2027, owner 1 Jan 18:59 and 19:06 "Abhiram Chits", phase 7 brought forward).
-- 159: chit funds run by the business (the owner is the foreman and may also hold a ticket).
-- A chit group (value, members, months, start month, due day) has a schedule (each month: the amount a member who has
-- not lifted pays, the amount a member who has lifted pays, and the chit value the lifter gets), tickets (members),
-- one lift a month (who lifts; they get the chit value less that month's not-lifted amount, which is their
-- instalment for the month), and receipts (members' payments, part payments allowed).
-- Books: the month's dues less the lifter's set-off go to "Chit dues from members" (1140), the payout leaves the bank or
-- cash, and the rest of the month's dues is the foreman's income (4400). A receipt clears the dues.
-- Before it is run: the Chits pages say this file is needed; nothing else changes.
-- Idempotent: safe to run more than once. No existing figures or posted entries change.

CREATE TABLE IF NOT EXISTS acct_chit_groups (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  division_id BIGINT UNSIGNED NOT NULL,
  group_no VARCHAR(20) NOT NULL,                    -- automatic, e.g. CHIT-001
  group_name VARCHAR(120) NOT NULL,
  chit_value DECIMAL(14,2) NOT NULL,
  members_count TINYINT UNSIGNED NOT NULL,
  months_count TINYINT UNSIGNED NOT NULL,
  start_month DATE NOT NULL,                        -- the first day of month 1
  due_day TINYINT UNSIGNED NOT NULL,                -- members pay by this day each month
  status ENUM('ACTIVE','CLOSED') NOT NULL DEFAULT 'ACTIVE',
  note VARCHAR(300) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_chit_group_no (legal_business_id, group_no),
  KEY idx_chit_group_division (legal_business_id, division_id),
  CONSTRAINT fk_chit_group_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS acct_chit_schedule (
  legal_business_id BIGINT UNSIGNED NOT NULL,
  group_id BIGINT UNSIGNED NOT NULL,
  month_no TINYINT UNSIGNED NOT NULL,
  not_lifted_amount DECIMAL(14,2) NOT NULL,         -- "Non Lift" on the owner's sheet
  lifted_amount DECIMAL(14,2) NOT NULL,             -- "Lift"
  payout_amount DECIMAL(14,2) NOT NULL,             -- "Chit Value": what the month's lifter gets (before the set-off)
  PRIMARY KEY (group_id, month_no),
  KEY idx_chit_schedule_business (legal_business_id, group_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS acct_chit_members (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  group_id BIGINT UNSIGNED NOT NULL,
  ticket_no TINYINT UNSIGNED NOT NULL,
  member_name VARCHAR(120) NOT NULL,
  phone VARCHAR(20) NULL,
  is_owner TINYINT(1) NOT NULL DEFAULT 0,           -- the owner's own ticket
  status ENUM('ACTIVE','LEFT') NOT NULL DEFAULT 'ACTIVE',
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_chit_ticket (group_id, ticket_no),
  KEY idx_chit_member_business (legal_business_id, group_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS acct_chit_lifts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  group_id BIGINT UNSIGNED NOT NULL,
  month_no TINYINT UNSIGNED NOT NULL,
  member_id BIGINT UNSIGNED NOT NULL,
  lift_no VARCHAR(24) NOT NULL,                     -- automatic, e.g. CHIT-001-M02
  lift_date DATE NOT NULL,
  payout_amount DECIMAL(14,2) NOT NULL,             -- the chit value
  set_off_amount DECIMAL(14,2) NOT NULL,            -- the lifter's not-lifted amount for the month, kept back
  paid_amount DECIMAL(14,2) NOT NULL,               -- payout - set-off: what leaves the bank or cash
  month_dues DECIMAL(14,2) NOT NULL,                -- every ticket's due for the month, as worked out when lifted
  foreman_income DECIMAL(14,2) NOT NULL,            -- month dues - payout
  payment_method ENUM('CASH','UPI','BANK_TRANSFER','CHEQUE') NOT NULL,
  paid_from ENUM('CASH','BANK') NOT NULL,
  bank_account_id BIGINT UNSIGNED NULL,
  cash_account_id BIGINT UNSIGNED NULL,
  reference VARCHAR(60) NULL,
  status ENUM('RECORDED','CANCELLED') NOT NULL DEFAULT 'RECORDED',
  -- one live lift a month and one per ticket: NULL once cancelled, so a corrected lift can be saved
  live_month TINYINT UNSIGNED NULL,
  live_member BIGINT UNSIGNED NULL,
  cancel_reason VARCHAR(300) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_chit_lift_no (legal_business_id, lift_no),
  UNIQUE KEY uq_chit_live_month (group_id, live_month),
  UNIQUE KEY uq_chit_live_member (group_id, live_member),
  KEY idx_chit_lift_business (legal_business_id, group_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS acct_chit_receipts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  group_id BIGINT UNSIGNED NOT NULL,
  member_id BIGINT UNSIGNED NOT NULL,
  month_no TINYINT UNSIGNED NOT NULL,               -- the month the payment is for
  receipt_no VARCHAR(24) NOT NULL,                  -- automatic, e.g. CHR-0001
  receipt_date DATE NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  payment_method ENUM('CASH','UPI','BANK_TRANSFER','CHEQUE') NOT NULL,
  paid_into ENUM('CASH','BANK') NOT NULL,
  bank_account_id BIGINT UNSIGNED NULL,
  cash_account_id BIGINT UNSIGNED NULL,
  reference VARCHAR(60) NULL,
  status ENUM('RECORDED','CANCELLED') NOT NULL DEFAULT 'RECORDED',
  cancel_reason VARCHAR(300) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_chit_receipt_no (legal_business_id, receipt_no),
  KEY idx_chit_receipt_member (legal_business_id, group_id, member_id, month_no, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The two ledger accounts, for every company (skipped where the code is already used).
INSERT INTO acct_chart_of_accounts (legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance,
                                    is_posting_account, is_system_account, requires_division, requires_branch, status, description)
SELECT b.id, a.code, a.name, a.type, a.subtype, a.side, 1, 1, 0, 0, 'ACTIVE', a.descr
  FROM acct_legal_businesses b
  JOIN (
    SELECT '1140' AS code, 'Chit dues from members' AS name, 'ASSET' AS type, 'RECEIVABLE' AS subtype, 'DEBIT' AS side,
           'Instalments chit members owe for months already lifted; cleared as they pay.' AS descr
    UNION ALL SELECT '4400', 'Chit foreman income', 'REVENUE', 'OPERATING', 'CREDIT',
           'Each month''s chit dues less the chit value paid to the lifter.'
  ) a
 WHERE NOT EXISTS (SELECT 1 FROM acct_chart_of_accounts c WHERE c.legal_business_id = b.id AND c.account_code = a.code);
