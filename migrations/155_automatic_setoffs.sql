-- Author: Ravi Shanker Vidapalapati
-- Change (24 Dec 2026, owner's request: "if the customer and supplier is same ... in invoices we are showing them as
-- unpaid"; his choice: fully automatic). Before: a set-off was only ever made by hand and could never be undone, so an
-- invoice with a set-off could not be cancelled. Now: the app records set-offs by itself for a person who is both
-- customer and supplier (is_auto = 1), and a set-off can be cancelled: its entry in the books is reversed and kept,
-- its payments on both sides are voided, and who / when / why is kept on the row.
-- 155: Automatic set-offs (customer who is also a supplier), and cancelling a set-off.
-- Used by Accounting > Both sides, invoices, supplier bills, and cancelling an invoice that has a set-off.
-- Before it is run: set-offs are made by hand as before; the automatic ones and "Undo set-off" say this file is needed.
-- Idempotent: safe to run more than once. No existing set-off, payment or entry changes.

ALTER TABLE acct_party_setoffs
  MODIFY status ENUM('RECORDED','CANCELLED') NOT NULL DEFAULT 'RECORDED';

ALTER TABLE acct_party_setoffs
  ADD COLUMN IF NOT EXISTS is_auto TINYINT(1) NOT NULL DEFAULT 0 AFTER note,
  ADD COLUMN IF NOT EXISTS cancelled_by BIGINT UNSIGNED NULL AFTER created_at,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP NULL AFTER cancelled_by,
  ADD COLUMN IF NOT EXISTS cancel_reason VARCHAR(250) NULL AFTER cancelled_at;

-- Finding the set-offs of one invoice or one supplier bill (cancelling an invoice looks them up).
ALTER TABLE acct_party_setoff_lines
  ADD INDEX IF NOT EXISTS idx_party_setoff_doc (side, doc_id);
