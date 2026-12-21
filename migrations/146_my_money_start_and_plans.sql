-- Author: Ravi Shanker Vidapalapati
-- Change (21 Dec 2026, tracker 1.77, owner 19 Dec 20:16 and 20:50): My money gets a clean start date and a
-- "Plans and ideas" notebook. Before: My money had no start date, so old and new entries could mix, and there was no
-- place to keep dated plans and ideas. Now: the owner sets a start date (1 Jan 2027) and types each account's balance
-- that morning; any difference is one dated "balance set for the start" line (ADJUST_IN / ADJUST_OUT, which is not
-- income or spending); money entries dated before the start are refused afterwards. Plans and ideas are kept with
-- their date, kind and stage, and every change of stage or added thought is kept with its own date.
-- 146: My money start date and starting balances + Plans and ideas (notes and their dated updates).
-- Used by My money (Overview "Start fresh", and the new tab "Plans and ideas"). Only the owner who wrote them sees
-- them. Before it is run: My money works as before and the new tab and step ask for this file.
-- Idempotent: safe to run more than once. No figures or posted entries change (business books are not touched).

ALTER TABLE acct_personal_entries MODIFY COLUMN kind ENUM('INCOME','EXPENSE','TRANSFER','LOAN_GIVEN','LOAN_TAKEN','LOAN_RECEIVED','LOAN_PAID','INVEST','REDEEM','ADJUST_IN','ADJUST_OUT') NOT NULL;

CREATE TABLE IF NOT EXISTS acct_personal_settings (
  legal_business_id BIGINT UNSIGNED NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  start_date DATE NULL,                               -- My money counts from this date; entries before it are refused
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (legal_business_id, owner_user_id),
  CONSTRAINT fk_personal_settings_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS acct_personal_start_balances (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  account_id BIGINT UNSIGNED NOT NULL,
  start_date DATE NOT NULL,
  balance DECIMAL(14,2) NOT NULL,                     -- the balance typed for the morning of the start date (a card: below zero when owed)
  found_balance DECIMAL(14,2) NOT NULL,               -- what My money had for that morning when it was typed
  entry_id BIGINT UNSIGNED NULL,                      -- the correcting line, when they differed
  set_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_personal_start_balance (legal_business_id, owner_user_id, account_id, start_date),
  CONSTRAINT fk_personal_start_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS acct_personal_notes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  noted_on DATE NOT NULL,
  title VARCHAR(150) NOT NULL,
  body TEXT NULL,
  kind ENUM('BUSINESS','PERSONAL','INVESTMENT','OTHER') NOT NULL DEFAULT 'OTHER',
  status ENUM('IDEA','PLANNED','DOING','DONE','DROPPED') NOT NULL DEFAULT 'IDEA',
  target_date DATE NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_personal_notes_owner (legal_business_id, owner_user_id, noted_on),
  CONSTRAINT fk_personal_notes_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS acct_personal_note_updates (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  note_id BIGINT UNSIGNED NOT NULL,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  noted_on DATE NOT NULL,
  words TEXT NULL,                                    -- a thought added on that date
  status_from VARCHAR(10) NULL,                       -- the stage it moved from and to, when it moved
  status_to VARCHAR(10) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_personal_note_updates (note_id, id),
  CONSTRAINT fk_personal_note_updates_note FOREIGN KEY (note_id) REFERENCES acct_personal_notes (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
