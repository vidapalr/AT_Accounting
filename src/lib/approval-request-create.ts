/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.55, review D2-02): the one way a screen sends an entry for approval.
 * Before: Shop spending, Expenses and Pay supplier each inserted the request themselves, and a double tap (or a
 * repeated submit) on a form above the limit made two approval requests. Now: the form's one-time token
 * (submit_token, reference form-<uuid>) is claimed in the same transaction as the request; a repeat of the same
 * form finds it and makes nothing new. Before migration 135 there is no table for the token and it works as before.
 */
import "server-only";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";

import { db } from "@/lib/db";
import { firstStatus, type RequestKind } from "@/lib/approval-rules";
import { loadApprovalDesign } from "@/lib/approval-design";
import { isMissingTable } from "@/lib/db-errors";
import { findAfterError } from "@/lib/commit-recovery";
import { claimRequiredOperation, formKey, opKeyOf, recordOperation, ReferenceRequired } from "@/lib/operation-keys";

/**
 * `formToken`: the screen form's one-time submit_token. `opKey`: a reference the app made itself (an assistant
 * draft's `ai-draft-<id>-request`); it wins over the token.
 * The protection needs migration 135 (acct_operation_keys) and a valid token or reference; without either, nothing is
 * sent (16 Dec 2026, review D16c).
 */
export type NewRequest = { kind: RequestKind; amountPaise: bigint; summary: string; payload: Record<string, string>; formToken?: unknown; opKey?: string | null };

/**
 * "sent" (a new request), "already" (this same form was sent for approval before), "already-saved" (this same form was
 * saved directly before, when it was within the limit), "reload-form" (no valid reference), "no-protection" (the
 * reference table, 135, is missing) or "not-set-up" (approvals table missing, 081).
 * Change (16 Dec 2026, tracker 1.61 review D16c), Ravi Shanker Vidapalapati: the reference is REQUIRED here too.
 * Before: a request with no or a broken reference was made every time (two requests for one double tap), and a
 * reference already used by a direct save was answered "already sent". Now: no reference, nothing is sent; a
 * reference used by a direct save is answered "already saved"; one used by a request, "already sent".
 */
export type SendResult = "sent" | "already" | "already-saved" | "reload-form" | "no-protection" | "not-set-up" | "request-differs" | "not-saved" | "unknown";

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, tracker 1.70, review D18 "approval request commit loses its reply"): the saved request is
 * compared with what this form asks for: same company, same kind, same amount and the same details (payload). Pure
 * apart from the read; used for a repeat of the same form and after a lost reply.
 */
async function requestDiffers(conn: Pick<PoolConnection, "execute">, businessId: number, requestId: number | null, r: NewRequest): Promise<string | null> {
  if (!requestId) return "The request saved under this form could not be read.";
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT kind, amount, payload_json FROM acct_approval_requests WHERE id = ? AND legal_business_id = ?`, [requestId, businessId]);
  const q = rows[0];
  if (!q) return "The request saved under this form is not in this company's records.";
  if (String(q.kind) !== r.kind) return "The request saved under this form is for a different kind of entry.";
  if (String(q.amount) !== r.amountPaise.toString()) return "The request saved under this form is for a different amount.";
  let saved: Record<string, unknown> = {};
  try { saved = typeof q.payload_json === "string" ? JSON.parse(q.payload_json) : (q.payload_json ?? {}); } catch { return "The request saved under this form cannot be read."; }
  const keys = new Set([...Object.keys(saved), ...Object.keys(r.payload)]);
  for (const k of keys) if (String(saved[k] ?? "") !== String(r.payload[k] ?? "")) return "The request saved under this form has different details.";
  return null;
}

export async function sendForApproval(user: { id: number; legal_business_id: number; role: string }, r: NewRequest): Promise<SendResult> {
  const businessId = user.legal_business_id;
  const key = opKeyOf(r.opKey) ?? formKey(r.formToken);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const used = await claimRequiredOperation(conn, businessId, key, user.id);
    if (used) {
      // Review D18 (17 Dec 2026): a repeat is compared with the saved request, not only answered "already".
      const differs = used.recordType === "APPROVAL_REQUEST" ? await requestDiffers(conn, businessId, used.recordId, r) : null;
      await conn.rollback();
      if (used.recordType !== "APPROVAL_REQUEST") return "already-saved";
      return differs ? "request-differs" : "already";
    }
    // 4.1 (23 Dec 2026, Ravi Shanker Vidapalapati): the first step follows the owner's design for this kind.
    // Before: always "a cashier's request is checked by the accountant first".
    const design = (await loadApprovalDesign(conn, businessId))[r.kind];
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_approval_requests
         (legal_business_id, kind, amount, summary, payload_json, requested_by, requested_role, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, r.kind, r.amountPaise.toString(), r.summary.slice(0, 300), JSON.stringify(r.payload), user.id, user.role, firstStatus(user.role, design)]
    );
    await recordOperation(conn, businessId, key, { type: "APPROVAL_REQUEST", id: ins.insertId, link: "/accounting/approvals" });
    await conn.commit();
    return "sent";
  } catch (e) {
    await conn.rollback().catch(() => {});
    if (e instanceof ReferenceRequired) return e.why === "missing" ? "reload-form" : "no-protection";
    if (isMissingTable(e)) return "not-set-up";
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (17 Dec 2026, tracker 1.70, review D18): an error that does not say whether the request was saved (the
     * commit's reply lost, the connection dropped) is checked by the form's reference before anything is said.
     * Before: the error went to the screen, and the person sent it again on a new form (two requests). Now: found as
     * this request -> "sent"; found but different -> "request-differs"; saved directly -> "already-saved"; certainly
     * not saved -> "not-saved"; still unclear -> "unknown" (the reference is kept; nothing is sent again).
     */
    console.error("Send for approval: unclear error, checking the reference:", e);
    const f = await findAfterError(db, businessId, key);
    if (f.state !== "saved") return f.state;
    if (f.used.recordType !== "APPROVAL_REQUEST") return f.used.recordType === null ? "unknown" : "already-saved";
    const c = await db.getConnection().catch(() => null);
    if (!c) return "unknown";
    try {
      return (await requestDiffers(c, businessId, f.used.recordId, r)) ? "request-differs" : "sent";
    } catch {
      return "unknown";
    } finally {
      c.release();
    }
  } finally {
    conn.release();
  }
}
