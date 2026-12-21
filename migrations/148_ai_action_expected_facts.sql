-- Author: Ravi Shanker Vidapalapati
-- Change (21 Dec 2026, review D29-02): each action on an assistant request's list keeps the facts the message asked
-- for (the amount, the person, the date), written when the list is made, so the app can check the saved draft against
-- them. Before: an action was ticked off by any draft of the same kind, so a ₹2,000 draft finished a ₹200 request.
-- 148: expected facts on assistant actions.
-- Used by the assistant (chat and staff WhatsApp). Before it is run: actions that move money are never ticked off by
-- themselves (the message stays unfinished until the owner closes it); other actions work as with 147. Needs 147 first.
-- Idempotent: safe to run more than once. No figures or posted entries change.

ALTER TABLE acct_ai_request_actions ADD COLUMN IF NOT EXISTS expected_json VARCHAR(500) NULL;   -- {"amount":"200.00","person":"Ravi","date":"2026-12-21"}
