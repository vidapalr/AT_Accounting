-- 133: Quality (ISO 9001 clause 10.2), tracker 1.41 part 1 (owner, 12 Dec 2026). One register for customer
-- complaints, supplier problems, our own mistakes and audit findings, worked through in five steps: what happened,
-- what was fixed right away, why it happened, what changes so it does not happen again (who, by when), and the
-- check that it worked. Nothing is deleted; every change is in the change history.
-- Before this is run Quality > Complaints and problems says so. Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS acct_quality_issues (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  issue_no VARCHAR(30) NOT NULL,
  kind ENUM('CUSTOMER_COMPLAINT','SUPPLIER_PROBLEM','OUR_MISTAKE','AUDIT_FINDING') NOT NULL,
  raised_on DATE NOT NULL,
  division_id BIGINT UNSIGNED NULL,
  branch_id BIGINT UNSIGNED NULL,
  customer_id BIGINT UNSIGNED NULL,
  supplier_id BIGINT UNSIGNED NULL,
  reference VARCHAR(80) NULL,                       -- bill number or anything to find it by
  what_happened TEXT NOT NULL,
  fixed_now TEXT NULL,                              -- correction (what was done right away)
  why_happened TEXT NULL,                           -- root cause
  action_plan TEXT NULL,                            -- corrective action
  action_owner_id BIGINT UNSIGNED NULL,             -- the login who does it
  action_due DATE NULL,
  action_done_on DATE NULL,
  check_result TEXT NULL,                           -- did it work (effectiveness)
  status ENUM('OPEN','ACTION_PLANNED','CHECKING','CLOSED','CANCELLED') NOT NULL DEFAULT 'OPEN',
  closed_on DATE NULL,
  closed_by BIGINT UNSIGNED NULL,
  cancel_reason VARCHAR(300) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_quality_no (legal_business_id, issue_no),
  KEY idx_quality_status (legal_business_id, status, action_due),
  KEY idx_quality_place (legal_business_id, division_id, branch_id),
  CONSTRAINT fk_quality_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
