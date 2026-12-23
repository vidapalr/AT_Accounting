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
import { canCloseChecked, canPostAgain, STUCK_AFTER_MINUTES, type RequestKind, type RequestStatus } from "@/lib/approval-rules";
import { loadApprovalDesign } from "@/lib/approval-design";
import { isMissingColumn } from "@/lib/db-errors";
import { postApprovedRequest, type PostingResult } from "@/lib/approval-requests";
import { canFinalApprove } from "@/lib/approval-rules";

type Row = RowDataPacket & Record<string, unknown>;
type Who = Parameters<typeof requesterScopeSql>[0] & { role: string; legal_business_id: number; full_name: string };

/** Moves one waiting request. The rules are checked again on the locked row, so two people cannot both act. */
export async function move(
  id: number,
  businessId: number,
  who: Parameters<typeof requesterScopeSql>[0],
  decide: (r: { status: RequestStatus; requestedBy: number; kind: RequestKind }) => boolean,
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
    // 4.1 (23 Dec 2026): the request's kind is passed too, so who may approve can follow that kind's design.
    if (!r || !decide({ status: String(r.status) as RequestStatus, requestedBy: Number(r.requested_by), kind: String(r.kind) as RequestKind })) {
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
  return postSafely(db, id, res.row, actor, res.attempt ?? null);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review D11-01, earlier observations on lost connections): posts an approved
 * request and ALWAYS answers with a result word, never an error page. Before: if the database could not be reached,
 * or the connection was lost while the save was being confirmed, the error went to the screen and the person could
 * not tell whether the money was booked. Now: on any error the request's status is read again: APPROVED → "approved"
 * (the save went through; only its confirmation was lost), NEEDS_CHECK → "held", anything else →
 * "posting-interrupted" (it stays "being posted"; "Post it now" after five minutes finishes it with the same
 * reference, so nothing is booked twice). If even that read fails: "posting-interrupted".
 */
type DbLike = Parameters<typeof postApprovedRequest>[0];
export async function postSafely(conn: DbLike, id: number, row: Row, actor: Who, attempt: number | null): Promise<string> {
  try {
    return resultWord(await postApprovedRequest(conn, id, row, actor, attempt));
  } catch (e) {
    console.error("Posting an approved request was interrupted:", e);
    try {
      const [rows] = await db.execute<Row[]>(`SELECT status FROM acct_approval_requests WHERE id = ? AND legal_business_id = ?`, [id, actor.legal_business_id]);
      const st = String(rows[0]?.status ?? "");
      return st === "APPROVED" ? "approved" : st === "NEEDS_CHECK" ? "held" : "posting-interrupted";
    } catch {
      return "posting-interrupted";
    }
  }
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

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review D11-01): the final approval, moved out of the button's action so it can
 * be tested on a real database. Marks the request POSTING (with its history line, in one save), then posts it through
 * postSafely. Returns the page result word; the action only refreshes quietly and shows it.
 */
export async function approveCore(actor: Who, id: number, conn: DbLike = db): Promise<string> {
  // 4.1 (23 Dec 2026, Ravi Shanker Vidapalapati): who may give the final approval follows the kind's design, read
  // now (a tightened rule applies to requests already waiting). Before: the manager or the owner for every kind.
  let designs: Awaited<ReturnType<typeof loadApprovalDesign>>;
  try {
    designs = await loadApprovalDesign(db, actor.legal_business_id);
  } catch (e) {
    console.error("Approval design could not be read; nothing was approved:", e);
    return "design-unread";
  }
  const res = await move(id, actor.legal_business_id, actor, (r) => canFinalApprove(actor.role, actor.id, r, designs[r.kind]), {
    withAttempt: `UPDATE acct_approval_requests SET status = 'POSTING', final_by = ?, final_at = UTC_TIMESTAMP(), result_note = 'Being posted', post_attempt = LAST_INSERT_ID(post_attempt + 1) WHERE id = ?`,
    without: `UPDATE acct_approval_requests SET status = 'POSTING', final_by = ?, final_at = UTC_TIMESTAMP(), result_note = 'Being posted' WHERE id = ?`,
  }, [actor.id], { userId: actor.id, action: "APPROVAL_APPROVED", details: (r, attempt) => ({ kind: r.kind, attempt }) });
  if (!res.ok || !res.row || !res.changed) return "not-allowed";
  return postSafely(conn, id, res.row, actor, res.attempt ?? null);
}
