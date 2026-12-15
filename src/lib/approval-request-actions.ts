"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireAccess, requireGroupOwner } from "@/lib/auth";
import { postApprovedRequest } from "@/lib/approval-requests";
import { closeCheckedCore, move, postAgainCore, resultWord } from "@/lib/approval-request-core";
import { APPROVAL_KINDS, canCancel, canCheck, canFinalApprove, canReject, limitKey, rupeesToLimit } from "@/lib/approval-rules";

const PAGE = "/accounting/approvals";

function idOf(form: FormData): number {
  const id = Number(form.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) redirect(`${PAGE}?result=invalid`);
  return id;
}

async function audit(businessId: number, userId: number, action: string, id: number, details: object) {
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, ?, 'APPROVAL_REQUEST', ?, ?)`,
    [businessId, userId, action, id, JSON.stringify(details)]
  ).catch(() => {});
}

/** The accountant checks and passes the request on. */
export async function checkRequestAction(form: FormData): Promise<void> {
  const user = await requireAccess("approval_requests");
  const id = idOf(form);
  const res = await move(id, user.legal_business_id, user, (r) => canCheck(user.role, user.id, r),
    `UPDATE acct_approval_requests SET status = 'WAITING_FINAL', checked_by = ?, checked_at = UTC_TIMESTAMP() WHERE id = ?`, [user.id]);
  if (res.ok) await audit(user.legal_business_id, user.id, "APPROVAL_CHECKED", id, {});
  revalidatePath(PAGE);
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
  const id = idOf(form);
  const res = await move(id, user.legal_business_id, user, (r) => canFinalApprove(user.role, user.id, r), {
    withAttempt: `UPDATE acct_approval_requests SET status = 'POSTING', final_by = ?, final_at = UTC_TIMESTAMP(), result_note = 'Being posted', post_attempt = LAST_INSERT_ID(post_attempt + 1) WHERE id = ?`,
    without: `UPDATE acct_approval_requests SET status = 'POSTING', final_by = ?, final_at = UTC_TIMESTAMP(), result_note = 'Being posted' WHERE id = ?`,
  }, [user.id]);
  if (!res.ok || !res.row) {
    revalidatePath(PAGE);
    redirect(`${PAGE}?result=not-allowed`);
  }
  await audit(user.legal_business_id, user.id, "APPROVAL_APPROVED", id, { kind: res.row.kind, attempt: res.attempt });
  const posted = await postApprovedRequest(db, id, res.row, user, res.attempt ?? null);
  revalidatePath(PAGE);
  redirect(`${PAGE}?result=${resultWord(posted)}`);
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
  revalidatePath(PAGE);
  redirect(`${PAGE}?result=${done}`);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review 09 D9-01): owner closes a "Needs checking" request with a note.
 */
export async function closeCheckedRequestAction(form: FormData): Promise<void> {
  const user = await requireAccess("approval_requests");
  const done = await closeCheckedCore(user, idOf(form), String(form.get("note") ?? ""));
  revalidatePath(PAGE);
  redirect(`${PAGE}?result=${done}`);
}

export async function rejectRequestAction(form: FormData): Promise<void> {
  const user = await requireAccess("approval_requests");
  const id = idOf(form);
  const reason = String(form.get("reason") ?? "").trim().slice(0, 300);
  if (!reason) redirect(`${PAGE}?result=reason-needed`);
  const res = await move(id, user.legal_business_id, user, (r) => canReject(user.role, user.id, r),
    `UPDATE acct_approval_requests SET status = 'REJECTED', final_by = ?, final_at = UTC_TIMESTAMP(), reject_reason = ? WHERE id = ?`, [user.id, reason]);
  if (res.ok) await audit(user.legal_business_id, user.id, "APPROVAL_REJECTED", id, { reason });
  revalidatePath(PAGE);
  redirect(`${PAGE}?result=${res.ok ? "rejected" : "not-allowed"}`);
}

export async function cancelRequestAction(form: FormData): Promise<void> {
  const user = await requireAccess("approval_requests");
  const id = idOf(form);
  const res = await move(id, user.legal_business_id, user, (r) => canCancel(user.id, r),
    `UPDATE acct_approval_requests SET status = 'CANCELLED', final_at = UTC_TIMESTAMP() WHERE id = ?`, []);
  if (res.ok) await audit(user.legal_business_id, user.id, "APPROVAL_CANCELLED", id, {});
  revalidatePath(PAGE);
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
  revalidatePath("/accounting/group-rules");
  redirect("/accounting/group-rules?result=limits-saved");
}
