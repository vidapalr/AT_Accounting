-- 120: Salaries of people who work at the group office (not a shop) can be entered in the books (owner, 5 Dec 2026).
-- The salary accounts (standard 6010 Salaries and 6015 Employer PF/ESI, or the accounts chosen for them on
-- Accounting > Account mapping) demanded a division, so a group-office salary could never be posted. Group costs are
-- part of the group's profit (profit is shown for branch, division and group), so these accounts no longer insist on a
-- division. Shop staff are still tagged with their division and branch as before.
-- Idempotent: safe to run more than once. No figures change.

-- Codes are compared byte for byte (BINARY), so tables made at different times with different collations still match.
UPDATE acct_chart_of_accounts a
   SET a.requires_division = 0, a.requires_branch = 0
 WHERE a.account_type = 'EXPENSE'
   AND (
     EXISTS (SELECT 1 FROM acct_account_map m
              WHERE m.legal_business_id = a.legal_business_id AND m.role_key IN ('SALARY', 'EMPLOYER_CONTRIBUTION')
                AND BINARY m.account_code = BINARY a.account_code)
     OR (BINARY a.account_code = BINARY '6010' AND NOT EXISTS (SELECT 1 FROM acct_account_map m2 WHERE m2.legal_business_id = a.legal_business_id AND BINARY m2.role_key = BINARY 'SALARY'))
     OR (BINARY a.account_code = BINARY '6015' AND NOT EXISTS (SELECT 1 FROM acct_account_map m3 WHERE m3.legal_business_id = a.legal_business_id AND BINARY m3.role_key = BINARY 'EMPLOYER_CONTRIBUTION'))
   );

-- Records with a branch but no division (made before branches carried their division everywhere): take the
-- division from the branch, so their costs can be entered in the books.
UPDATE acct_employees e JOIN acct_branches b ON b.id = e.branch_id AND b.legal_business_id = e.legal_business_id
   SET e.division_id = b.division_id
 WHERE e.division_id IS NULL AND e.branch_id IS NOT NULL;

UPDATE acct_expenses x JOIN acct_branches b ON b.id = x.branch_id AND b.legal_business_id = x.legal_business_id
   SET x.division_id = b.division_id
 WHERE x.division_id IS NULL AND x.branch_id IS NOT NULL;
