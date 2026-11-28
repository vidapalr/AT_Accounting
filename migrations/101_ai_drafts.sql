-- 101: Work the AI assistant prepares (a bill, a purchase, a spending, an advance, attendance, payroll, a letter).
-- Nothing here touches the books: a draft waits until a person approves it, and approving runs the normal
-- screen's own save code as that person. Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS acct_ai_drafts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  kind VARCHAR(30) NOT NULL,
  summary VARCHAR(400) NOT NULL,
  payload_json LONGTEXT NOT NULL,
  source VARCHAR(20) NOT NULL DEFAULT 'CHAT',
  status VARCHAR(20) NOT NULL DEFAULT 'WAITING',
  created_by BIGINT UNSIGNED NULL,
  from_phone VARCHAR(20) NULL,
  decided_by BIGINT UNSIGNED NULL,
  decided_at DATETIME NULL,
  result_note VARCHAR(300) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ai_drafts_status (legal_business_id, status, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
