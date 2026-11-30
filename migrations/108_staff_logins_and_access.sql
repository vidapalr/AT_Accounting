-- 108: Staff logins and access part by part (tracker 1.21, 1.22) and WhatsApp agreement by default (1.23).
-- Staff record > Login: a login for the person, signing in with email or mobile number.
-- Users > Access: for each part of the app, Hidden / See only / See and change.
-- Before this file runs: logins work by email as before and every person has their role's usual access.
-- Idempotent: safe to run more than once. No figures or posted entries change.

-- 1. A login can be a mobile number instead of an email.
ALTER TABLE acct_app_users MODIFY email VARCHAR(190) NULL;
ALTER TABLE acct_app_users ADD COLUMN IF NOT EXISTS phone VARCHAR(10) NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_app_user_phone ON acct_app_users (phone);

-- 2. Which staff record a login belongs to.
ALTER TABLE acct_employees ADD COLUMN IF NOT EXISTS user_id BIGINT UNSIGNED NULL;
CREATE INDEX IF NOT EXISTS idx_employee_user ON acct_employees (legal_business_id, user_id);

-- 3. Access part by part. custom_access = 1 means only the rows below count (nothing saved = hidden).
ALTER TABLE acct_user_access ADD COLUMN IF NOT EXISTS custom_access TINYINT(1) NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS acct_user_permissions (
  legal_business_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  feature VARCHAR(40) NOT NULL,
  level ENUM('VIEW','EDIT') NOT NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (legal_business_id, user_id, feature),
  KEY idx_user_permissions_user (user_id),
  CONSTRAINT fk_user_permissions_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id),
  CONSTRAINT fk_user_permissions_user FOREIGN KEY (user_id) REFERENCES acct_app_users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Customers with a mobile number agree to WhatsApp by default; anyone who sent STOP stays out.
UPDATE acct_customers SET whatsapp_opt_in = 1
 WHERE whatsapp_opt_in = 0 AND whatsapp_opted_out_at IS NULL AND phone REGEXP '^[6-9][0-9]{9}$';
