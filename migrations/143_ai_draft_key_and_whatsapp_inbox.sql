-- Author: Ravi Shanker Vidapalapati
-- Change (20 Dec 2026, review D25: AI-02 and D25-09): one WhatsApp message makes one draft, and every incoming message
-- is kept once by its WhatsApp message id. Before: a message WhatsApp delivered twice could make two drafts, and a
-- message whose company could not be told was given to the default company. Now: a draft carries a key made from the
-- message (unique per company), and incoming messages are recorded once (a repeat is ignored; one whose company is
-- unknown is held, not handled).
-- 143: draft key on assistant drafts + the WhatsApp inbox (message id, company, status).
-- Used by the WhatsApp webhook and the assistant's "save draft". Before it is run: messages are handled as before
-- (no protection against a repeated delivery).
-- Idempotent: safe to run more than once. No figures or posted entries change.

ALTER TABLE acct_ai_drafts ADD COLUMN IF NOT EXISTS draft_key CHAR(64) NULL;
ALTER TABLE acct_ai_drafts ADD UNIQUE KEY IF NOT EXISTS uq_ai_drafts_key (legal_business_id, draft_key);

CREATE TABLE IF NOT EXISTS acct_whatsapp_inbox (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  provider_message_id VARCHAR(128) NOT NULL,          -- WhatsApp's own id for the message (wamid...), unique worldwide
  legal_business_id BIGINT UNSIGNED NULL,             -- NULL while the company could not be told (status HELD)
  phone_number_id VARCHAR(64) NULL,                   -- which of our WhatsApp numbers it came to
  from_phone VARCHAR(20) NULL,
  status ENUM('RECEIVED','DONE','HELD') NOT NULL DEFAULT 'RECEIVED',
  note VARCHAR(300) NULL,
  received_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  done_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_whatsapp_inbox_message (provider_message_id),
  KEY idx_whatsapp_inbox_business (legal_business_id, status, id),
  CONSTRAINT fk_whatsapp_inbox_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
