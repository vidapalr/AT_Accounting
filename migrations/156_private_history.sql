-- Author: Ravi Shanker Vidapalapati
-- Change (24 Dec 2026, review D35-01, P0): private history for each owner.
-- Before: saving, changing or removing a Form 16 wrote the salary and tax figures into the company's shared history
-- (acct_audit_events), which is in the company SQL backup and on Audit > Changes, so another owner (or an accountant)
-- could see them. Now: that history lives in acct_personal_history, which has owner_user_id like the other My money
-- tables, so it is only in that owner's own backup and on no shared screen. This file also moves the lines already
-- written (subject_type starting PERSONAL_) into each owner's private history and then removes them from the shared
-- history; each line keeps its original time and its original id (source_audit_id), so nothing is lost or doubled.
-- 156: Private history (My money, Form 16).
-- Used by My money > Tax (Form 16 save, change, remove), the SQL backup and Audit > Changes.
-- Before it is run: the shared history records only that a Form 16 was saved, changed or removed, with no figures.
-- Idempotent: safe to run more than once (a line already moved is not moved again).

CREATE TABLE IF NOT EXISTS acct_personal_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  action VARCHAR(80) NOT NULL,
  subject_type VARCHAR(80) NOT NULL,
  subject_id BIGINT UNSIGNED NULL,
  details_json LONGTEXT NULL,
  source_audit_id BIGINT UNSIGNED NULL,          -- the shared history line this was moved from (file 156), else NULL
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_personal_history_source (source_audit_id),
  KEY idx_personal_history_owner (legal_business_id, owner_user_id, subject_type, subject_id),
  CONSTRAINT fk_personal_history_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Move the private lines already in the shared history (the owner is the person who wrote them).
INSERT INTO acct_personal_history (legal_business_id, owner_user_id, action, subject_type, subject_id, details_json, source_audit_id, created_at)
SELECT a.legal_business_id, a.actor_user_id, a.action, a.subject_type, a.subject_id, a.details_json, a.id, a.occurred_at
  FROM acct_audit_events a
 WHERE a.subject_type LIKE 'PERSONAL\_%' AND a.actor_user_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM acct_personal_history h WHERE h.source_audit_id = a.id);

-- Remove from the shared history only the lines that are now safely in the private history.
DELETE a FROM acct_audit_events a
  JOIN acct_personal_history h ON h.source_audit_id = a.id
 WHERE a.subject_type LIKE 'PERSONAL\_%';
