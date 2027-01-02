-- Author: Ravi Shanker Vidapalapati
-- Change (2 Jan 2027, owner 2 Jan 18:02: "if all the people not joined, we may cancel that chitti"; "for each member we
-- need to take all the details like Name, phone number, emergency contact number, address, aadhar card, pan card";
-- "if there are any expenses related to the chitti where to enter them").
-- 162: a chit group can be cancelled before its first lift (status CANCELLED, with the reason, who and when); money a
-- member paid into a cancelled or cancelling chitti is returned with its own record (acct_chit_refunds, CHF-0001),
-- never by deleting the payment; each member may have an emergency phone, an address, the last 4 digits of the Aadhaar
-- number (the full number is never stored) and the PAN (stored encrypted by the app, with a masked hint for lists);
-- an expense can name the chitti it was for (acct_expenses.chit_group_id).
-- Before it is run: everything works as before; the new choices say this file is needed.
-- Idempotent: safe to run more than once. No existing figures or posted entries change.

ALTER TABLE acct_chit_groups MODIFY COLUMN status ENUM('ACTIVE','CLOSED','CANCELLED') NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE acct_chit_groups ADD COLUMN IF NOT EXISTS cancel_reason VARCHAR(300) NULL AFTER status;
ALTER TABLE acct_chit_groups ADD COLUMN IF NOT EXISTS cancelled_by BIGINT UNSIGNED NULL AFTER cancel_reason;
ALTER TABLE acct_chit_groups ADD COLUMN IF NOT EXISTS cancelled_at DATETIME NULL AFTER cancelled_by;

ALTER TABLE acct_chit_members ADD COLUMN IF NOT EXISTS emergency_phone VARCHAR(20) NULL AFTER phone;
ALTER TABLE acct_chit_members ADD COLUMN IF NOT EXISTS address VARCHAR(300) NULL AFTER emergency_phone;
ALTER TABLE acct_chit_members ADD COLUMN IF NOT EXISTS aadhaar_last4 CHAR(4) NULL AFTER address;
ALTER TABLE acct_chit_members ADD COLUMN IF NOT EXISTS pan_sealed VARBINARY(255) NULL AFTER aadhaar_last4;
ALTER TABLE acct_chit_members ADD COLUMN IF NOT EXISTS pan_hint VARCHAR(12) NULL AFTER pan_sealed;

CREATE TABLE IF NOT EXISTS acct_chit_refunds (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  group_id BIGINT UNSIGNED NOT NULL,
  member_id BIGINT UNSIGNED NOT NULL,
  refund_no VARCHAR(24) NOT NULL,                  -- automatic, e.g. CHF-0001
  refund_date DATE NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  payment_method ENUM('CASH','UPI','BANK_TRANSFER','CHEQUE','IN_BOOKS') NOT NULL,
  paid_from ENUM('CASH','BANK','OWN_DIVISION') NOT NULL,
  bank_account_id BIGINT UNSIGNED NULL,
  cash_account_id BIGINT UNSIGNED NULL,
  reference VARCHAR(60) NULL,
  status ENUM('RECORDED','CANCELLED') NOT NULL DEFAULT 'RECORDED',
  cancel_reason VARCHAR(300) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_chit_refund_no (legal_business_id, refund_no),
  KEY idx_chit_refund_member (legal_business_id, group_id, member_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE acct_expenses ADD COLUMN IF NOT EXISTS chit_group_id BIGINT UNSIGNED NULL AFTER branch_id;
CREATE INDEX IF NOT EXISTS idx_expense_chit_group ON acct_expenses (legal_business_id, chit_group_id);
