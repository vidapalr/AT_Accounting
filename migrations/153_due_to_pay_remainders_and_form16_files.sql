-- Author: Ravi Shanker Vidapalapati
-- Change (23 Dec 2026, review D34 on D33-06 and D33-05):
-- 1. Due to pay: a plan whose payment was partly cancelled can have the rest planned again, once. remainder_of points
--    from the new plan to the plan it continues; the unique key lets the database refuse a second one (two people,
--    or a double press, can never plan the same remainder twice).
-- 2. Form 16 PDFs are kept in each owner's own folder; their names are longer, so file_key gets room for them.
-- 153: Due to pay remainders and longer Form 16 file names. Needs 150 and 151.
-- Used by Accounting > Due to pay ("Plan the remaining amount") and My money > Business and tax (Form 16 PDF).
-- Before it is run: Due to pay shows a part-cancelled plan but cannot plan the rest (says this file is needed); a Form
-- 16 PDF whose name does not fit is refused with the reason.
-- Idempotent: safe to run more than once. No figures or posted entries change.

ALTER TABLE acct_scheduled_payments ADD COLUMN IF NOT EXISTS remainder_of BIGINT UNSIGNED NULL AFTER note;
ALTER TABLE acct_scheduled_payments ADD UNIQUE KEY IF NOT EXISTS uq_sched_remainder_of (remainder_of);
ALTER TABLE acct_personal_form16 MODIFY COLUMN file_key VARCHAR(160) NULL;
