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
  values: Array<string | number | null>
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
    await conn.commit();
    return { ok: true, row: r, changed: (upd as { affectedRows?: number }).affectedRows === 1, attempt };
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
    }, []);
  if (!res.ok || !res.row || !res.changed) return "not-allowed";
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, 'APPROVAL_POST_AGAIN', 'APPROVAL_REQUEST', ?, ?)`,
    [actor.legal_business_id, actor.id, id, JSON.stringify({ kind: res.row.kind, attempt: res.attempt })]);
  const posted = await postApprovedRequest(db, id, res.row, actor, res.attempt ?? null);
  return resultWord(posted);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review 09 D9-01): the owner closes a request held as NEEDS_CHECK after checking
 * the books, with a note of what was found. Nothing is posted; the request becomes CHECKED and the note is kept in its
 * history. Returns the page result word.
 */
export async function closeCheckedCore(actor: Who, id: number, note: string): Promise<string> {
  const text = note.trim().slice(0, 300);
  if (!text) return "note-needed";
  const res = await move(id, actor.legal_business_id, actor, (r) => canCloseChecked(actor.role, r),
    `UPDATE acct_approval_requests SET status = 'CHECKED', result_note = ? WHERE id = ? AND status = 'NEEDS_CHECK'`, [`Checked: ${text}`.slice(0, 300)]);
  if (!res.ok || !res.changed) return "not-allowed";
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, 'APPROVAL_CHECKED_CLOSED', 'APPROVAL_REQUEST', ?, ?)`,
    [actor.legal_business_id, actor.id, id, JSON.stringify({ note: text, before: res.row?.result_note ?? null })]);
  return "closed-checked";
}
