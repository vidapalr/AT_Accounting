-- 105: Purchase orders follow the goods actually received (review PO-01).
-- A purchase made from an order remembers the order. The order shows ordered, received and still to come per
-- item, and becomes Partly received / Received only when receipts are posted. "Close the rest" ends an order
-- the supplier will not complete. Orders marked Received whose purchase was never posted are opened again.
-- Idempotent: safe to run more than once.

ALTER TABLE acct_purchase_headers ADD COLUMN IF NOT EXISTS purchase_order_id BIGINT UNSIGNED NULL;
ALTER TABLE acct_purchase_headers ADD INDEX IF NOT EXISTS idx_purchase_from_order (legal_business_id, purchase_order_id);
ALTER TABLE acct_purchase_orders MODIFY status ENUM('OPEN','PART_RECEIVED','RECEIVED','CLOSED','CANCELLED') NOT NULL DEFAULT 'OPEN';

-- Purchases already made from an order (the old one-purchase link).
UPDATE acct_purchase_headers h
  JOIN acct_purchase_orders o ON o.purchase_id = h.id AND o.legal_business_id = h.legal_business_id
   SET h.purchase_order_id = o.id
 WHERE h.purchase_order_id IS NULL;

-- An order marked Received whose purchase was never posted is still waiting for its goods.
UPDATE acct_purchase_orders o
   SET o.status = 'OPEN'
 WHERE o.status = 'RECEIVED'
   AND NOT EXISTS (
     SELECT 1 FROM acct_purchase_headers h
      WHERE h.legal_business_id = o.legal_business_id AND h.purchase_order_id = o.id AND h.status = 'POSTED'
   );
