-- 115: Every branch gets its shop-floor stock place (owner, 4 Dec 2026). A branch made in Set-up > Branches had
-- none, so it could not make bills or receive stock. New branches now get one automatically; this file gives one
-- to each existing branch that has none (named "<branch> shop", code LOC-B<branch id>).
-- Idempotent: a branch that already has a RETAIL place is skipped. Nothing in the books changes.

INSERT IGNORE INTO acct_inventory_locations (legal_business_id, division_id, branch_id, location_code, location_name, location_type, status, created_by)
SELECT b.legal_business_id, b.division_id, b.id, CONCAT('LOC-B', b.id), LEFT(CONCAT(b.branch_name, ' shop'), 150), 'RETAIL', 'ACTIVE',
       (SELECT a.user_id FROM acct_user_access a WHERE a.legal_business_id = b.legal_business_id AND a.role = 'GROUP_OWNER' ORDER BY a.user_id LIMIT 1)
  FROM acct_branches b
 WHERE b.status = 'ACTIVE'
   AND NOT EXISTS (SELECT 1 FROM acct_inventory_locations l WHERE l.legal_business_id = b.legal_business_id AND l.branch_id = b.id AND l.location_type = 'RETAIL');
