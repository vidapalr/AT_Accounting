-- Author: Ravi Shanker Vidapalapati
-- Created (14 Dec 2026, tracker 1.59 part 3, review 3.2): the data checks for rolling back a release.
-- Why: undoing the code does not undo what the newer version already saved. The newer version (14 Dec 2026 (b))
-- marks an assistant draft's request or save with the reference ai-draft-<id>; the older version looks for
-- ai-draft-<id>-request, so a draft left unfinished could send a second request after a rollback.
-- How: paste ONE STEP AT A TIME in phpMyAdmin (SQL tab) on the LIVE database, BEFORE undoing the code, and keep the
-- results (screenshot or export) with the release record. Steps 1 to 4 only read. Step 5 changes drafts: run it
-- only after reading steps 2 and 3. Replace 1 below with your company id if it is different
-- (Accounting > Accounting health shows it, or: SELECT id, legal_name FROM acct_legal_businesses).

SET @biz = 1;

-- STEP 1. Counts to compare before and after (write them down).
SELECT
  (SELECT COUNT(*) FROM acct_expenses WHERE legal_business_id = @biz) AS expenses,
  (SELECT COUNT(*) FROM acct_purchase_payments WHERE legal_business_id = @biz) AS supplier_payments,
  (SELECT COUNT(*) FROM acct_staff_advances WHERE legal_business_id = @biz) AS staff_advances,
  (SELECT COUNT(*) FROM acct_approval_requests WHERE legal_business_id = @biz) AS approval_requests,
  (SELECT COUNT(*) FROM acct_approval_requests WHERE legal_business_id = @biz AND status IN ('WAITING_CHECK','WAITING_FINAL','POSTING')) AS approvals_open,
  (SELECT COUNT(*) FROM acct_ai_drafts WHERE legal_business_id = @biz AND status IN ('WAITING','PROCESSING','FAILED')) AS drafts_open;

-- STEP 2. Unfinished assistant drafts (not yet done or thrown away).
SELECT id, kind, status, attempts, result_note, decided_at
  FROM acct_ai_drafts WHERE legal_business_id = @biz AND status IN ('WAITING','PROCESSING','FAILED') ORDER BY id;

-- STEP 3. Unfinished drafts that ALREADY saved something or sent a request under the newer reference.
-- These are the ones an older version could do a second time. Each row: what was made, its number and link.
SELECT d.id AS draft, d.kind, d.status AS draft_status, k.op_key, k.record_type, k.record_id, k.record_no, k.link
  FROM acct_ai_drafts d
  JOIN acct_operation_keys k ON k.legal_business_id = d.legal_business_id AND k.op_key = CONCAT('ai-draft-', d.id)
 WHERE d.legal_business_id = @biz AND d.status IN ('WAITING','PROCESSING','FAILED');

-- STEP 4. Approvals still open. "POSTING" means approved but the app stopped while posting: open the Approvals page
-- and press "Post it now" on each BEFORE the rollback (the newer version finds an entry already made instead of
-- making a second one).
SELECT id, kind, status, amount, summary, result_note
  FROM acct_approval_requests WHERE legal_business_id = @biz AND status IN ('WAITING_CHECK','WAITING_FINAL','POSTING') ORDER BY id;

-- STEP 5 (changes data; only after reading step 3). Close the drafts from step 3, so no version can run them again.
-- UPDATE acct_ai_drafts d
--   JOIN acct_operation_keys k ON k.legal_business_id = d.legal_business_id AND k.op_key = CONCAT('ai-draft-', d.id)
--    SET d.status = 'DONE',
--        d.result_note = CONCAT('Closed before rollback: already ', IF(k.record_type = 'APPROVAL_REQUEST', 'sent for approval', CONCAT('saved ', COALESCE(k.record_no, ''))))
--  WHERE d.legal_business_id = @biz AND d.status IN ('WAITING','PROCESSING','FAILED');

-- STEP 6. After the rollback, run STEP 1 again: expenses, supplier payments, advances and approval requests must
-- not have gone up except by work people really did. Only then give back "Assistant drafts" access.
