-- 139: A permanent record for every "Pay a person" transfer and each of its parts (supplier bills, capital back,
-- profit), with the state of each part; and an "upload in progress" state for tax receipts. Used by Accounting >
-- Pay a person (resume and "Finish this transfer") and Tax > Tax paid ("Upload receipt").
-- Before this is run: Pay a person refuses to start (nothing is saved, with a message) and receipt uploads are
-- refused with a message; nothing else changes. Safe to run more than once. No figures or posted entries change.
-- Author: Ravi Shanker Vidapalapati
-- Change (16 Dec 2026, tracker 1.61 review D16c): before, a transfer's one-time reference was saved on its own before
-- any part, so an interruption right after it made a retry say "already sent" though nothing was saved, and a
-- transfer that saved some parts kept no record of which. Now: the reference, the transfer and all its parts are
-- saved together first; each part then records SAVED (with what it made) or FAILED (with why) and its attempts, and a
-- retry finishes only the parts still missing. Receipts: an upload is noted first (UPLOADING), the file stored, then
-- made ACTIVE. A person may close a transfer whose remaining parts should not be made (CLOSED; those parts
-- CANCELLED, the saved ones kept). An upload left in the middle is found and finished or cleared, so no saved receipt points to a missing
-- file and no file is deleted while its outcome is unknown.

CREATE TABLE IF NOT EXISTS acct_payment_transfers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  op_key VARCHAR(80) NOT NULL,
  transfer_no VARCHAR(20) NOT NULL,
  party_id BIGINT UNSIGNED NOT NULL,
  payment_date DATE NOT NULL,
  payment_method VARCHAR(20) NOT NULL,
  source_bank_account_id BIGINT UNSIGNED NOT NULL,
  paid_to_bank_account_id BIGINT UNSIGNED NOT NULL,
  payment_reference VARCHAR(120) NULL,
  remarks VARCHAR(400) NULL,
  total_amount DECIMAL(15,2) NOT NULL,
  status ENUM('STARTED','PARTLY_SAVED','SAVED','CLOSED') NOT NULL DEFAULT 'STARTED',
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_payment_transfer_key (legal_business_id, op_key),
  UNIQUE KEY uq_payment_transfer_no (legal_business_id, transfer_no),
  KEY idx_payment_transfer_party (legal_business_id, party_id, status),
  CONSTRAINT fk_payment_transfer_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS acct_payment_transfer_parts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  transfer_id BIGINT UNSIGNED NOT NULL,
  part_no INT UNSIGNED NOT NULL,
  part_kind ENUM('SUPPLIER','CAPITAL','PROFIT') NOT NULL,
  supplier_id BIGINT UNSIGNED NULL,
  division_id BIGINT UNSIGNED NULL,
  agreement_id BIGINT UNSIGNED NULL,
  treatment VARCHAR(20) NULL,
  amount DECIMAL(15,2) NOT NULL,
  status ENUM('PENDING','SAVED','FAILED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  record_type VARCHAR(40) NULL,
  record_no VARCHAR(40) NULL,
  last_error VARCHAR(400) NULL,
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_payment_transfer_part (legal_business_id, transfer_id, part_no),
  KEY idx_payment_transfer_part_status (legal_business_id, status),
  CONSTRAINT fk_payment_transfer_part_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tax receipts: UPLOADING (noted, file being stored) and FAILED (cleared) besides ACTIVE and REMOVED.
ALTER TABLE acct_tax_documents MODIFY COLUMN status ENUM('ACTIVE','REMOVED','UPLOADING','FAILED') NOT NULL DEFAULT 'ACTIVE';
