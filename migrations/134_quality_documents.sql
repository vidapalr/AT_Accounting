-- 134: Document control (ISO 9001 clause 7.5), tracker 1.41 part 2 (owner, 13 Dec 2026). Procedures, forms, work
-- instructions, policies and price lists, each with numbered versions. A new version is a draft until the owner
-- approves it; then it is the current one and the old one is kept as replaced. Staff see only the current
-- version. Each paper has a review date. Nothing is deleted: a paper no longer used is withdrawn with a reason.
-- Before this is run Quality > Procedures and forms says so. Idempotent: safe to run more than once.

CREATE TABLE IF NOT EXISTS acct_quality_docs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  doc_code VARCHAR(30) NOT NULL,
  title VARCHAR(150) NOT NULL,
  kind ENUM('PROCEDURE','FORM','WORK_INSTRUCTION','POLICY','PRICE_LIST','OTHER') NOT NULL,
  keeper_user_id BIGINT UNSIGNED NULL,               -- keeps it up to date
  review_months SMALLINT UNSIGNED NOT NULL DEFAULT 12,
  status ENUM('ACTIVE','WITHDRAWN') NOT NULL DEFAULT 'ACTIVE',
  withdraw_reason VARCHAR(300) NULL,
  withdrawn_by BIGINT UNSIGNED NULL,
  withdrawn_at TIMESTAMP NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_quality_docs_code (legal_business_id, doc_code),
  KEY idx_quality_docs_status (legal_business_id, status),
  CONSTRAINT fk_quality_docs_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS acct_quality_doc_versions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  doc_id BIGINT UNSIGNED NOT NULL,
  version_no INT UNSIGNED NOT NULL,
  body MEDIUMTEXT NULL,                              -- the text, when written in the app
  business_document_id BIGINT UNSIGNED NULL,         -- or an uploaded file (Business documents)
  change_note VARCHAR(300) NOT NULL,
  status ENUM('DRAFT','CURRENT','REPLACED','REJECTED') NOT NULL DEFAULT 'DRAFT',
  prepared_by BIGINT UNSIGNED NOT NULL,
  prepared_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_by BIGINT UNSIGNED NULL,                   -- approved or rejected by
  decided_at TIMESTAMP NULL,
  decision_note VARCHAR(300) NULL,
  review_due DATE NULL,                              -- set when approved
  PRIMARY KEY (id),
  UNIQUE KEY uq_quality_doc_version (doc_id, version_no),
  KEY idx_quality_doc_versions (legal_business_id, doc_id, status),
  CONSTRAINT fk_quality_doc_versions_doc FOREIGN KEY (doc_id) REFERENCES acct_quality_docs (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
