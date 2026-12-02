-- 110: Where each person works (tracker 1.25, phases A and B; owner 2 Dec 2026).
-- 1. Postings: the division and branch a person belongs to, from a date (a transfer starts a new posting).
-- 2. Shift moves: days a person works at another branch (marked by the manager on the roster).
-- 3. Expense shares: a salary is split across branches by the days worked at each (owner decision D1).
-- Existing staff get one posting from their joining date (or 1 Jan 2000) at today's division and branch.
-- Idempotent: safe to run more than once. No figures already in the books change.

CREATE TABLE IF NOT EXISTS acct_staff_postings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  employee_id BIGINT UNSIGNED NOT NULL,
  division_id BIGINT UNSIGNED NULL,
  branch_id BIGINT UNSIGNED NULL,
  from_date DATE NOT NULL,
  to_date DATE NULL,
  note VARCHAR(200) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_staff_postings_person (legal_business_id, employee_id, from_date),
  CONSTRAINT fk_staff_postings_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO acct_staff_postings (legal_business_id, employee_id, division_id, branch_id, from_date, note)
SELECT e.legal_business_id, e.id, e.division_id, e.branch_id, COALESCE(e.joined_on, '2000-01-01'), 'From the staff record'
  FROM acct_employees e
 WHERE NOT EXISTS (SELECT 1 FROM acct_staff_postings p WHERE p.legal_business_id = e.legal_business_id AND p.employee_id = e.id);

CREATE TABLE IF NOT EXISTS acct_staff_shift_moves (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  employee_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  work_date DATE NOT NULL,
  note VARCHAR(200) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_shift_move_day (legal_business_id, employee_id, work_date),
  KEY idx_shift_moves_branch (legal_business_id, branch_id, work_date),
  CONSTRAINT fk_shift_moves_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS acct_expense_shares (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  expense_id BIGINT UNSIGNED NOT NULL,
  division_id BIGINT UNSIGNED NULL,
  branch_id BIGINT UNSIGNED NULL,
  amount DECIMAL(18,2) NOT NULL,
  KEY idx_expense_shares_expense (legal_business_id, expense_id),
  CONSTRAINT fk_expense_shares_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
