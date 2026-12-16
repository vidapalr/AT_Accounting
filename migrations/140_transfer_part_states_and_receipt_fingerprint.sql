-- 140: Two more states for a Pay a person part (MAKING: being made now; NEEDS_CHECK: a saved payment did not match
-- the part, held for a person), the time a part started being made, and the size-and-fingerprint of every tax
-- receipt file. Used by Accounting > Pay a person ("Finish" / "Close") and Tax > Tax paid (receipt recovery).
-- Before this is run: Pay a person and receipt uploads refuse with a message; nothing else changes. Needs 139 first.
-- Safe to run more than once. No figures or posted entries change.
-- Author: Ravi Shanker Vidapalapati
-- Change (16 Dec 2026, tracker 1.61 review D16d): before, a part being made could be closed at the same moment
-- (Finish and Close contradicted each other), a payment found by its reference was counted as saved without checking
-- it, and a recovered receipt file was trusted if a file of that name existed (even a cut-off one). Now: a part is
-- marked MAKING under the lock before it is made and Close waits for it; a found payment is compared with the part and
-- held as NEEDS_CHECK if it differs; a receipt's file must match its saved size and SHA-256 fingerprint before use.

ALTER TABLE acct_payment_transfer_parts MODIFY COLUMN status ENUM('PENDING','MAKING','SAVED','FAILED','CANCELLED','NEEDS_CHECK') NOT NULL DEFAULT 'PENDING';
ALTER TABLE acct_payment_transfer_parts ADD COLUMN IF NOT EXISTS making_since TIMESTAMP NULL DEFAULT NULL;
ALTER TABLE acct_tax_documents ADD COLUMN IF NOT EXISTS file_sha256 CHAR(64) NULL;
