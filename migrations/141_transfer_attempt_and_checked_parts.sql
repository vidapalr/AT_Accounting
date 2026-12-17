-- 141: Pay a person: each try at making a part has its own id (making_attempt), a part held under "Needs checking"
-- can be marked "Checked" by the owner with a written reason (CHECKED, checked_by, checked_at, check_note).
-- Used by Accounting > Pay a person ("Finish", "Close", "Needs checking" list).
-- Before this is run: Pay a person refuses to make parts with a message ("database file 141"); nothing else changes.
-- Needs 139 and 140 first. Safe to run more than once. No figures or posted entries change.
-- Author: Ravi Shanker Vidapalapati
-- Change (16 Dec 2026, tracker 1.70, review D16e "Finish and Close after five minutes", "closing hides a payment
-- needing investigation"): before, a try that had stopped for more than five minutes could still save its payment
-- after Close (or after a newer try) had taken the part over, and a transfer with a part under "Needs checking"
-- could be closed, hiding it. Now: the payment is saved only if, inside its own transaction, the part is still being
-- made by THIS try (making_attempt) and the transfer is open; a part needing checking stays listed until the owner
-- marks it checked with a reason, and Close waits for that.

ALTER TABLE acct_payment_transfer_parts MODIFY COLUMN status ENUM('PENDING','MAKING','SAVED','FAILED','CANCELLED','NEEDS_CHECK','CHECKED') NOT NULL DEFAULT 'PENDING';
ALTER TABLE acct_payment_transfer_parts ADD COLUMN IF NOT EXISTS making_attempt CHAR(36) NULL DEFAULT NULL;
ALTER TABLE acct_payment_transfer_parts ADD COLUMN IF NOT EXISTS checked_by BIGINT UNSIGNED NULL DEFAULT NULL;
ALTER TABLE acct_payment_transfer_parts ADD COLUMN IF NOT EXISTS checked_at DATETIME NULL DEFAULT NULL;
ALTER TABLE acct_payment_transfer_parts ADD COLUMN IF NOT EXISTS check_note VARCHAR(500) NULL DEFAULT NULL;
