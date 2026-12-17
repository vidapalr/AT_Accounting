-- 142: Pay a person: what the owner found when a part was checked. CHECKED_PAID (the payment exists and stands) or
-- CHECKED_NOT_PAID (no money went out: the payment record is cancelled or there is none). The older CHECKED stays for
-- parts checked before this file (shown as "checked, outcome not recorded"; they do not count as paid).
-- Used by Accounting > Pay a person ("Needs checking": "Payment was made" / "No money went out").
-- Before this is run: "Mark as checked" is refused with a message; nothing else changes.
-- Needs 141 first. Safe to run more than once. No figures or posted entries change.
-- Author: Ravi Shanker Vidapalapati
-- Change (17 Dec 2026, tracker 1.70, review D17 "Mark as checked incorrectly reports payment saved"): before, one
-- CHECKED status covered both "the payment was made" and "no money went out", and a transfer counted a checked part
-- as saved. Now the outcome is recorded, checked against the payment in the books, and only a payment that exists
-- counts as paid.

ALTER TABLE acct_payment_transfer_parts MODIFY COLUMN status ENUM('PENDING','MAKING','SAVED','FAILED','CANCELLED','NEEDS_CHECK','CHECKED','CHECKED_PAID','CHECKED_NOT_PAID') NOT NULL DEFAULT 'PENDING';
