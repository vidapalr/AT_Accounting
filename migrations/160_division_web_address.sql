-- Author: Ravi Shanker Vidapalapati
-- Change (1 Jan 2027, owner 1 Jan 19:45 "i need seperate urls for each division to the employees").
-- 160: a web address can belong to one division (chits.abhiraminc.com for Abhiram Chits). Staff who sign in at that
-- address work only in that division and see only its screens; the owner still sees everything. Company addresses
-- (division empty) work as before.
-- Used by sign-in and every page's access check, and Set-up > Divisions ("Staff web address").
-- Before it is run: every address works as a company address, as today; saving a staff web address says this file
-- is needed.
-- Idempotent: safe to run more than once. No figures change.

ALTER TABLE acct_business_hosts ADD COLUMN IF NOT EXISTS division_id BIGINT UNSIGNED NULL AFTER legal_business_id;
ALTER TABLE acct_business_hosts ADD INDEX IF NOT EXISTS idx_business_hosts_division (legal_business_id, division_id);
