-- Author: Ravi Shanker Vidapalapati
-- Change (14 Dec 2026, tracker 1.54, review findings 04 and 05): one fixed reference per approval and per
-- assistant draft. Before: approving again after a timeout or an interruption could save the same entry twice.
-- Now: the first save writes its reference here in the same transaction as the entry; a second try finds it and
-- opens the record already made. Why: the same money must never be booked twice.
-- 135: references already used for a save (approvals, assistant drafts).
-- Used by Approvals, Assistant drafts, Shop spending, Expenses, Supplier payments, Purchases, Purchase orders and
-- Staff advances. Before it is run everything works as before, without this protection.
-- Idempotent: safe to run more than once. No figures or posted entries change.

CREATE TABLE IF NOT EXISTS acct_operation_keys (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  op_key VARCHAR(80) NOT NULL,                 -- e.g. approval-12, ai-draft-40
  record_type VARCHAR(40) NULL,                -- EXPENSE, SUPPLIER_PAYMENT, PURCHASE, ...
  record_id BIGINT UNSIGNED NULL,
  record_no VARCHAR(60) NULL,                  -- the number people read (EXP-..., PAY-...)
  link VARCHAR(300) NULL,                      -- where the record opens
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_operation_key (legal_business_id, op_key),
  CONSTRAINT fk_operation_keys_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
