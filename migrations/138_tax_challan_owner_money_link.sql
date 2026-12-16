-- 138: Links an income tax payment to the exact "Owner money taken out" entry it was already booked as, and lets each
-- such entry be linked to one tax payment only. Used by Tax > Tax paid when "Already entered in Owner money" is chosen.
-- Before this is run: that choice is refused with a message (nothing is guessed). Safe to run more than once. No
-- figures change.
-- Author: Ravi Shanker Vidapalapati
-- Change (16 Dec 2026, tracker 1.61 review D16-01): before, "Already entered in Owner money" was refused by mistake
-- and, had it worked, named no entry, so the same withdrawal could have been claimed by two tax payments. Now: the
-- entry is named and unique per company. Why: the same money must never be booked twice or claimed twice.

ALTER TABLE acct_tax_challans ADD COLUMN IF NOT EXISTS owner_money_id BIGINT UNSIGNED NULL;
ALTER TABLE acct_tax_challans ADD UNIQUE KEY IF NOT EXISTS uq_tax_challan_owner_money (legal_business_id, owner_money_id);
