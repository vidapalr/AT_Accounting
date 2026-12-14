/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.59 part 3, review 3.4 / D2-05): each approval of an assistant draft is its own
 * attempt, and only the attempt that is still current may write the draft's result.
 * Before: the result was written by draft id alone. A slow first attempt (put back after 5 minutes as "stopped while
 * saving") could finish later and overwrite the result of a newer attempt, so the draft showed the wrong outcome.
 * Now: claiming a draft gives an attempt number (the draft's own `attempts` counter, read back atomically with
 * LAST_INSERT_ID, so no new column is needed); finishing needs status PROCESSING AND that attempt number. A late,
 * older attempt changes nothing (its money is still protected by the draft's reference, ai-draft-<id>).
 */
import type { PoolConnection, ResultSetHeader } from "mysql2/promise";

type Q = Pick<PoolConnection, "execute">;

/** WAITING or FAILED -> PROCESSING for this person. Returns the attempt number, or null if someone else has it. */
export async function claimDraftAttempt(q: Q, businessId: number, draftId: number, userId: number): Promise<number | null> {
  const [r] = await q.execute<ResultSetHeader>(
    `UPDATE acct_ai_drafts SET status = 'PROCESSING', decided_by = ?, decided_at = UTC_TIMESTAMP(),
            attempts = LAST_INSERT_ID(attempts + 1), result_note = 'Being saved'
      WHERE id = ? AND legal_business_id = ? AND status IN ('WAITING', 'FAILED')`,
    [userId, draftId, businessId]
  );
  return r.affectedRows === 1 ? Number(r.insertId) : null;
}

/** Writes the result only if this attempt is still the current one. Returns false when a newer attempt (or a put-back) came first. */
export async function finishDraftAttempt(q: Q, businessId: number, draftId: number, attempt: number, ok: boolean, note: string, link: string | null): Promise<boolean> {
  const [r] = await q.execute<ResultSetHeader>(
    `UPDATE acct_ai_drafts SET status = ?, result_note = ?, result_link = ?, decided_at = UTC_TIMESTAMP()
      WHERE id = ? AND legal_business_id = ? AND status = 'PROCESSING' AND attempts = ?`,
    [ok ? "DONE" : "FAILED", note.slice(0, 300), link, draftId, businessId, attempt]
  );
  return r.affectedRows === 1;
}
