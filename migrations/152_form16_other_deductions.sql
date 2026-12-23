-- Author: Ravi Shanker Vidapalapati
-- Change (23 Dec 2026, review D33-04): Form 16 "other deductions under section 16" (professional tax, entertainment
-- allowance), which Part B shows besides the standard deduction. Before: no box, so a genuine certificate with
-- professional tax did not add up and could not be saved.
-- 152: Form 16 other section 16 deductions. Needs 150.
-- Used by My money > Business and tax. Before it is run: Form 16 still saves without the box (taken as none only for
-- rows saved before; the screen says this file is needed to save one with other deductions).
-- Idempotent: safe to run more than once. No figures or posted entries change; saved Form 16 rows keep 0 here.

ALTER TABLE acct_personal_form16 ADD COLUMN IF NOT EXISTS other_deductions DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER standard_deduction;
