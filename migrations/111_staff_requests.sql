-- 111: Staff requests and approvals through the reporting line (tracker 1.25 phase C; owner decision D3, 2 Dec 2026).
-- 1. Each person can have a manager chosen from the staff list (reports_to_employee_id); the old typed
--    "Reports to" words stay for letters.
-- 2. Requests: leave, attendance correction, work at another branch (shift move), salary advance.
--    The manager decides first; an advance above Rs 5,000 then goes to the owner. No manager with a login,
--    or no answer in 2 days: the owner decides.
-- Screen: Staff > Requests (My requests, Waiting for me, My team). Before this file is run the screen says so.
-- Idempotent: safe to run more than once. No figures in the books change (an approved advance is still given
-- on the staff record).

ALTER TABLE acct_employees ADD COLUMN IF NOT EXISTS reports_to_employee_id BIGINT UNSIGNED NULL;
CREATE INDEX IF NOT EXISTS idx_employee_manager ON acct_employees (legal_business_id, reports_to_employee_id);

CREATE TABLE IF NOT EXISTS acct_staff_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  employee_id BIGINT UNSIGNED NOT NULL,
  kind ENUM('LEAVE','ATTENDANCE_FIX','SHIFT_MOVE','ADVANCE') NOT NULL,
  from_date DATE NULL,
  to_date DATE NULL,
  day_status ENUM('PRESENT','HALF_DAY','ABSENT','LEAVE','WEEKLY_OFF','HOLIDAY') NULL,
  branch_id BIGINT UNSIGNED NULL,
  amount DECIMAL(18,2) NULL,
  reason VARCHAR(300) NULL,
  status ENUM('WAITING','APPROVED','REJECTED','CANCELLED') NOT NULL DEFAULT 'WAITING',
  step ENUM('MANAGER','OWNER') NOT NULL DEFAULT 'MANAGER',
  manager_employee_id BIGINT UNSIGNED NULL,
  manager_decided_by BIGINT UNSIGNED NULL,
  manager_decided_at TIMESTAMP NULL,
  decided_by BIGINT UNSIGNED NULL,
  decided_at TIMESTAMP NULL,
  decision_note VARCHAR(300) NULL,
  advance_id BIGINT UNSIGNED NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_staff_requests_person (legal_business_id, employee_id, created_at),
  KEY idx_staff_requests_waiting (legal_business_id, status, step, manager_employee_id),
  CONSTRAINT fk_staff_requests_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
