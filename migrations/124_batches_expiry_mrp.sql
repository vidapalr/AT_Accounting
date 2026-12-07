-- 124: Batch, expiry date and MRP (tracker 3.17). Items switched to "has batch and expiry" keep their stock per
-- batch: buying asks for batch, expiry and MRP; selling takes the batch that expires first, never an expired one,
-- never above MRP. Items of medicine divisions are switched on; everything else stays as it is.
-- Before this is run nothing changes anywhere (the app checks). Idempotent: safe to run more than once.

ALTER TABLE acct_product_variants ADD COLUMN IF NOT EXISTS track_batches TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS acct_stock_batches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  division_id BIGINT UNSIGNED NOT NULL,
  variant_id BIGINT UNSIGNED NOT NULL,
  batch_no VARCHAR(60) NOT NULL,
  expiry_date DATE NULL,
  mrp DECIMAL(12,2) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_batch (legal_business_id, variant_id, batch_no, expiry_date),
  KEY idx_batch_expiry (legal_business_id, division_id, expiry_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE acct_stock_movements ADD COLUMN IF NOT EXISTS batch_id BIGINT UNSIGNED NULL;
CREATE INDEX IF NOT EXISTS idx_stock_movements_batch ON acct_stock_movements (legal_business_id, location_id, variant_id, batch_id);

-- One bill line sold from two batches makes two stock rows, so the key that stops a line being entered twice
-- now includes the batch (0 = no batch). Same key name as file 052.
ALTER TABLE acct_stock_movements ADD COLUMN IF NOT EXISTS batch_key BIGINT UNSIGNED AS (COALESCE(batch_id, 0)) STORED;
ALTER TABLE acct_stock_movements
  DROP INDEX IF EXISTS uq_stock_source_line_v2,
  ADD UNIQUE INDEX uq_stock_source_line_v2 (legal_business_id, movement_type, source_type, source_id, source_line_id, batch_key);

ALTER TABLE acct_purchase_lines ADD COLUMN IF NOT EXISTS expiry_date DATE NULL;
ALTER TABLE acct_purchase_lines ADD COLUMN IF NOT EXISTS mrp DECIMAL(12,2) NULL;

-- Medicine divisions: every item has batch and expiry (they can be switched off item by item).
UPDATE acct_product_variants v
  JOIN acct_divisions d ON d.id = v.division_id
   SET v.track_batches = 1
 WHERE BINARY d.trade_type = BINARY 'MEDICINE';
