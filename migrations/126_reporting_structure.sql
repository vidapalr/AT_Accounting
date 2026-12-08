-- 126: Reporting structure (owner, 8 Dec 2026; ISO 9001:2015 clause 5.3). Staff > Reporting structure keeps the
-- register of seats: unit, job title, which seat it reports to, who holds it, staffing status, acting person and
-- who approved the cover, functional reporting line, responsibility and authority. Every change is logged and is
-- approved in a numbered revision with an effective date. A person's manager for requests comes from their seat.
-- Before this is run the page asks for this file and nothing else changes.
-- Idempotent: safe to run more than once. No figures or posted entries change.

CREATE TABLE IF NOT EXISTS acct_positions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  position_code VARCHAR(30) NOT NULL,
  unit_kind ENUM('GROUP','DIVISION','BRANCH','OTHER') NOT NULL DEFAULT 'GROUP',
  division_id BIGINT UNSIGNED NULL,
  branch_id BIGINT UNSIGNED NULL,
  unit_name VARCHAR(120) NOT NULL,
  title VARCHAR(150) NOT NULL,
  reports_to_position_id BIGINT UNSIGNED NULL,
  functional_to_position_id BIGINT UNSIGNED NULL,
  functional_note VARCHAR(200) NULL,
  responsibility TEXT NULL,
  staffing ENUM('CONFIRMED','VACANT','PLANNED','TO_CONFIRM') NOT NULL DEFAULT 'TO_CONFIRM',
  holder_employee_id BIGINT UNSIGNED NULL,
  acting_employee_id BIGINT UNSIGNED NULL,
  acting_approved_by VARCHAR(150) NULL,
  acting_approved_on DATE NULL,
  sort_order INT NOT NULL DEFAULT 0,
  status ENUM('ACTIVE','CLOSED') NOT NULL DEFAULT 'ACTIVE',
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_position_code (legal_business_id, position_code),
  KEY idx_position_parent (legal_business_id, reports_to_position_id),
  KEY idx_position_holder (legal_business_id, holder_employee_id),
  CONSTRAINT fk_position_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Approved revisions of the register (who approved, when it takes effect).
CREATE TABLE IF NOT EXISTS acct_position_revisions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  revision_no INT UNSIGNED NOT NULL,
  summary VARCHAR(500) NOT NULL,
  approved_by_name VARCHAR(150) NOT NULL,
  approved_on DATE NOT NULL,
  effective_from DATE NOT NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_position_revision (legal_business_id, revision_no),
  CONSTRAINT fk_position_revision_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every change to a seat; revision_id is filled when the change is approved.
CREATE TABLE IF NOT EXISTS acct_position_changes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  position_id BIGINT UNSIGNED NOT NULL,
  what VARCHAR(500) NOT NULL,
  revision_id BIGINT UNSIGNED NULL,
  changed_by BIGINT UNSIGNED NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_position_change_open (legal_business_id, revision_id),
  KEY idx_position_change_seat (legal_business_id, position_id),
  CONSTRAINT fk_position_change_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
