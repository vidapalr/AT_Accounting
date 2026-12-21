-- Author: Ravi Shanker Vidapalapati
-- Change (21 Dec 2026, review D26-02, D26-03, D26-04, D26-05): one chat request is worked on once; a WhatsApp
-- message's work and its reply are tracked apart; a message held because the company could not be looked up is told
-- apart from one sent to a number linked to no company.
-- Before: a chat request sent twice could start two assistant runs; a WhatsApp message counted as done even when its
-- reply was refused by WhatsApp; and every held message looked the same, so one held only by a passing failure could
-- never be handled.
-- Now: acct_ai_requests records each chat request once (WORKING, DONE with its answer, or FAILED to try again); the
-- inbox records whether the work is done, the reply to send, and when it was sent; and why a message is held.
-- 145: assistant chat requests (one run per request) + WhatsApp work done / reply sent / hold reason.
-- Used by the assistant chat, the WhatsApp webhook and the screen "Incoming WhatsApp messages". Before it is run: chat
-- requests are protected only by the draft key (as with 144), replies are sent as before, held messages stay held.
-- Needs 143 and 144 first.
-- Idempotent: safe to run more than once. No figures or posted entries change.

CREATE TABLE IF NOT EXISTS acct_ai_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  request_ref VARCHAR(80) NOT NULL,                   -- the reference the chat screen gives each request
  user_id BIGINT UNSIGNED NULL,
  status ENUM('WORKING','DONE','FAILED') NOT NULL DEFAULT 'WORKING',
  attempts INT UNSIGNED NOT NULL DEFAULT 1,
  answer_text TEXT NULL,                              -- the answer given, shown again if the same request comes back
  last_error VARCHAR(300) NULL,
  started_at DATETIME NOT NULL,
  finished_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ai_requests_ref (legal_business_id, request_ref),
  CONSTRAINT fk_ai_requests_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE acct_whatsapp_inbox ADD COLUMN IF NOT EXISTS work_done TINYINT(1) NOT NULL DEFAULT 0;   -- the message's work is saved
ALTER TABLE acct_whatsapp_inbox ADD COLUMN IF NOT EXISTS reply_text TEXT NULL;                     -- the reply to send for it
ALTER TABLE acct_whatsapp_inbox ADD COLUMN IF NOT EXISTS replied_at DATETIME NULL;                 -- when WhatsApp accepted the reply
ALTER TABLE acct_whatsapp_inbox ADD COLUMN IF NOT EXISTS hold_reason ENUM('LOOKUP_FAILED','UNLINKED') NULL;
