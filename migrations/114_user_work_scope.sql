-- 114: Where each login may work (owner, 3-4 Dec 2026; tracker 1.2): the whole group, one or more divisions,
-- or one or more branches. Chosen when the login is made (staff record > Login) and on Users > Access.
-- A row with branch_id NULL = the whole division; a row with a branch = that branch only.
-- No rows = the whole group (as before), except an old "Manager (one division)" login keeps its division.
-- Idempotent. The owner always sees everything.

CREATE TABLE IF NOT EXISTS acct_user_scopes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  division_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_user_scopes_user (legal_business_id, user_id),
  CONSTRAINT fk_user_scopes_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
