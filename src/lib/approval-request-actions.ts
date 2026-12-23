"use server";

import { refreshScreens } from "@/lib/refresh";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireAccess, requireGroupOwner } from "@/lib/auth";
import { approveCore, closeCheckedCore, move, postAgainCore } from "@/lib/approval-request-core";
import { APPROVAL_KINDS, canCancel, canCheck, canReject, limitKey, rupeesToLimit } from "@/lib/approval-rules";
import { loadApprovalDesign, saveApprovalDesign } from "@/lib/approval-design";
import { DESIGN_KINDS } from "@/lib/approval-rules";

const PAGE = "/accounting/approvals";

function idOf(form: FormData): number {
  const id = Number(form.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) redirect(`${PAGE}?result=invalid`);
  return id;
}

// Tracker 1.60 (review D10), Ravi Shanker Vidapalapati: the history line of each step is written by move() inside the
// step's own transaction (before: here, after the commit, with failures ignored).

/** The accountant checks and passes the request on. */
export async function checkRequestAction(form: FormData): Promise<void> {
  const user = await requireAccess("approval_requests");
  const id = idOf(form);
  const res = await move(id, user.legal_business_id, user, (r) => canCheck(user.role, user.id, r),
    `UPDATE acct_approval_requests SET status = 'WAITING_FINAL', checked_by = ?, checked_at = UTC_TIMESTAMP() WHERE id = ?`, [user.id],
    { userId: user.id, action: "APPROVAL_CHECKED", details: () => ({}) });
  refreshScreens(PAGE);
  redirect(`${PAGE}?result=${res.ok ? "checked" : "not-allowed"}`);
}

/**
 * Final approval: the entry is posted straight away, as the person who asked.
 *
 * Author: Ravi Shanker Vidapalapati
 * Change (14 Dec 2026, tracker 1.54, review 04): approve -> POSTING -> APPROVED (or FAILED).
 * Before: the request was saved as APPROVED first and posted afterwards, so an interruption in between left it
 * "Approved and posted" with nothing in the books, and no way to tell. Now: it waits in POSTING ("Approved, being
 * posted") until the entry is made; one left there offers "Post it now", which is safe to press because the post
 * uses the request's fixed reference (a second try finds the first entry instead of making another).
 */
export async function approveRequestAction(form: FormData): Promise<void> {
  const user = await requireAccess("approval_requests");
  // Tracker 1.60 (review D11-01), Ravi Shanker Vidapalapati: the rules and the posting are in approveCore (tested on a
  // real database); a lost connection gives a clear result word, and the refresh can no longer hide the outcome.
  const done = await approveCore(user, idOf(form));
  refreshScreens(PAGE);
  redirect(`${PAGE}?result=${done}`);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.54, review 04): "Post it now" for a request left in POSTING (the app stopped
 * while posting). The row is claimed again (final_at moves on) so two presses cannot both run, then posted with
 * the same fixed reference: if the first try did make the entry, it is found and linked, not made again.
 */
export async function postAgainRequestAction(form: FormData): Promise<void> {
  const user = await requireAccess("approval_requests");
  const id = idOf(form);
  // Tracker 1.59 part 5: the rules and the posting live in approval-request-core.ts (tested on a real database).
  const done = await postAgainCore(user, id);
  refreshScreens(PAGE);
  redirect(`${PAGE}?result=${done}`);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review 09 D9-01): owner closes a "Needs checking" request with a note.
 */
export async function closeCheckedRequestAction(form: FormData): Promise<void> {
  const user = await requireAccess("approval_requests");
  const done = await closeCheckedCore(user, idOf(form), String(form.get("note") ?? ""));
  refreshScreens(PAGE);
  redirect(`${PAGE}?result=${done}`);
}

export async function rejectRequestAction(form: FormData): Promise<void> {
  const user = await requireAccess("approval_requests");
  const id = idOf(form);
  const reason = String(form.get("reason") ?? "").trim().slice(0, 300);
  if (!reason) redirect(`${PAGE}?result=reason-needed`);
  // 4.1 (23 Dec 2026): rejecting follows the kind's design too (an owner-only kind is rejected by the owner).
  const designs = await loadApprovalDesign(db, user.legal_business_id).catch(() => null);
  if (!designs) redirect(`${PAGE}?result=design-unread`);
  const res = await move(id, user.legal_business_id, user, (r) => canReject(user.role, user.id, r, designs[r.kind]),
    `UPDATE acct_approval_requests SET status = 'REJECTED', final_by = ?, final_at = UTC_TIMESTAMP(), reject_reason = ? WHERE id = ?`, [user.id, reason],
    { userId: user.id, action: "APPROVAL_REJECTED", details: () => ({ reason }) });
  refreshScreens(PAGE);
  redirect(`${PAGE}?result=${res.ok ? "rejected" : "not-allowed"}`);
}

export async function cancelRequestAction(form: FormData): Promise<void> {
  const user = await requireAccess("approval_requests");
  const id = idOf(form);
  const res = await move(id, user.legal_business_id, user, (r) => canCancel(user.id, r),
    `UPDATE acct_approval_requests SET status = 'CANCELLED', final_at = UTC_TIMESTAMP() WHERE id = ?`, [],
    { userId: user.id, action: "APPROVAL_CANCELLED", details: () => ({}) });
  refreshScreens(PAGE);
  redirect(`${PAGE}?result=${res.ok ? "cancelled" : "not-allowed"}`);
}

/** Owner only: the limit for each kind. Blank means no limit, so nothing of that kind needs approval. */
export async function saveApprovalLimitsAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const values: Array<[string, bigint | null]> = [];
  try {
    for (const k of APPROVAL_KINDS) values.push([k, rupeesToLimit(String(form.get(`limit_${k}`) ?? ""))]);
  } catch {
    redirect("/accounting/group-rules?result=invalid-limit");
  }
  for (const [kind, limit] of values) {
    await db.execute(
      `INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value, updated_by)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
      [user.legal_business_id, limitKey(kind as (typeof APPROVAL_KINDS)[number]), limit === null ? "" : limit.toString(), user.id]
    );
  }
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, 'APPROVAL_LIMITS_CHANGED', 'SETTING', 0, ?)`,
    [user.legal_business_id, user.id, JSON.stringify(Object.fromEntries(values.map(([k, v]) => [k, v === null ? null : v.toString()])))]
  );
  refreshScreens("/accounting/group-rules");
  redirect("/accounting/group-rules?result=limits-saved");
}

/** Owner only (4.1, 23 Dec 2026, Ravi Shanker Vidapalapati): steps and final approver for each kind. */
export async function saveApprovalDesignAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const chosen = Object.fromEntries(DESIGN_KINDS.map((k) => [k, { steps: String(form.get(`steps_${k}`) ?? ""), finalBy: String(form.get(`final_${k}`) ?? "") }]));
  let ok = false;
  try {
    ok = await saveApprovalDesign(db, user.legal_business_id, user.id, chosen);
  } catch (e) {
    console.error("Approval design not saved:", e);
    redirect("/accounting/group-rules?result=design-failed");
  }
  if (!ok) redirect("/accounting/group-rules?result=design-invalid");
  refreshScreens("/accounting/group-rules");
  refreshScreens(PAGE);
  redirect("/accounting/group-rules?result=design-saved");
}
