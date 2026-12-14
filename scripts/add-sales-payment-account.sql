-- Author: Ravi Shanker Vidapalapati
-- Change (14 Dec 2026, tracker 1.56): kept in scripts/, not migrations/. Before: moved into migrations/, where the
-- GitHub check ran it on a fresh database and failed (the columns are already in db/base_schema_2026-10-28.sql).
-- Now: an old one-off set-up script, kept for the record. DO NOT RUN: every database already has these changes.

ALTER TABLE acct_sales_payments
  ADD COLUMN payment_account_type ENUM('BANK', 'CASH', 'CARD', 'UPI', 'OTHERS') NULL
    AFTER payment_date,
  ADD COLUMN bank_account_id BIGINT UNSIGNED NULL
    AFTER payment_account_type,
  ADD COLUMN cash_account_id BIGINT UNSIGNED NULL
    AFTER bank_account_id;
