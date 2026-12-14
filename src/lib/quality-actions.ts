"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canAccess, canHandleQuality } from "@/lib/access";
import { canUseBranch, canUseDivision, scopeOf } from "@/lib/scope";
import { audit, changedFields } from "@/lib/audit";
import { nextCode } from "@/lib/codes";
import { todayInIndia } from "@/lib/format";
import { afterCheck, canMarkDone, issueStamp, KINDS, savePlanProblem, statusAfterSave, type Issue, type Status } from "@/lib/quality";

type Row = RowDataPacket & Record<string, string | number | null>;
const LIST = "/quality";
const text = (f: FormData, k: string, max = 2000) => String(f.get(k) ?? "").trim().slice(0, max);
const go = (path: string, kind: "saved" | "error", msg: string): never => redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg.slice(0, 260))}`);

/**
 * Records a complaint or problem (any staff with Quality). Place: the shop chosen, which must be one of the login's
 * places; a login for one shop always records it there.
 */
export async function recordIssueAction(form: FormData): Promise<void> {
  const user = await requireAccess("quality");
  if (!canAccess(user, "quality", "EDIT")) go(LIST, "error", "You can look at this list but not add to it.");
  const businessId = user.legal_business_id;
  const kind = text(form, "kind");
  const what = text(form, "what_happened");
  const reference = text(form, "reference", 80) || null;
  const placeRaw = text(form, "place");
  const phone = text(form, "customer_phone", 20).replace(/\D/g, "").slice(-10);
  const supRaw = Number(text(form, "supplier_id"));
  if (!(kind in KINDS)) go(LIST, "error", "Choose what kind of problem it is.");
  if (what.length < 5) go(LIST, "error", "Write what happened (a sentence is enough).");
  // "B:7" = branch, "D:3" = division, "" = whole group.
  let divisionId: number | null = null;
  let branchId: number | null = null;
  const m = /^(B|D):([1-9]\d*)$/.exec(placeRaw);
  if (m?.[1] === "B") {
    const [b] = await db.execute<Row[]>(`SELECT division_id FROM acct_branches WHERE legal_business_id = ? AND id = ?`, [businessId, Number(m[2])]);
    if (!b[0]) go(LIST, "error", "That shop was not found.");
    branchId = Number(m[2]);
    divisionId = b[0].division_id === null ? null : Number(b[0].division_id);
  } else if (m?.[1] === "D") divisionId = Number(m[2]);
  const s = scopeOf(user);
  if (!s.all) {
    if (branchId === null && divisionId === null) go(LIST, "error", "Choose your shop.");
    const ok = branchId !== null ? canUseBranch(user, divisionId, branchId) : canUseDivision(user, divisionId);
    if (!ok) go(LIST, "error", "That place is not one of yours.");
  }
  // The customer by phone (staff know the number); not found keeps the number in the reference.
  let customerId: number | null = null;
  let ref = reference;
  if (phone.length === 10) {
    const [c] = await db.execute<Row[]>(`SELECT id FROM acct_customers WHERE legal_business_id = ? AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 10) = ? LIMIT 1`, [businessId, phone]);
    if (c[0]) customerId = Number(c[0].id);
    else ref = [reference, `phone ${phone}`].filter(Boolean).join(", ").slice(0, 80);
  }
  const supplierId = Number.isSafeInteger(supRaw) && supRaw > 0 ? supRaw : null;
  if (supplierId !== null) {
    const [c] = await db.execute<Row[]>(`SELECT id FROM acct_suppliers WHERE legal_business_id = ? AND id = ?`, [businessId, supplierId]);
    if (!c[0]) go(LIST, "error", "That supplier was not found.");
  }

  const conn = await db.getConnection();
  let id = 0;
  let no = "";
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    no = await nextCode(conn, { table: "acct_quality_issues", column: "issue_no", prefix: "QI-", width: 4, where: "legal_business_id = ?", params: [businessId] });
    const [res] = await conn.execute(
      `INSERT INTO acct_quality_issues (legal_business_id, issue_no, kind, raised_on, division_id, branch_id, customer_id, supplier_id, reference, what_happened, fixed_now, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, no, kind, todayInIndia(), divisionId, branchId, customerId, supplierId, ref, what, text(form, "fixed_now") || null, user.id]
    );
    id = Number((res as { insertId: number }).insertId);
    await audit(conn, { businessId, userId: user.id, action: "quality.record", subject: "quality_issue", subjectId: id, details: { issueNo: no, kind, what, divisionId, branchId, customerId, supplierId, reference: ref } });
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") go(LIST, "error", "Run database file 133_quality_issues.sql in phpMyAdmin first.");
    throw e;
  } finally {
    conn.release();
  }
  revalidatePath(LIST);
  redirect(`${LIST}/${id}?saved=${encodeURIComponent(`${no} recorded. ${canHandleQuality(user.role) ? "Now work it through below." : "Your manager will take it from here."}`)}`);
}

async function loadForChange(q: Pick<PoolConnection, "execute">, userBusiness: number, id: number) {
  const [rows] = await q.execute<Row[]>(
    `SELECT id, issue_no, status, division_id, branch_id, what_happened, fixed_now, why_happened, action_plan, action_owner_id,
            DATE_FORMAT(action_due, '%Y-%m-%d') AS action_due, DATE_FORMAT(action_done_on, '%Y-%m-%d') AS action_done_on, check_result
       FROM acct_quality_issues WHERE legal_business_id = ? AND id = ? FOR UPDATE`,
    [userBusiness, id]
  );
  return rows[0];
}

const asIssue = (r: Row): Issue => ({
  status: String(r.status) as Status,
  whatHappened: String(r.what_happened),
  fixedNow: r.fixed_now === null ? null : String(r.fixed_now),
  whyHappened: r.why_happened === null ? null : String(r.why_happened),
  actionPlan: r.action_plan === null ? null : String(r.action_plan),
  actionOwnerId: r.action_owner_id === null ? null : Number(r.action_owner_id),
  actionDue: r.action_due === null ? null : String(r.action_due),
  actionDoneOn: r.action_done_on === null ? null : String(r.action_done_on),
  checkResult: r.check_result === null ? null : String(r.check_result),
});

type Ctx = { user: Awaited<ReturnType<typeof requireAccess>>; id: number; page: string; row: Row; conn: PoolConnection };

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (14 Dec 2026, tracker 1.55, review finding 12): every change to a problem runs here.
 * Before: the problem was read, then updated, then its history line written, as three separate steps with no
 * check, so two people saving at once could overwrite each other and a failure could leave a change with no
 * history. Now: one transaction holds the problem (FOR UPDATE), checks the page's stamp against it (someone else's
 * change since the page opened is refused, nothing overwritten), then saves the change and its history together.
 * Owner, accountant or manager of that place only. `work` returns the "saved" message or calls go() to refuse.
 */
async function changeIssue(form: FormData, work: (c: Ctx) => Promise<string>): Promise<never> {
  const user = await requireAccess("quality");
  const id = Number(form.get("issue_id"));
  const page = `${LIST}/${Number.isSafeInteger(id) ? id : 0}`;
  if (!canHandleQuality(user.role) || !canAccess(user, "quality", "EDIT")) go(page, "error", "Only the owner, the accountant or a manager can work a problem through.");
  const conn = await db.getConnection();
  let message = "";
  try {
    await conn.beginTransaction();
    const row = await loadForChange(conn, user.legal_business_id, id);
    if (!row) go(LIST, "error", "That problem was not found.");
    const placeOk = row.branch_id !== null
      ? canUseBranch(user, row.division_id === null ? null : Number(row.division_id), Number(row.branch_id))
      : scopeOf(user).all || canUseDivision(user, row.division_id === null ? null : Number(row.division_id));
    if (!placeOk) go(LIST, "error", "That problem is not in one of your places.");
    if (row.status === "CLOSED" || row.status === "CANCELLED") go(page, "error", "This problem is closed. Record a new one if it happened again.");
    if (text(form, "seen") !== issueStamp(asIssue(row))) {
      go(page, "error", "Someone else changed this problem while you had it open, so your change was not saved. The page now shows the latest; make your change again.");
    }
    message = await work({ user, id, page, row, conn });
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e; // go() redirects pass through; anything else is a real failure
  } finally {
    conn.release();
  }
  revalidatePath(LIST);
  revalidatePath(page);
  return go(page, "saved", message);
}

/** Saves steps 2 to 4 (fix now, why, what changes, who, by when). A full plan moves it to "action planned". */
export async function saveStepsAction(form: FormData): Promise<void> {
  await changeIssue(form, async ({ user, id, page, row, conn }) => {
    const businessId = user.legal_business_id;
    const ownerRaw = Number(text(form, "action_owner_id"));
    const due = text(form, "action_due");
    if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) go(page, "error", "The 'by when' day is not a date.");
    const ownerId = Number.isSafeInteger(ownerRaw) && ownerRaw > 0 ? ownerRaw : null;
    if (ownerId !== null) {
      const [u] = await conn.execute<Row[]>(`SELECT user_id FROM acct_user_access WHERE legal_business_id = ? AND user_id = ? LIMIT 1`, [businessId, ownerId]);
      if (!u[0]) go(page, "error", "Choose a person who signs in to this business.");
    }
    const before = asIssue(row);
    const after: Issue = {
      ...before,
      fixedNow: text(form, "fixed_now") || null,
      whyHappened: text(form, "why_happened") || null,
      actionPlan: text(form, "action_plan") || null,
      actionOwnerId: ownerId,
      actionDue: due || null,
    };
    const incomplete = savePlanProblem(before, after);
    if (incomplete) go(page, "error", incomplete);
    // A planned action that is being changed stays planned; a checking one goes back to planned if its plan changes.
    let status = statusAfterSave(after);
    const planChanged = before.actionPlan !== after.actionPlan || before.actionDue !== after.actionDue || before.actionOwnerId !== after.actionOwnerId;
    if (before.status === "CHECKING" && planChanged) status = "ACTION_PLANNED";
    const changes = changedFields(
      { fixedNow: before.fixedNow, whyHappened: before.whyHappened, actionPlan: before.actionPlan, actionOwnerId: before.actionOwnerId, actionDue: before.actionDue, status: before.status },
      { fixedNow: after.fixedNow, whyHappened: after.whyHappened, actionPlan: after.actionPlan, actionOwnerId: after.actionOwnerId, actionDue: after.actionDue, status }
    );
    if (Object.keys(changes).length === 0) return "Nothing changed.";
    await conn.execute(
      `UPDATE acct_quality_issues SET fixed_now = ?, why_happened = ?, action_plan = ?, action_owner_id = ?, action_due = ?, status = ?,
              action_done_on = IF(? = 'ACTION_PLANNED', NULL, action_done_on)
        WHERE legal_business_id = ? AND id = ?`,
      [after.fixedNow, after.whyHappened, after.actionPlan, after.actionOwnerId, after.actionDue, status, status, businessId, id]
    );
    await audit(conn, { businessId, userId: user.id, action: "quality.update", subject: "quality_issue", subjectId: id, details: { issueNo: row.issue_no, changes } });
    return status === "ACTION_PLANNED" && before.status === "OPEN" ? "Saved. The action is planned; mark it done when it is." : "Saved.";
  });
}

/** Step 4 done: the action was carried out (today or the day given). */
export async function markActionDoneAction(form: FormData): Promise<void> {
  await changeIssue(form, async ({ user, id, page, row, conn }) => {
    const msg = canMarkDone(asIssue(row));
    if (msg) go(page, "error", msg);
    const today = todayInIndia();
    const on = text(form, "done_on") || today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || on > today) go(page, "error", "The day it was done must be today or earlier.");
    await conn.execute(`UPDATE acct_quality_issues SET status = 'CHECKING', action_done_on = ? WHERE legal_business_id = ? AND id = ?`, [on, user.legal_business_id, id]);
    await audit(conn, { businessId: user.legal_business_id, userId: user.id, action: "quality.action_done", subject: "quality_issue", subjectId: id, details: { issueNo: row.issue_no, before: { status: row.status }, after: { status: "CHECKING", actionDoneOn: on } } });
    return "Marked done. After some time, check whether it worked and close it.";
  });
}

/** Step 5: did it work? Yes closes it; no sends it back for a new action (the old one stays in the history). */
export async function checkIssueAction(form: FormData): Promise<void> {
  await changeIssue(form, async ({ user, id, page, row, conn }) => {
    const worked = text(form, "worked") === "yes";
    const check = text(form, "check_result");
    const r = afterCheck(asIssue(row), worked, check);
    if ("error" in r) go(page, "error", r.error);
    const status = (r as { status: Status }).status;
    const today = todayInIndia();
    await conn.execute(
      `UPDATE acct_quality_issues SET check_result = ?, status = ?, closed_on = ?, closed_by = ?, action_done_on = IF(? = 'CLOSED', action_done_on, NULL)
        WHERE legal_business_id = ? AND id = ?`,
      [check, status, status === "CLOSED" ? today : null, status === "CLOSED" ? user.id : null, status, user.legal_business_id, id]
    );
    await audit(conn, { businessId: user.legal_business_id, userId: user.id, action: worked ? "quality.close" : "quality.reopen", subject: "quality_issue", subjectId: id, details: { issueNo: row.issue_no, before: { status: row.status, checkResult: row.check_result }, after: { status, checkResult: check } } });
    return worked ? "Closed. It stays in the register for the auditor." : "Not solved yet: plan a new action in step 4.";
  });
}

/** Cancels a problem recorded by mistake (owner or accountant), with a reason. */
export async function cancelIssueAction(form: FormData): Promise<void> {
  await changeIssue(form, async ({ user, id, page, row, conn }) => {
    if (user.role !== "GROUP_OWNER" && user.role !== "ACCOUNTANT") go(page, "error", "Only the owner or the accountant can cancel a problem.");
    const reason = text(form, "reason", 300);
    if (reason.length < 3) go(page, "error", "Write why it is cancelled.");
    await conn.execute(`UPDATE acct_quality_issues SET status = 'CANCELLED', cancel_reason = ? WHERE legal_business_id = ? AND id = ?`, [reason, user.legal_business_id, id]);
    await audit(conn, { businessId: user.legal_business_id, userId: user.id, action: "quality.cancel", subject: "quality_issue", subjectId: id, details: { issueNo: row.issue_no, before: { status: row.status }, after: { status: "CANCELLED" }, reason } });
    return "Cancelled.";
  });
}
