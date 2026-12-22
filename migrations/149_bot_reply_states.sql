-- Author: Ravi Shanker Vidapalapati
-- Change (22 Dec 2026, tracker 1.81): each reply the customer chatbot sends keeps its own state, so a reply WhatsApp
-- refused is sent again (on WhatsApp's redelivery or the owner's "Send again") and a reply WhatsApp accepted, or may
-- have accepted, is never sent twice. Before: a reply was written down as sent before WhatsApp answered, and a
-- redelivered message was skipped, so a refused reply was lost.
-- 149: customer chatbot reply states.
-- Used by the customer chatbot. Before it is run: replies work as before (sent once, not sent again). Needs nothing else.
-- Idempotent: safe to run more than once. No figures or posted entries change. Older rows keep send_status NULL (sent
-- by the earlier version; never sent again).

ALTER TABLE acct_bot_messages ADD COLUMN IF NOT EXISTS reply_to VARCHAR(100) NULL;        -- the customer's message this reply answers
ALTER TABLE acct_bot_messages ADD COLUMN IF NOT EXISTS send_status VARCHAR(10) NULL;      -- WAITING, SENDING, SENT, REFUSED, UNKNOWN
ALTER TABLE acct_bot_messages ADD COLUMN IF NOT EXISTS sending_at TIMESTAMP NULL;         -- when this attempt began sending it
ALTER TABLE acct_bot_messages ADD COLUMN IF NOT EXISTS sent_wa_id VARCHAR(128) NULL;      -- WhatsApp's number for the accepted reply
ALTER TABLE acct_bot_messages ADD COLUMN IF NOT EXISTS media_url VARCHAR(500) NULL;       -- a photo reply's picture
ALTER TABLE acct_bot_messages ADD COLUMN IF NOT EXISTS send_error VARCHAR(300) NULL;      -- why WhatsApp refused it
CREATE INDEX IF NOT EXISTS idx_bot_msg_reply ON acct_bot_messages (legal_business_id, reply_to, id);
