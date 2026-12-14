-- Author: Ravi Shanker Vidapalapati
-- Change (14 Dec 2026, tracker 1.56): kept in scripts/, not migrations/. Before: moved into migrations/, where the
-- GitHub check ran it on a fresh database and failed (the columns are already in db/base_schema_2026-10-28.sql).
-- Now: an old one-off set-up script, kept for the record. DO NOT RUN: every database already has these changes.

CREATE TABLE IF NOT EXISTS acct_opening_investor_bank_balances (
  legal_business_id BIGINT UNSIGNED NOT NULL,
  batch_id BIGINT UNSIGNED NOT NULL,
  bank_account_id BIGINT UNSIGNED NOT NULL,
  opening_amount DECIMAL(18, 2) NOT NULL,
  PRIMARY KEY (batch_id, bank_account_id),
  KEY idx_opening_investor_bank_business (
    legal_business_id,
    bank_account_id
  )
);
