-- 118: NOT NEEDED (5 Dec 2026). Kept only so the number is not reused.
-- Payroll's advance problem was the live check chk_exp_pay_method (a cash payment must be by cash); the app now saves
-- the "taken back against advance" part without calling it cash, so no database change is needed.
-- Running this file does nothing harmful: it removes a check that does not exist.

ALTER TABLE acct_expense_payments DROP CONSTRAINT IF EXISTS chk_exp_pay_source;
