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
import { currentAuthority, designRevision, type Actor } from "@/lib/approval-authority";
import { isMissingColumn } from "@/lib/db-errors";
import { postApprovedRequest, type PostingResult } from "@/lib/approval-requests";
import { canCancel, canCheck, canFinalApprove, canReject, DEFAULT_DESIGN, type ApprovalDesign } from "@/lib/approval-rules";

type Row = RowDataPacket & Record<string, unknown>;
type Who = Parameters<typeof requesterScopeSql>[0] & { role: string; legal_business_id: number; full_name: string };

/**
 * Moves one waiting request. The rules are checked again on the locked row, so two people cannot both act.
 *
 * Author: Ravi Shanker Vidapalapati
 * Change (25 Dec 2026, review D35-03 / D38 "approval rule race"): the rule and the person's authority are read
 * inside this step's own transaction, in a fixed lock order: company, then the person's access, then the design,
 * then the request.
 * Before: approve and reject read the owner's design BEFORE this transaction (and without the company lock that
 * saving the design takes), so a manager who pressed Approve at the moment the owner switched a kind to "owner only"
 * could still approve under the old rule; the person's role was the one read when the page was opened.
 * Now: (1) the company row is locked (FOR UPDATE), the same lock saveApprovalDesign holds, so a design change and an
 * approval step are one after the other, never in between; (2) the person's role and change access are read again,
 * with a shared lock (a role changed, access taken away or a person switched off after the screen was opened is
 * refused: "access-changed"; a change being saved at that moment is waited for); (3) the design and its revision are
 * read, as last saved (the company lock is held); (4) the request is locked and
 * decided with that design and that role. Any failure of these reads stops the step with nothing changed
 * ("design-unread"). The history line of the step records the rule (kind, steps, final approver, revision) and the
 * authority (person and role) that were applied.
 */
export type StepRule = { role: string; design: ApprovalDesign; revision: number | null };
export type StepWhy = "not-allowed" | "access-changed" | "design-unread" | "failed";
export async function move(
  id: number,
  businessId: number,
  who: Actor & Parameters<typeof requesterScopeSql>[0],
  decide: (r: { status: RequestStatus; requestedBy: number; kind: RequestKind }, rule: StepRule) => boolean,
  apply: string | { withAttempt: string; without: string },
  values: Array<string | number | null>,
  history?: { userId: number; action: string; details: (r: Row, attempt: number | null) => object }
): Promise<{ ok: boolean; row?: Row; changed?: boolean; attempt?: number | null; why?: StepWhy; rule?: StepRule }> {
  const conn = await db.getConnection();
  let phase: "rules" | "step" = "rules";
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const role = await currentAuthority(conn, { ...who, legal_business_id: businessId });
    if (role === null) {
      await conn.rollback();
      return { ok: false, why: "access-changed" };
    }
    // The first plain reads of this transaction, made while the company lock is held: they see the design as last
    // saved (every design save holds this same lock until it commits). Not locking reads: those would also wait on
    // other companies' new settings and history lines next to this company's.
    const designs = await loadApprovalDesign(conn, businessId);
    const revision = await designRevision(conn, businessId);
    phase = "step";
    const [rows] = await conn.execute<Row[]>(
      `SELECT * FROM acct_approval_requests r WHERE r.id = ? AND r.legal_business_id = ?${requesterScopeSql(who, "r.requested_by").sql} FOR UPDATE`,
      [id, businessId, ...requesterScopeSql(who, "r.requested_by").params]);
    const r = rows[0];
    const kind = r ? (String(r.kind) as RequestKind) : null;
    const rule: StepRule | undefined = kind ? { role, design: designs[kind] ?? DEFAULT_DESIGN, revision } : undefined;
    // 4.1 (23 Dec 2026): the request's kind is passed too, so who may approve can follow that kind's design.
    if (!r || !rule || !decide({ status: String(r.status) as RequestStatus, requestedBy: Number(r.requested_by), kind: kind as RequestKind }, rule)) {
      await conn.rollback();
      return { ok: false, why: "not-allowed", row: r, rule };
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
     * 25 Dec 2026 (review D35-03): the line also carries the rule and the authority applied.
     */
    const changed = (upd as { affectedRows?: number }).affectedRows === 1;
    if (changed && history) {
      const details = {
        ...history.details(r, attempt),
        rule: { kind, steps: rule.design.steps, finalBy: rule.design.finalBy, revision },
        authority: { userId: who.id, role },
      };
      await conn.execute(
        `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
         VALUES (?, ?, ?, 'APPROVAL_REQUEST', ?, ?)`,
        [businessId, history.userId, history.action, id, JSON.stringify(details)]);
    }
    await conn.commit();
    return { ok: true, row: r, changed, attempt, rule };
  } catch (e) {
    await conn.rollback().catch(() => {});
    console.error(phase === "rules" ? "Approval rules could not be read; nothing was changed:" : "Approval step failed:", e);
    return { ok: false, why: phase === "rules" ? "design-unread" : "failed" };
  } finally {
    conn.release();
  }
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (25 Dec 2026, review D35-03): the page word for a step that did not happen. A division manager refused
 * because the kind is now "owner only" is told so (the rule may have changed after their screen was opened).
 */
export function refusedWord(res: { why?: StepWhy; row?: Row; rule?: StepRule }): string {
  if (res.why === "access-changed" || res.why === "design-unread") return res.why;
  if (res.why === "failed") return "step-failed";
  if (res.rule?.role === "DIVISION_MANAGER" && res.rule.design.finalBy === "OWNER_ONLY" && String(res.row?.status) === "WAITING_FINAL") return "owner-only";
  return "not-allowed";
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
    (r, rule) => canPostAgain(rule.role, actor.id, { ...r, minutesSinceApproval: STUCK_AFTER_MINUTES }),
    {
      withAttempt: `UPDATE acct_approval_requests SET final_at = UTC_TIMESTAMP(), result_note = 'Being posted again', post_attempt = LAST_INSERT_ID(post_attempt + 1)
        WHERE id = ? AND status = 'POSTING' AND final_at < UTC_TIMESTAMP() - INTERVAL ${STUCK_AFTER_MINUTES} MINUTE`,
      without: `UPDATE acct_approval_requests SET final_at = UTC_TIMESTAMP(), result_note = 'Being posted again'
        WHERE id = ? AND status = 'POSTING' AND final_at < UTC_TIMESTAMP() - INTERVAL ${STUCK_AFTER_MINUTES} MINUTE`,
    }, [], { userId: actor.id, action: "APPROVAL_POST_AGAIN", details: (r, attempt) => ({ kind: r.kind, attempt, approvedBy: r.final_by ?? null }) });
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (25 Dec 2026, review D35-03): what "Post it now" may do, written down. It only finishes an approval that was
   * already given (the request is POSTING: approved, being posted). It does not decide again by today's rule, because
   * the approval was valid under the rule in force when it was given (recorded in that step's history); a rule
   * tightened later applies to requests still waiting. It can never be used on a waiting request (POSTING is checked
   * on the locked row and again in the UPDATE), so it is no way around the approval. Its history line names the
   * original approver, and posting uses the request's fixed reference, so nothing is booked twice.
   */
  if (!res.ok || !res.row || !res.changed) return res.why === "access-changed" || res.why === "design-unread" || res.why === "failed" ? refusedWord(res) : "not-allowed";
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
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (25 Dec 2026, review D35-03): the design is read by move(), inside the locked step, not here.
   * Before (4.1, 23 Dec 2026): read here, before the step's transaction, so a change saved in between was missed.
   * Now: the kind's design in force when the request is locked decides (a tightened rule applies to requests already
   * waiting, also one being approved at that very moment).
   */
  const res = await move(id, actor.legal_business_id, actor, (r, rule) => canFinalApprove(rule.role, actor.id, r, rule.design), {
    withAttempt: `UPDATE acct_approval_requests SET status = 'POSTING', final_by = ?, final_at = UTC_TIMESTAMP(), result_note = 'Being posted', post_attempt = LAST_INSERT_ID(post_attempt + 1) WHERE id = ?`,
    without: `UPDATE acct_approval_requests SET status = 'POSTING', final_by = ?, final_at = UTC_TIMESTAMP(), result_note = 'Being posted' WHERE id = ?`,
  }, [actor.id], { userId: actor.id, action: "APPROVAL_APPROVED", details: (r, attempt) => ({ kind: r.kind, attempt }) });
  if (!res.ok || !res.row || !res.changed) return refusedWord(res);
  return postSafely(conn, id, res.row, actor, res.attempt ?? null);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (25 Dec 2026, review D35-03): rejecting, moved out of the button's action so it is tested on a real
 * database. Before: the action read the design before the step's transaction (the same race as approving). Now:
 * move() reads the rule and the person's authority in the locked step; an owner-only kind is rejected by the owner.
 */
export const REJECT_REASON_MAX = 300;
export async function rejectCore(actor: Who, id: number, reasonText: string): Promise<string> {
  const reason = reasonText.trim().slice(0, REJECT_REASON_MAX);
  if (!reason) return "reason-needed";
  const res = await move(id, actor.legal_business_id, actor, (r, rule) => canReject(rule.role, actor.id, r, rule.design),
    `UPDATE acct_approval_requests SET status = 'REJECTED', final_by = ?, final_at = UTC_TIMESTAMP(), reject_reason = ? WHERE id = ?`, [actor.id, reason],
    { userId: actor.id, action: "APPROVAL_REJECTED", details: () => ({ reason }) });
  return res.ok && res.changed ? "rejected" : refusedWord(res);
}

/** The accountant checks and passes the request on (25 Dec 2026, review D35-03: through move()'s locked rule read). */
export async function checkCore(actor: Who, id: number): Promise<string> {
  const res = await move(id, actor.legal_business_id, actor, (r, rule) => canCheck(rule.role, actor.id, r),
    `UPDATE acct_approval_requests SET status = 'WAITING_FINAL', checked_by = ?, checked_at = UTC_TIMESTAMP() WHERE id = ?`, [actor.id],
    { userId: actor.id, action: "APPROVAL_CHECKED", details: () => ({}) });
  return res.ok && res.changed ? "checked" : refusedWord(res);
}

/** The person who asked withdraws it while it waits (25 Dec 2026, review D35-03: through move()). */
export async function cancelCore(actor: Who, id: number): Promise<string> {
  const res = await move(id, actor.legal_business_id, actor, (r) => canCancel(actor.id, r),
    `UPDATE acct_approval_requests SET status = 'CANCELLED', final_at = UTC_TIMESTAMP() WHERE id = ?`, [],
    { userId: actor.id, action: "APPROVAL_CANCELLED", details: () => ({}) });
  return res.ok && res.changed ? "cancelled" : refusedWord(res);
}
