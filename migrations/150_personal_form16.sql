-- Author: Ravi Shanker Vidapalapati
-- Change (22 Dec 2026, tracker 1.76, owner 19 Dec 20:16 / decided 19 Dec 20:50): the owner's Form 16 for a tax year
-- (from a previous employer), so My money can work out the owner's income tax with the business income. Private to
-- one owner (owner_user_id), like the rest of My money; a company backup keeps only the taker's own rows.
-- 150: Form 16 in My money.
-- Used by My money > Business and tax. Before it is run: that tab says this file is needed; the rest of My money works.
-- Needs 146. Idempotent: safe to run more than once. No figures or posted entries change.

CREATE TABLE IF NOT EXISTS acct_personal_form16 (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  tax_year SMALLINT UNSIGNED NOT NULL,            -- 2026 = 1 April 2026 to 31 March 2027
  employer_name VARCHAR(150) NOT NULL,
  employer_tan VARCHAR(10) NULL,
  period_from DATE NULL,                          -- months worked there in that tax year
  period_to DATE NULL,
  gross_salary DECIMAL(14,2) NOT NULL DEFAULT 0,
  exemptions DECIMAL(14,2) NOT NULL DEFAULT 0,     -- allowances exempt (few under the new regime)
  standard_deduction DECIMAL(14,2) NOT NULL DEFAULT 0,
  taxable_salary DECIMAL(14,2) NOT NULL DEFAULT 0, -- income from salary as Form 16 Part B states it
  tds DECIMAL(14,2) NOT NULL DEFAULT 0,            -- tax the employer deducted and paid
  file_key VARCHAR(64) NULL,                       -- the uploaded PDF, kept privately
  file_name VARCHAR(200) NULL,
  file_size INT UNSIGNED NULL,
  file_sha256 CHAR(64) NULL,
  read_by_assistant TINYINT(1) NOT NULL DEFAULT 0, -- figures first filled by the assistant, then checked by the owner
  status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE',     -- ACTIVE, REMOVED
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_form16_owner (legal_business_id, owner_user_id, tax_year, status),
  CONSTRAINT fk_form16_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
