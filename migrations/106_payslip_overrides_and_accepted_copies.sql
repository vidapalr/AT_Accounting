-- 106: Payroll and letters follow-up from the review (HR-02, HR-03, HR-04).
-- 1. A draft payslip remembers whether the days paid or the advance were typed in by hand. "Work out again"
--    keeps a typed figure and refreshes everything else from the attendance register.
--    Drafts made before this file start as not typed in, so check their days once after "Work out again".
-- 2. When the accepted copy of a letter could not be made, the reason is kept so HR sees it and can make it again.
-- Idempotent: safe to run more than once.

ALTER TABLE acct_payslips ADD COLUMN IF NOT EXISTS days_set_by_hand TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE acct_payslips ADD COLUMN IF NOT EXISTS advance_set_by_hand TINYINT(1) NOT NULL DEFAULT 0;

ALTER TABLE acct_letter_sends ADD COLUMN IF NOT EXISTS copy_error VARCHAR(255) NULL;
