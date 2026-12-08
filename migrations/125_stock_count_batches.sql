-- 125: Count stock by batch (tracker 3.17 phase B). On Count stock, medicines and other items with batch and
-- expiry get one row per batch, so a missing pack is written off from the right batch and an expired batch can
-- be counted on its own. Before this is run the count works as before (one row per item).
-- Idempotent: safe to run more than once. No figures or posted entries change.

ALTER TABLE acct_stock_count_lines ADD COLUMN IF NOT EXISTS batch_id BIGINT UNSIGNED NULL;
ALTER TABLE acct_stock_count_lines ADD COLUMN IF NOT EXISTS batch_key BIGINT UNSIGNED AS (COALESCE(batch_id, 0)) STORED;

-- One item may now have several rows in one count (one per batch).
ALTER TABLE acct_stock_count_lines
  DROP INDEX IF EXISTS uq_count_line,
  DROP INDEX IF EXISTS uq_count_line_v2,
  ADD UNIQUE INDEX uq_count_line_v2 (count_id, variant_id, batch_key);
