-- Author: Ravi Shanker Vidapalapati
-- Change (23 Dec 2026, tracker 4.5 and 4.10): two new lists, nothing existing changes.
-- 1. acct_festivals (4.5): the festival and season dates the owner keeps, each year with its own dates (festivals move
--    with the calendar). The Running low page uses last year's dates of the same festival to suggest how much to
--    order before this year's. Before: reorder was only "at or below the minimum". Now: festival suggestions too.
-- 2. acct_place_budgets (4.10): a division's or the group's own budget, for costs and sales not at any branch
--    (warehouse, division or group office). Before: a division's budget was only the sum of its branch budgets, so
--    its own spending had no limit. Now: division = its branches + its own; group = everything + its own.
-- 154: Festival dates and division / group budgets.
-- Used by Stock > Running low (festival suggestions) and Reports > Budget against actual.
-- Before it is run: the festival box and the division / group budget boxes say this file is needed; everything else
-- works as before.
-- Idempotent: safe to run more than once. No figures or posted entries change.

CREATE TABLE IF NOT EXISTS acct_festivals (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  festival_name VARCHAR(80) NOT NULL,
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  status ENUM('ACTIVE','REMOVED') NOT NULL DEFAULT 'ACTIVE',
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_by BIGINT UNSIGNED NULL,
  removed_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  KEY idx_festivals_business (legal_business_id, status, starts_on),
  CONSTRAINT fk_festivals_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS acct_place_budgets (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  month CHAR(7) NOT NULL,
  budget_level ENUM('DIVISION','GROUP') NOT NULL,
  division_id BIGINT UNSIGNED NOT NULL DEFAULT 0,      -- 0 for the group
  sales_target BIGINT NOT NULL DEFAULT 0,              -- paise
  expense_limit BIGINT NOT NULL DEFAULT 0,             -- paise
  updated_by BIGINT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_place_budget (legal_business_id, month, budget_level, division_id),
  CONSTRAINT fk_place_budgets_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
