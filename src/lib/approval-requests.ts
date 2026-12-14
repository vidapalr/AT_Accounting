import "server-only";
import { loadWorkScope } from "@/lib/auth";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import { isMissingTable } from "@/lib/db-errors";

import { APPROVAL_KINDS, limitKey, parseLimit, type ApprovalKind } from "@/lib/approval-rules";
import { createExpenseCore, ExpenseOutcome } from "@/lib/expense-create";
import { QuickExpenseError } from "@/lib/expense-quick";
import { saveShopSpending } from "@/lib/shop-spending-core";
import { paySupplierCore, SupplierPayOutcome } from "@/lib/supplier-pay-create";
import { approvalKey } from "@/lib/operation-keys";

type Row = RowDataPacket & Record<string, unknown>;

/** The limit for each kind in paise, or null when none is set. */
export async function loadLimits(db: Pool, businessId: number): Promise<Record<ApprovalKind, bigint | null>> {
  const [rows] = await db.execute<Row[]>(
    `SELECT setting_key, setting_value FROM acct_business_settings
      WHERE legal_business_id = ? AND setting_key LIKE 'approval\\_limit\\_%'`, [businessId]);
  const byKey = new Map(rows.map((r) => [String(r.setting_key), String(r.setting_value)]));
  const out = {} as Record<ApprovalKind, bigint | null>;
  for (const k of APPROVAL_KINDS) out[k] = parseLimit(byKey.get(limitKey(k)));
  return out;
}

export type ReplayResult = { ok: boolean; id: number | null; note: string };

const EXPENSE_PROBLEMS: Record<string, string> = {
  invalid: "Some details are not valid.",
  "invalid-payment": "The payment details are not valid.",
  "payment-exceeds-expense": "The payment is more than the expense.",
  "invalid-division": "The division is not available.",
  "invalid-branch": "The branch is not available.",
  "choose-branch": "No branch was chosen.",
  failed: "The entry could not be saved.",
};
const SUPPLIER_PROBLEMS: Record<string, string> = {
  invalid: "Some details are not valid.",
  "source-invalid": "That account, investor or agreement can no longer be used.",
  "more-than-owed": "That is more than is owed to this supplier now.",
  "parts-differ": "The amounts against the bills do not add up.",
  "part-too-big": "One bill has more against it than is still due.",
  "duplicate-reference": "A payment with this reference was already saved.",
  failed: "The payment could not be saved.",
};

/**
 * Posts an approved request by running the normal save code as the person who asked.
 *
 * Author: Ravi Shanker Vidapalapati
 * Change (14 Dec 2026, tracker 1.54, review 04 and 08): takes the request id and saves with the request's fixed
 * reference (approval-<id>), and shop spending keeps the cash notes counted.
 * Before: no reference, so posting a request again after an interruption made a second entry; the notes were lost.
 * Now: a second post of the same request finds the first entry and answers with it. Why: safe "Post it now".
 */
export async function replayRequest(
  db: Pool,
  kind: string,
  payload: Record<string, string>,
  requesterId: number,
  approverName: string,
  requestId: number,
  ctx: { businessId: number; attempt?: number | null; guarded?: boolean }
): Promise<ReplayResult> {
  const opKey = approvalKey(requestId);
  if (kind !== "EXPENSE" && kind !== "SUPPLIER_PAYMENT" && kind !== "SHOP_SPENDING") {
    return { ok: false, id: null, note: "This kind cannot be posted by approval yet." };
  }
  // Tracker 1.59 part 5 (review 3.2): the save checks, in its own transaction, that this attempt still owns the request.
  const guard = ctx.guarded === false ? undefined : postingGuard(ctx.businessId, requestId, ctx.attempt ?? null);

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.59 part 5, review 3.3 / D2-04): the asker's access is read in THE REQUEST'S company.
   * Before: any one of the person's company memberships (the first by role), so a person in Textiles and Farms could
   * have a Textiles request posted with their Farms role, place and limits, or refused wrongly. Now: only their
   * membership in the company that owns the request; none there means "no longer has access".
   */
  const [users] = await db.execute<Row[]>(
    `SELECT u.id, a.legal_business_id, a.scope_division_id, a.role
       FROM acct_app_users u JOIN acct_user_access a ON a.user_id = u.id
      WHERE u.id = ? AND u.status = 'ACTIVE' AND a.division_id IS NULL AND a.legal_business_id = ?
      ORDER BY FIELD(a.role, 'GROUP_OWNER', 'ACCOUNTANT', 'DIVISION_MANAGER', 'CASHIER') LIMIT 1`, [requesterId, ctx.businessId]);
  if (!users[0]) return { ok: false, id: null, note: "The person who asked no longer has access." };
  const user = {
    id: Number(users[0].id),
    legal_business_id: Number(users[0].legal_business_id),
    scope_division_id: users[0].scope_division_id === null ? null : Number(users[0].scope_division_id),
    role: String(users[0].role),
    // The asker's branches still apply when their request is approved.
    scope: await loadWorkScope(Number(users[0].legal_business_id), Number(users[0].id)),
  };

  if (kind === "SHOP_SPENDING") {
    const tag = ` · Approved by ${approverName}`;
    try {
      const saved = await saveShopSpending(
        user,
        {
          kind: String(payload.kind ?? ""), note: String(payload.note ?? "").slice(0, 200 - tag.length) + tag, payee: String(payload.payee ?? ""),
          amount: String(payload.amount ?? ""), drawerId: Number(payload.drawer), cashNotes: String(payload.cash_notes ?? ""),
        },
        { skipDuplicateCheck: true, opKey, guard }
      );
      return { ok: true, id: saved.id, note: saved.duplicate ? `Already posted${saved.expenseNo ? ` as ${saved.expenseNo}` : ""}; nothing was added twice.` : `Posted as ${saved.expenseNo}.` };
    } catch (e) {
      if (e instanceof QuickExpenseError) return { ok: false, id: null, note: e.message };
      console.error("Approved shop spending failed:", e);
      return { ok: false, id: null, note: "The entry could not be saved." };
    }
  }

  const form = new FormData();
  for (const [k, v] of Object.entries(payload)) if (!k.startsWith("__")) form.set(k, v);
  const tag = `Approved by ${approverName}`;
  const base = String(payload.remarks ?? "").trim().slice(0, 500 - tag.length - 3);
  form.set("remarks", base ? `${base} · ${tag}` : tag);
  form.set("op_key", opKey);
  const activeDivisionId = Number(payload.__activeDivision) || undefined;

  const problems = kind === "EXPENSE" ? EXPENSE_PROBLEMS : SUPPLIER_PROBLEMS;
  try {
    if (kind === "EXPENSE") await createExpenseCore(user, form, { activeDivisionId, guard });
    else await paySupplierCore(user, form, { activeDivisionId, guard });
    return { ok: false, id: null, note: "Nothing was saved." };
  } catch (e) {
    const url = e instanceof ExpenseOutcome || e instanceof SupplierPayOutcome ? e.url : null;
    if (url === null) {
      console.error("Approved entry failed:", e);
      return { ok: false, id: null, note: problems.failed };
    }
    const parsed = new URL(url, "http://x");
    const result = parsed.searchParams.get("result") ?? "failed";
    if (result === "created") {
      const idNum = Number(parsed.searchParams.get("id")) || null;
      const batch = parsed.pathname.split("/").pop() ?? "";
      return { ok: true, id: idNum, note: kind === "SUPPLIER_PAYMENT" ? `Posted as ${batch}. It still needs the owner to verify it, as usual.` : "Posted." };
    }
    return { ok: false, id: null, note: problems[result] ?? problems.failed };
  }
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.59 part 4, review 4.3 / D2-05): posting an approved request and writing its result,
 * owned by one attempt. Moved here from approval-request-actions.ts so it can be tested on a real database.
 * Before: after posting, the result ("Approved and posted" / "Could not post") was written to any request still in
 * POSTING, and its history line separately (an audit failure was ignored). A slow first posting finishing after
 * "Post it now" had started could write over the newer attempt. Now: the result and its history line are written in
 * one transaction, only by the attempt that still owns the request (post_attempt, migration 136). A replaced attempt
 * writes nothing and answers "superseded" with the request's latest status. Before 136 (attempt null): as before,
 * but result and history still saved together.
 */
export type PostingActor = { id: number; legal_business_id: number; full_name: string };

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.59 part 5, review 3.2 / D2-05): run inside the SAME transaction as the money.
 * Holds the request (FOR UPDATE) and refuses unless it is still POSTING and, with 136, still owned by this attempt.
 * Before: the money was saved first and ownership checked only afterwards, so a delayed first attempt could create
 * an expense after a newer attempt had already marked the request FAILED. Now: such a late save is refused and
 * rolled back; nothing is booked that the request does not show.
 */
export class PostingRefused extends Error {}
export function postingGuard(businessId: number, requestId: number, attempt: number | null) {
  return async (conn: PoolConnection): Promise<void> => {
    const [rows] = await conn.execute<Row[]>(
      `SELECT status${attempt === null ? "" : ", post_attempt"} FROM acct_approval_requests WHERE id = ? AND legal_business_id = ? FOR UPDATE`,
      [requestId, businessId]);
    const r = rows[0];
    if (!r || r.status !== "POSTING") throw new PostingRefused("The request is no longer being posted.");
    if (attempt !== null && Number(r.post_attempt) !== attempt) throw new PostingRefused("A later attempt owns this request.");
  };
}
export type PostingResult = { outcome: "posted" | "failed" | "superseded"; status: string; note: string; resultId: number | null };

/** The entry saved under a request's reference, read with a shared lock (sees anything committed before). */
async function savedUnderReference(conn: PoolConnection, businessId: number, requestId: number): Promise<{ recordId: number | null; recordNo: string | null } | null> {
  try {
    const [rows] = await conn.execute<Row[]>(
      `SELECT record_type, record_id, record_no FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ? LOCK IN SHARE MODE`,
      [businessId, approvalKey(requestId)]);
    const r = rows[0];
    if (!r || r.record_type === null) return null;
    return { recordId: r.record_id === null ? null : Number(r.record_id), recordNo: r.record_no === null ? null : String(r.record_no) };
  } catch (e) {
    if (isMissingTable(e)) return null; // 135 not run
    throw e;
  }
}

export async function postApprovedRequest(db: Pool, id: number, row: RowDataPacket, actor: PostingActor, attempt: number | null): Promise<PostingResult> {
  let payload: Record<string, string> = {};
  try { payload = JSON.parse(String(row.payload_json)); } catch { /* the replay reports it */ }
  const replayed = await replayRequest(db, String(row.kind), payload, Number(row.requested_by), actor.full_name, id, { businessId: actor.legal_business_id, attempt });
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const owner = attempt === null ? "" : " AND post_attempt = ?";
    const ownerArgs = attempt === null ? [] : [attempt];
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (14 Dec 2026, tracker 1.59 part 5, review 3.2): before "could not post" is written, the request's own
     * reference is looked up (with the request held). Before: a failed attempt wrote FAILED even if an earlier attempt
     * had saved the entry meanwhile. Now: an entry saved under this request's reference makes it "Approved and posted"
     * with that entry, whichever attempt saved it.
     */
    await conn.execute(`SELECT id FROM acct_approval_requests WHERE id = ? AND legal_business_id = ? FOR UPDATE`, [id, actor.legal_business_id]);
    let posted = replayed;
    if (!replayed.ok) {
      const saved = await savedUnderReference(conn, actor.legal_business_id, id);
      if (saved) posted = { ok: true, id: saved.recordId, note: `Already posted${saved.recordNo ? ` as ${saved.recordNo}` : ""} (found under this request); nothing was added twice.` };
    }
    const [upd] = posted.ok
      ? await conn.execute(`UPDATE acct_approval_requests SET status = 'APPROVED', result_id = ?, result_note = ? WHERE id = ? AND legal_business_id = ? AND status = 'POSTING'${owner}`,
          [posted.id, posted.note.slice(0, 300), id, actor.legal_business_id, ...ownerArgs])
      : await conn.execute(`UPDATE acct_approval_requests SET status = 'FAILED', result_note = ? WHERE id = ? AND legal_business_id = ? AND status = 'POSTING'${owner}`,
          [posted.note.slice(0, 300), id, actor.legal_business_id, ...ownerArgs]);
    if ((upd as { affectedRows?: number }).affectedRows !== 1) {
      await conn.rollback();
      const [latest] = await db.execute<RowDataPacket[]>(`SELECT status, result_id, result_note FROM acct_approval_requests WHERE id = ? AND legal_business_id = ?`, [id, actor.legal_business_id]);
      const l = latest[0];
      return { outcome: "superseded", status: String(l?.status ?? ""), note: String(l?.result_note ?? ""), resultId: l?.result_id == null ? null : Number(l.result_id) };
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
       VALUES (?, ?, ?, 'APPROVAL_REQUEST', ?, ?)`,
      [actor.legal_business_id, actor.id, posted.ok ? "APPROVAL_POSTED" : "APPROVAL_POST_FAILED", id,
        JSON.stringify(posted.ok ? { kind: row.kind, resultId: posted.id, note: posted.note, attempt } : { note: posted.note, attempt })]
    );
    await conn.commit();
    return { outcome: posted.ok ? "posted" : "failed", status: posted.ok ? "APPROVED" : "FAILED", note: posted.note, resultId: posted.id };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}
