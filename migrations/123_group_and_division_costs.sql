-- 123: Costs for the whole group or a whole division (owner, 7 Dec 2026: group labour licence renewal).
-- Until now every cost had to be booked to one branch, because the cost accounts (6000 and the other expense
-- accounts) demanded a division and a branch. Group costs come off the group's profit only, division costs off that
-- division and the group; branch profit (and branch investors) are not touched.
-- This lets the expense accounts, and "Expenses not yet paid" (2200, or the account mapped to it), take entries
-- with no branch. Cash drawers still belong to their branch.
-- Idempotent: safe to run more than once. No figures change.

-- Codes are compared byte for byte (BINARY), so tables made at different times with different collations still match.
UPDATE acct_chart_of_accounts a
   SET a.requires_division = 0, a.requires_branch = 0
 WHERE a.account_type = 'EXPENSE';

UPDATE acct_chart_of_accounts a
   SET a.requires_division = 0, a.requires_branch = 0
 WHERE EXISTS (SELECT 1 FROM acct_account_map m
                WHERE m.legal_business_id = a.legal_business_id AND BINARY m.role_key = BINARY 'ACCRUED_EXPENSES'
                  AND BINARY m.account_code = BINARY a.account_code)
    OR (BINARY a.account_code = BINARY '2200'
        AND NOT EXISTS (SELECT 1 FROM acct_account_map m2 WHERE m2.legal_business_id = a.legal_business_id AND BINARY m2.role_key = BINARY 'ACCRUED_EXPENSES'));
