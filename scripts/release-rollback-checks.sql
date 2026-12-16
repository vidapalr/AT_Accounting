-- Author: Ravi Shanker Vidapalapati
-- Created (14 Dec 2026, tracker 1.59 part 3, review 3.2): the data checks for rolling back a release.
-- Change (14 Dec 2026, part 4, review 3.4): before, one company number was set once at the top (a separate run in
-- phpMyAdmin may forget it), only counts were compared, a reference was taken as proof that a record exists, and the
-- close step closed every matching draft. Now: every query works company by company with no setting; counts AND
-- rupee totals; references with no matching record and repeated references are listed; "being saved" drafts and
-- "being posted" approvals are listed (wait until none); the close step touches only the draft numbers you type.
-- Change (14 Dec 2026, part 5, review 4.3): supplier payment batches, purchases and purchase orders are checked in
-- steps 4 and 5; step 6 itself refuses a draft whose record is missing or that is still being saved; step 8 looks
-- at decreases as well as increases.
-- Why: undoing the code does not undo what the newer version saved, and a wrong total is as bad as a wrong count.
--
-- How: on the LIVE database, in phpMyAdmin (SQL tab), paste ONE STEP AT A TIME, BEFORE undoing the code. Keep every
-- result (Export > CSV, or a screenshot) with the release record, OUTSIDE the code (for example in the master
-- tracker or a dated folder), so the evidence survives the undo. Steps 1 to 5 only read. Step 6 changes drafts.
-- Step 9 only reads (held approvals; run it before AND after the undo).
-- Step 10 only reads (income tax payments in the books; run it before AND after an undo of release 2026-12-16 or
-- later). Added 16 Dec 2026, tracker 1.61 review D16-07.
-- Change (15 Dec 2026, tracker 1.60, review D10-02): step 9 added. Why: versions before 1.60 do not know the states
-- NEEDS_CHECK ("Needs checking") and CHECKED; after an undo they list such requests among the latest 100 finished ones
-- with no status words, so an unresolved difference in the books could drop out of sight.

-- STEP 1. Counts and rupee totals, company by company. Write them down (again after the rollback, step 8).
SELECT b.id AS company, b.legal_name,
  (SELECT COUNT(*) FROM acct_expenses x WHERE x.legal_business_id = b.id) AS expenses,
  (SELECT COALESCE(SUM(x.amount), 0) FROM acct_expenses x WHERE x.legal_business_id = b.id) AS expenses_rupees,
  (SELECT COUNT(*) FROM acct_purchase_payments x WHERE x.legal_business_id = b.id) AS supplier_payments,
  (SELECT COALESCE(SUM(x.amount), 0) FROM acct_purchase_payments x WHERE x.legal_business_id = b.id) AS supplier_payments_rupees,
  (SELECT COUNT(*) FROM acct_staff_advances x WHERE x.legal_business_id = b.id) AS staff_advances,
  (SELECT COALESCE(SUM(x.amount), 0) FROM acct_staff_advances x WHERE x.legal_business_id = b.id) AS staff_advances_rupees
FROM acct_legal_businesses b ORDER BY b.id;

-- STEP 2. Approval requests and assistant drafts by status, company by company.
SELECT legal_business_id AS company, 'approval request' AS what, status, COUNT(*) AS how_many, COALESCE(SUM(amount), 0) / 100 AS rupees
  FROM acct_approval_requests GROUP BY legal_business_id, status
UNION ALL
SELECT legal_business_id, 'assistant draft', status, COUNT(*), NULL
  FROM acct_ai_drafts GROUP BY legal_business_id, status
ORDER BY company, what, status;

-- STEP 3. Work still running. Wait and run again until this shows NO rows (a draft "being saved", an approval
-- "being posted"). An approval shown here for more than 5 minutes: press "Post it now" on the Approvals page.
SELECT legal_business_id AS company, 'assistant draft being saved' AS what, id, kind AS detail, decided_at AS since
  FROM acct_ai_drafts WHERE status = 'PROCESSING'
UNION ALL
SELECT legal_business_id, 'approval being posted', id, kind, final_at
  FROM acct_approval_requests WHERE status = 'POSTING'
ORDER BY company, since;

-- STEP 4. Unfinished assistant drafts that ALREADY sent a request or saved something under the newer reference,
-- and whether that record really exists. These are the drafts an older version could run a second time.
SELECT d.legal_business_id AS company, d.id AS draft, d.kind, d.status AS draft_status, k.op_key, k.record_type, k.record_id, k.record_no,
  CASE k.record_type
    WHEN 'APPROVAL_REQUEST' THEN (SELECT COUNT(*) FROM acct_approval_requests r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id)
    WHEN 'EXPENSE' THEN (SELECT COUNT(*) FROM acct_expenses r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id)
    WHEN 'STAFF_ADVANCE' THEN (SELECT COUNT(*) FROM acct_staff_advances r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id)
    WHEN 'PURCHASE' THEN (SELECT COUNT(*) FROM acct_purchase_headers r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id)
    WHEN 'PURCHASE_ORDER' THEN (SELECT COUNT(*) FROM acct_purchase_orders r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id)
    WHEN 'SUPPLIER_PAYMENT' THEN (SELECT COUNT(*) > 0 FROM acct_purchase_payments r WHERE BINARY r.batch_no = BINARY k.record_no AND r.legal_business_id = k.legal_business_id)
    ELSE NULL END AS record_found
  FROM acct_ai_drafts d
  JOIN acct_operation_keys k ON k.legal_business_id = d.legal_business_id
   AND k.op_key IN (CONCAT('ai-draft-', d.id), CONCAT('ai-draft-', d.id, '-request'))
 WHERE d.status IN ('WAITING', 'PROCESSING', 'FAILED')
 ORDER BY company, draft;

-- STEP 5. References that point to nothing (record_found 0 or the record was never written), and any reference used
-- twice (the unique key should make this impossible; a row here means the key is missing: tell the developer).
SELECT k.legal_business_id AS company, k.op_key, k.record_type, k.record_id, k.record_no, 'no record written' AS problem
  FROM acct_operation_keys k WHERE k.record_type IS NULL
UNION ALL
SELECT k.legal_business_id, k.op_key, k.record_type, k.record_id, k.record_no, 'record not found'
  FROM acct_operation_keys k
 WHERE (k.record_type = 'EXPENSE' AND NOT EXISTS (SELECT 1 FROM acct_expenses r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id))
    OR (k.record_type = 'APPROVAL_REQUEST' AND NOT EXISTS (SELECT 1 FROM acct_approval_requests r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id))
    OR (k.record_type = 'STAFF_ADVANCE' AND NOT EXISTS (SELECT 1 FROM acct_staff_advances r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id))
    OR (k.record_type = 'SUPPLIER_PAYMENT' AND NOT EXISTS (SELECT 1 FROM acct_purchase_payments r WHERE BINARY r.batch_no = BINARY k.record_no AND r.legal_business_id = k.legal_business_id))
    OR (k.record_type = 'PURCHASE' AND NOT EXISTS (SELECT 1 FROM acct_purchase_headers r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id))
    OR (k.record_type = 'PURCHASE_ORDER' AND NOT EXISTS (SELECT 1 FROM acct_purchase_orders r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id))
    -- Tracker 1.60 (15 Dec 2026): <reference>-payment links the payment saved with an approved expense.
    OR (k.record_type = 'EXPENSE_PAYMENT' AND NOT EXISTS (SELECT 1 FROM acct_expense_payments r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id))
UNION ALL
SELECT legal_business_id, op_key, NULL, COUNT(*), NULL, 'reference used twice'
  FROM acct_operation_keys GROUP BY legal_business_id, op_key HAVING COUNT(*) > 1
ORDER BY company, op_key;

-- STEP 6 (changes data). Close ONLY the drafts you checked in step 4 whose record_found is 1. Type their draft
-- numbers between the brackets (for example 12, 15) AND the company number, remove the -- at the start of the
-- lines, and run. The statement itself refuses any draft that is still being saved (PROCESSING) or whose record cannot
-- be found, even if typed by mistake. Check that "rows affected" equals the number you typed; if it is lower, run
-- step 4 again for the missing ones.
-- UPDATE acct_ai_drafts d
--   JOIN acct_operation_keys k ON k.legal_business_id = d.legal_business_id AND k.op_key IN (CONCAT('ai-draft-', d.id), CONCAT('ai-draft-', d.id, '-request'))
--    SET d.status = 'DONE', d.result_note = CONCAT('Closed before rollback: already ', IF(k.record_type = 'APPROVAL_REQUEST', 'sent for approval', CONCAT('saved ', COALESCE(k.record_no, ''))))
--  WHERE d.legal_business_id = 1 /* company */ AND d.id IN (0 /* draft numbers from step 4 */)
--    AND d.status IN ('WAITING', 'FAILED')
--    AND ((k.record_type = 'APPROVAL_REQUEST' AND EXISTS (SELECT 1 FROM acct_approval_requests r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id))
--      OR (k.record_type = 'EXPENSE' AND EXISTS (SELECT 1 FROM acct_expenses r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id))
--      OR (k.record_type = 'STAFF_ADVANCE' AND EXISTS (SELECT 1 FROM acct_staff_advances r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id))
--      OR (k.record_type = 'PURCHASE' AND EXISTS (SELECT 1 FROM acct_purchase_headers r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id))
--      OR (k.record_type = 'PURCHASE_ORDER' AND EXISTS (SELECT 1 FROM acct_purchase_orders r WHERE r.id = k.record_id AND r.legal_business_id = k.legal_business_id))
--      OR (k.record_type = 'SUPPLIER_PAYMENT' AND EXISTS (SELECT 1 FROM acct_purchase_payments r WHERE BINARY r.batch_no = BINARY k.record_no AND r.legal_business_id = k.legal_business_id)));

-- STEP 7. A draft from step 4 with record_found 0: do NOT close it. Tell the developer: the reference exists but the
-- record does not, so it must be decided by hand (the draft may need to be approved again, or thrown away).

-- STEP 8. After the rollback, run steps 1 and 2 again and compare with the before-results, company by company.
-- Any change in a count OR a rupee total, up or down, must be explained: by real work done meanwhile (list it), or it
-- is a problem to investigate before going on (a decrease means a record went missing or was changed). No approval
-- may be "being posted" and no draft "being saved" (step 3). Only then give back "Assistant drafts" access.

-- STEP 9 (reads only; tracker 1.60, review D10-02). Approval requests held because their saved record did not match
-- (NEEDS_CHECK) or closed by the owner after checking (CHECKED), with company, amount, record, reason and history.
-- Run it BEFORE the undo and export it (CSV) OUTSIDE the code; every row with status NEEDS_CHECK also goes on the
-- "Unresolved items" list in the master tracker (company, request number, amount, reason), because the older
-- version will not show it clearly. Run it again AFTER the undo: the same rows must still be there with the same
-- status, amount and reason (the undo does not change data). A row missing or changed is a problem to investigate.
-- Settle each NEEDS_CHECK row in the books by hand (the older version has no "Checked, close it" button); after the
-- release is put back, close it with a note on the Approvals page and take it off the unresolved list.
SELECT r.legal_business_id AS company, b.legal_name, r.id AS request_no, r.kind, r.status, r.amount / 100 AS rupees,
       r.result_id AS saved_record_id,
       (SELECT k.record_no FROM acct_operation_keys k WHERE k.legal_business_id = r.legal_business_id
         AND k.op_key = CONCAT('approval-', r.id)) AS saved_record_no,
       r.result_note AS reason, r.summary, q.full_name AS asked_by,
       DATE_FORMAT(CONVERT_TZ(r.created_at, '+00:00', '+05:30'), '%d %b %Y %H:%i') AS asked_at,
       (SELECT GROUP_CONCAT(CONCAT(DATE_FORMAT(CONVERT_TZ(e.occurred_at, '+00:00', '+05:30'), '%d %b %H:%i'), ' ', e.action, ' by ',
                COALESCE(u.full_name, e.actor_user_id), ': ', COALESCE(JSON_UNQUOTE(JSON_EXTRACT(e.details_json, '$.note')), ''))
                ORDER BY e.id SEPARATOR ' | ')
          FROM acct_audit_events e LEFT JOIN acct_app_users u ON u.id = e.actor_user_id
         WHERE e.legal_business_id = r.legal_business_id AND e.subject_type = 'APPROVAL_REQUEST' AND e.subject_id = r.id) AS history
  FROM acct_approval_requests r
  JOIN acct_legal_businesses b ON b.id = r.legal_business_id
  LEFT JOIN acct_app_users q ON q.id = r.requested_by
 WHERE r.status IN ('NEEDS_CHECK', 'CHECKED')
 ORDER BY r.legal_business_id, FIELD(r.status, 'NEEDS_CHECK', 'CHECKED'), r.id;

-- STEP 10 (reads only; tracker 1.61, review D16-07, 16 Dec 2026, Ravi Shanker Vidapalapati). From release 2026-12-16
-- on, an income tax payment paid from business bank or cash is in the books (owner's drawings), and removing the
-- payment reverses that entry. Versions BEFORE 2026-12-16 do not: after an undo, removing such a payment would leave
-- its entry in the books. So, while the code is undone: do NOT remove tax payments; if one must go, reverse its entry
-- by hand on Accounting > Journal (Reverse) and write it on the "Unresolved items" list. Run this BEFORE the undo
-- (export it outside the code) and AFTER: the same rows must still be there. A row with challan_status CANCELLED and
-- entry_live = 1 is a removed payment still in the books: reverse it by hand.
SELECT c.legal_business_id AS company, c.id AS tax_payment, c.status AS challan_status, c.paid_from,
       DATE_FORMAT(c.paid_on, '%Y-%m-%d') AS paid_on, c.amount, j.journal_no,
       IF(j.id IS NULL, NULL, NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id)) AS entry_live
  FROM acct_tax_challans c
  LEFT JOIN acct_journal_entries j ON j.legal_business_id = c.legal_business_id AND j.source_type = 'TAX_CHALLAN' AND j.source_id = c.id AND j.status = 'POSTED'
 WHERE c.paid_from IN ('BUSINESS_BANK', 'BUSINESS_CASH') OR j.id IS NOT NULL
 ORDER BY c.legal_business_id, c.paid_on, c.id, j.id;
