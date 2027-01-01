-- Author: Ravi Shanker Vidapalapati
-- Change (1 Jan 2027, owner 1 Jan 13:01 "every month 18th is bill date and payment date will be following 20 days"):
-- 158: a credit card in My money can be due a number of days after each bill date. Before: only a day of the month
-- (due_day). Now: due_after_days, when set, decides the due date (bill date + that many days) and due_day is left empty.
-- Used by My money > Accounts and cards. Before it is run: cards keep the day of the month; choosing "days after the
-- bill" says this file is needed (nothing is saved).
-- Idempotent: safe to run more than once. No figures change.

ALTER TABLE acct_owner_accounts ADD COLUMN IF NOT EXISTS due_after_days TINYINT UNSIGNED NULL AFTER due_day;
