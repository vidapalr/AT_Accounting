/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.59 part 5, review "complete approval workflow testing"): the approval steps that
 * hold the rules, moved out of approval-request-actions.ts (which only reads the signed-in person and the form) so
 * the real "Post it now" step, with its permission and five-minute rules, can be run in a database test.
 * Before: the test incremented the attempt with its own SQL and called the posting directly, skipping the rules.
 */
import "server-only";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requesterScopeSql } from "@/lib/scope";
import { canCloseChecked, canPostAgain, STUCK_AFTER_MINUTES, type RequestStatus } from "@/lib/approval-rules";
import { isMissingColumn } from "@/lib/db-errors";
import { postApprovedRequest, type PostingResult } from "@/lib/approval-requests";

type Row = RowDataPacket & Record<string, unknown>;
type Who = Parameters<typeof requesterScopeSql>[0] & { role: string; legal_business_id: number; full_name: string };

/** Moves one waiting request. The rules are checked again on the locked row, so two people cannot both act. */
export async function move(
  id: number,
  businessId: number,
  who: Parameters<typeof requesterScopeSql>[0],
  decide: (r: { status: RequestStatus; requestedBy: number }) => boolean,
  apply: string | { withAttempt: string; without: string },
  values: Array<string | number | null>,
  history?: { userId: number; action: string; details: (r: Row, attempt: number | null) => object }
): Promise<{ ok: boolean; row?: Row; changed?: boolean; attempt?: number | null }> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute<Row[]>(
      `SELECT * FROM acct_approval_requests r WHERE r.id = ? AND r.legal_business_id = ?${requesterScopeSql(who, "r.requested_by").sql} FOR UPDATE`,
      [id, businessId, ...requesterScopeSql(who, "r.requested_by").params]);
    const r = rows[0];
    if (!r || !decide({ status: String(r.status) as RequestStatus, requestedBy: Number(r.requested_by) })) {
      await conn.rollback();
      return { ok: false };
    }
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (14 Dec 2026, tracker 1.59 part 4, review 4.3): a posting step may give the request a new attempt number
     * (post_attempt = LAST_INSERT_ID(post_attempt + 1), read back as insertId). Before 136 is run the column is
     * missing: the same step runs without it and the attempt is null (posting as before).
     */
    let attempt: number | null = null;
    let upd: unknown;
    if (typeof apply === "string") {
      [upd] = await conn.execute(apply, [...values, id]);
    } else {
      try {
        [upd] = await conn.execute(apply.withAttempt, [...values, id]);
        attempt = Number((upd as { insertId?: number }).insertId ?? 0) || null;
      } catch (e) {
        if (!isMissingColumn(e)) throw e;
        [upd] = await conn.execute(apply.without, [...values, id]);
      }
    }
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (15 Dec 2026, tracker 1.60, review D10 "transaction consistency"): the history line is written in the
     * same transaction as the step. Before: each action wrote it after the commit and ignored a failure (.catch), so a
     * step could happen with no history. Now: no history, no step (both roll back; the page says it was not possible).
     */
    const changed = (upd as { affectedRows?: number }).affectedRows === 1;
    if (changed && history) {
      await conn.execute(
        `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
         VALUES (?, ?, ?, 'APPROVAL_REQUEST', ?, ?)`,
        [businessId, history.userId, history.action, id, JSON.stringify(history.details(r, attempt))]);
    }
    await conn.commit();
    return { ok: true, row: r, changed, attempt };
  } catch (e) {
    await conn.rollback().catch(() => {});
    console.error("Approval step failed:", e);
    return { ok: false };
  } finally {
    conn.release();
  }
}


/** The page message for a posting: a replaced (late) attempt shows the request's latest status, not its own. */
// Tracker 1.60 (review 09 D9-01), Ravi Shanker Vidapalapati: "held" = posted record did not match, request needs checking.
export const resultWord = (p: PostingResult) => p.outcome === "posted" ? "approved" : p.outcome === "failed" ? "failed" : p.outcome === "held" ? "held" : p.status === "APPROVED" ? "already-posted" : "superseded";

/**
 * "Post it now" for a request left in POSTING. Allowed only to the owner or a manager who did not ask, and only when
 * the request has been posting for at least STUCK_AFTER_MINUTES (checked on the held row and again in the UPDATE).
 * The request gets a new attempt number, then is posted with its fixed reference: an entry the first attempt made is
 * found and linked, never made again. Returns the page result word ("not-allowed" when the rules say no).
 */
export async function postAgainCore(actor: Who, id: number): Promise<string> {
  const res = await move(id, actor.legal_business_id, actor,
    (r) => canPostAgain(actor.role, actor.id, { ...r, minutesSinceApproval: STUCK_AFTER_MINUTES }),
    {
      withAttempt: `UPDATE acct_approval_requests SET final_at = UTC_TIMESTAMP(), result_note = 'Being posted again', post_attempt = LAST_INSERT_ID(post_attempt + 1)
        WHERE id = ? AND status = 'POSTING' AND final_at < UTC_TIMESTAMP() - INTERVAL ${STUCK_AFTER_MINUTES} MINUTE`,
      without: `UPDATE acct_approval_requests SET final_at = UTC_TIMESTAMP(), result_note = 'Being posted again'
        WHERE id = ? AND status = 'POSTING' AND final_at < UTC_TIMESTAMP() - INTERVAL ${STUCK_AFTER_MINUTES} MINUTE`,
    }, [], { userId: actor.id, action: "APPROVAL_POST_AGAIN", details: (r, attempt) => ({ kind: r.kind, attempt }) });
  if (!res.ok || !res.row || !res.changed) return "not-allowed";
  const posted = await postApprovedRequest(db, id, res.row, actor, res.attempt ?? null);
  return resultWord(posted);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review 09 D9-01): the owner closes a request held as NEEDS_CHECK after checking
 * the books, with a note of what was found. Nothing is posted. Returns the page result word.
 *
 * Change (15 Dec 2026, tracker 1.60, review D10-01): one transaction. Before: the status was changed and committed
 * first, the history line written afterwards, and the request's reason was replaced by "Checked: <note>" cut to 300
 * letters; a failure in between left a closed request with no history, and a retry was refused. Now: the request is
 * held (FOR UPDATE), checked (owner, still NEEDS_CHECK), set to CHECKED and its history line written (owner, the
 * original reason, the whole note up to 300 letters) in the SAME transaction; any failure rolls all of it back, so
 * the request stays held and can be closed again. The original reason stays in result_note. Two owners at once: the
 * second waits for the lock, then sees CHECKED and is refused.
 */
export const CLOSE_NOTE_MAX = 300;
export async function closeCheckedCore(actor: Who, id: number, note: string): Promise<string> {
  const text = note.trim().slice(0, CLOSE_NOTE_MAX);
  if (!text) return "note-needed";
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const scope = requesterScopeSql(actor, "r.requested_by");
    const [rows] = await conn.execute<Row[]>(
      `SELECT r.id, r.status, r.kind, r.amount, r.result_id, r.result_note FROM acct_approval_requests r
        WHERE r.id = ? AND r.legal_business_id = ?${scope.sql} FOR UPDATE`, [id, actor.legal_business_id, ...scope.params]);
    const r = rows[0];
    if (!r || !canCloseChecked(actor.role, { status: String(r.status) as RequestStatus, requestedBy: 0 })) {
      await conn.rollback();
      return "not-allowed";
    }
    const [upd] = await conn.execute(
      `UPDATE acct_approval_requests SET status = 'CHECKED' WHERE id = ? AND legal_business_id = ? AND status = 'NEEDS_CHECK'`,
      [id, actor.legal_business_id]);
    if ((upd as { affectedRows?: number }).affectedRows !== 1) {
      await conn.rollback();
      return "not-allowed";
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
       VALUES (?, ?, 'APPROVAL_CHECKED_CLOSED', 'APPROVAL_REQUEST', ?, ?)`,
      [actor.legal_business_id, actor.id, id, JSON.stringify({
        note: text, reason: r.result_note ?? null, kind: r.kind, amountPaise: String(r.amount),
        resultId: r.result_id ?? null, ownerId: actor.id, ownerName: actor.full_name,
      })]);
    await conn.commit();
    return "closed-checked";
  } catch (e) {
    await conn.rollback().catch(() => {});
    console.error("Closing a held approval failed:", e);
    return "close-failed";
  } finally {
    conn.release();
  }
}
