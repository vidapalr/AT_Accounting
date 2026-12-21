-- Author: Ravi Shanker Vidapalapati
-- Change (21 Dec 2026, review D27-02 and D27-04, and the cached-answer check): the separate actions each WhatsApp
-- message or chat request asks for are written down before any draft is saved, and each is ticked off by the draft that
-- did it; a WhatsApp reply is marked "sending" just before it is sent; a chat request keeps which lookups its answer used.
-- Before: the assistant's own words decided that a message was finished, so a missing second action could pass; a reply
-- WhatsApp had already accepted could be sent again after an interruption; and a stored chat answer was shown again even
-- if the person's access had changed since.
-- 147: assistant action lists + WhatsApp reply "sending" mark + lookups used by a chat answer.
-- Used by the assistant (chat and staff WhatsApp), the WhatsApp webhook and "Incoming WhatsApp messages".
-- Before it is run: drafts are saved as with 145 (no action list), replies are sent as with 145, and stored chat
-- answers are not shown again (the request is answered afresh). Needs 145 first.
-- Idempotent: safe to run more than once. No figures or posted entries change.

CREATE TABLE IF NOT EXISTS acct_ai_request_actions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  legal_business_id BIGINT UNSIGNED NOT NULL,
  source_ref VARCHAR(140) NOT NULL,                   -- wa:<message id> or chat:<request id>
  seq INT UNSIGNED NOT NULL,                          -- 1, 2, 3... in the order first written down
  kind VARCHAR(20) NOT NULL,                          -- the draft kind this action needs
  summary VARCHAR(300) NOT NULL,
  draft_id BIGINT UNSIGNED NULL,                      -- the draft that did it (NULL: still to do)
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ai_request_action (legal_business_id, source_ref, seq),
  CONSTRAINT fk_ai_request_actions_business FOREIGN KEY (legal_business_id) REFERENCES acct_legal_businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE acct_whatsapp_inbox ADD COLUMN IF NOT EXISTS reply_sending_at DATETIME NULL;   -- just before the reply was handed to WhatsApp
ALTER TABLE acct_ai_requests ADD COLUMN IF NOT EXISTS tools_used VARCHAR(500) NULL;        -- the lookups the stored answer used
