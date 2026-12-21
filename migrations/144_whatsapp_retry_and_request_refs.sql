-- Author: Ravi Shanker Vidapalapati
-- Change (21 Dec 2026, review D25-F02 and D25-F05): a WhatsApp message that failed part way is tried again, and a
-- chat request never makes two drafts. Before: the inbox kept only the message id, so a message whose handling failed
-- was skipped as a repeat when WhatsApp delivered it again (the request was lost); and two identical chat requests at
-- the same moment could both save a draft. Now: the inbox keeps the message itself, how many attempts were made and
-- the last error, a FAILED and a CLOSED status, and a history of every change; each assistant draft records the
-- WhatsApp message or chat request it came from.
-- 144: WhatsApp inbox retries (message text, attempts, error, history) + the request each assistant draft came from.
-- Used by the WhatsApp webhook, the new screen "Incoming WhatsApp messages" and the assistant's "save draft".
-- Before it is run: messages are handled as with 143 (a failed one is not tried again) and the new screen says the
-- file is needed. Needs 143 first.
-- Idempotent: safe to run more than once. No figures or posted entries change.

ALTER TABLE acct_whatsapp_inbox ADD COLUMN IF NOT EXISTS payload_json MEDIUMTEXT NULL;       -- the message as received
ALTER TABLE acct_whatsapp_inbox ADD COLUMN IF NOT EXISTS contact_name VARCHAR(120) NULL;
ALTER TABLE acct_whatsapp_inbox ADD COLUMN IF NOT EXISTS attempts INT UNSIGNED NOT NULL DEFAULT 1;
ALTER TABLE acct_whatsapp_inbox ADD COLUMN IF NOT EXISTS claimed_at DATETIME NULL;            -- when the current attempt began
ALTER TABLE acct_whatsapp_inbox ADD COLUMN IF NOT EXISTS last_error VARCHAR(300) NULL;
ALTER TABLE acct_whatsapp_inbox ADD COLUMN IF NOT EXISTS closed_by BIGINT UNSIGNED NULL;
ALTER TABLE acct_whatsapp_inbox MODIFY COLUMN status ENUM('RECEIVED','DONE','HELD','FAILED','CLOSED') NOT NULL DEFAULT 'RECEIVED';

CREATE TABLE IF NOT EXISTS acct_whatsapp_inbox_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  inbox_id BIGINT UNSIGNED NOT NULL,
  attempt INT UNSIGNED NOT NULL,
  status VARCHAR(20) NOT NULL,                        -- the status this change set
  note VARCHAR(300) NULL,
  changed_by BIGINT UNSIGNED NULL,                    -- NULL when WhatsApp's delivery did it
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_whatsapp_inbox_history (inbox_id, id),
  CONSTRAINT fk_whatsapp_inbox_history FOREIGN KEY (inbox_id) REFERENCES acct_whatsapp_inbox (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE acct_ai_drafts ADD COLUMN IF NOT EXISTS source_ref VARCHAR(140) NULL;          -- wa:<message id> or chat:<request id>
ALTER TABLE acct_ai_drafts ADD KEY IF NOT EXISTS idx_ai_drafts_source_ref (legal_business_id, source_ref);
