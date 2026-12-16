-- 137: Where each income tax payment was paid from (business bank account, business cash drawer, or the owner's own
-- money), so tax paid from the business is in the books as the owner's drawings and the bank and cash agree.
-- Before this is run: the Tax > Challans screen saves as before (no "paid from") and the books integrity check lists
-- such payments as "paid from not recorded". Safe to run more than once. No figures change by running it; a payment
-- is only booked after "paid from" is chosen.
-- Author: Ravi Shanker Vidapalapati
-- Change (16 Dec 2026, tracker 1.61 part C, finding F1): before, a challan was saved with no bank or cash account and
-- never reached the books, so income tax paid from the business account left the bank in the books higher than the
-- real bank. Now: paid_from (and the account) is kept; business money is posted as drawings. Why: owner's decision
-- 16 Dec 2026, tax may be paid from business bank or cash, or the owner's own cash or bank.

-- OWNER_MONEY_ENTRY: already entered as "Owner money taken out" (the screen's earlier advice), so nothing more is booked.
ALTER TABLE acct_tax_challans ADD COLUMN IF NOT EXISTS paid_from ENUM('BUSINESS_BANK','BUSINESS_CASH','OWNER_OWN','OWNER_MONEY_ENTRY') NULL;
ALTER TABLE acct_tax_challans ADD COLUMN IF NOT EXISTS bank_account_id BIGINT UNSIGNED NULL;
ALTER TABLE acct_tax_challans ADD COLUMN IF NOT EXISTS cash_account_id BIGINT UNSIGNED NULL;
