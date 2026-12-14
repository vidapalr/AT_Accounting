-- 136: One attempt at a time posts an approved request ("Post it now"): each posting gets an attempt number, and only
-- the attempt that still owns the request may write "Approved and posted" or "Could not post" and its history line.
-- Before this is run: posting works as before, without the attempt check. Safe to run more than once. No figures change.
-- Author: Ravi Shanker Vidapalapati
-- Change (14 Dec 2026, tracker 1.59 part 4, review 4.3 / D2-05): before, a slow first posting that finished after
-- "Post it now" had started a second one could write its result and history over the newer one (the money itself
-- was already protected by 135). Now: the attempt number decides who writes. Why: the approval's status and history
-- must match what really happened.

ALTER TABLE acct_approval_requests ADD COLUMN IF NOT EXISTS post_attempt INT UNSIGNED NOT NULL DEFAULT 0;
