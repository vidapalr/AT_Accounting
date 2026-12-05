-- 118: Let a salary be settled partly by taking back a staff advance (owner, 5 Dec 2026).
-- The live database has a check, chk_exp_pay_source, that every expense payment names a cash drawer or a bank.
-- The part of a salary taken back against an advance moves no cash and no bank (payment_method 'ADVANCE'), so the
-- check refused it and Payroll said "one payment could not be saved". The app itself checks which drawer or bank pays
-- on every screen, so this check is removed. Safe to run more than once. No figures change.

ALTER TABLE acct_expense_payments DROP CONSTRAINT IF EXISTS chk_exp_pay_source;
