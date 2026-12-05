-- 119: Electronic signatures (owner, 5 Dec 2026). The owner's signature is saved once (Set-up > Signature, kept in
-- acct_business_settings), and printed on payslips, staff letters and paid vouchers. Each signed paper gets a check
-- code; anyone can open /verify/<code> to see the paper is genuine (no amounts shown).
-- Before it is run, papers still print, with a plain signature line and no check code.
-- Idempotent: safe to run more than once. No figures change.

CREATE TABLE IF NOT EXISTS acct_document_signatures (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  doc_type VARCHAR(30) NOT NULL,
  doc_id BIGINT UNSIGNED NOT NULL,
  check_code VARCHAR(20) NOT NULL,
  title VARCHAR(150) NOT NULL,
  person_label VARCHAR(150) NULL,
  signed_by_name VARCHAR(150) NOT NULL,
  signed_by_title VARCHAR(150) NULL,
  signed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_doc_sig_doc (legal_business_id, doc_type, doc_id),
  UNIQUE KEY uq_doc_sig_code (check_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
