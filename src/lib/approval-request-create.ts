/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.55, review D2-02): the one way a screen sends an entry for approval.
 * Before: Shop spending, Expenses and Pay supplier each inserted the request themselves, and a double tap (or a
 * repeated submit) on a form above the limit made two approval requests. Now: the form's one-time token
 * (submit_token, reference form-<uuid>) is claimed in the same transaction as the request; a repeat of the same
 * form finds it and makes nothing new. Before migration 135 there is no table for the token and it works as before.
 */
import "server-only";
import type { ResultSetHeader } from "mysql2";

import { db } from "@/lib/db";
import { firstStatus, type RequestKind } from "@/lib/approval-rules";
import { isMissingTable } from "@/lib/db-errors";
import { claimOperation, formKey, opKeyOf, recordOperation } from "@/lib/operation-keys";

/**
 * `formToken`: the screen form's one-time submit_token. `opKey`: a reference the app made itself (an assistant
 * draft's `ai-draft-<id>-request`); it wins over the token.
 * The protection needs migration 135 (acct_operation_keys) and a valid token or reference. Without the table, or
 * with no or a broken token (a form opened before this change), a request is made every time, as before.
 */
export type NewRequest = { kind: RequestKind; amountPaise: bigint; summary: string; payload: Record<string, string>; formToken?: unknown; opKey?: string | null };

/** "sent" (a new request), "already" (this same form was sent before) or "not-set-up" (approvals table missing, 081). */
export async function sendForApproval(user: { id: number; legal_business_id: number; role: string }, r: NewRequest): Promise<"sent" | "already" | "not-set-up"> {
  const businessId = user.legal_business_id;
  const key = opKeyOf(r.opKey) ?? formKey(r.formToken);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const used = await claimOperation(conn, businessId, key, user.id);
    if (used) {
      await conn.rollback();
      return "already";
    }
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_approval_requests
         (legal_business_id, kind, amount, summary, payload_json, requested_by, requested_role, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, r.kind, r.amountPaise.toString(), r.summary.slice(0, 300), JSON.stringify(r.payload), user.id, user.role, firstStatus(user.role)]
    );
    await recordOperation(conn, businessId, key, { type: "APPROVAL_REQUEST", id: ins.insertId, link: "/accounting/approvals" });
    await conn.commit();
    return "sent";
  } catch (e) {
    await conn.rollback().catch(() => {});
    if (isMissingTable(e)) return "not-set-up";
    throw e;
  } finally {
    conn.release();
  }
}
