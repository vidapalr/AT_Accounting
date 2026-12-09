"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { isMissingTable } from "@/lib/db-errors";
import { audit } from "@/lib/audit";

const PAGE = "/accounting/staff-performance/targets";
const go = (month: string, kind: "saved" | "error", text: string): never => redirect(`${PAGE}?month=${month}&${kind}=${encodeURIComponent(text)}`);
const validMonth = (m: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

/** Saves each person's sales target for a month (an empty box clears it). */
export async function saveTargetsAction(form: FormData) {
  const user = await requireAccess("salary");
  const month = String(form.get("month") ?? "");
  if (!validMonth(month)) redirect(PAGE);
  const entries: Array<[number, string | null]> = [];
  for (const [k, v] of form.entries()) {
    const m = k.match(/^t_(\d+)$/);
    if (!m) continue;
    const text = String(v).trim().replace(/,/g, "");
    if (text !== "" && (!/^\d{1,9}(\.\d{1,2})?$/.test(text))) go(month, "error", "A target was not a plain amount like 150000. Nothing was saved.");
    entries.push([Number(m[1]), text === "" || Number(text) === 0 ? null : text]);
  }
  const [staff] = await db.execute<RowDataPacket[]>(`SELECT id FROM acct_employees WHERE legal_business_id = ?`, [user.legal_business_id]);
  const ours = new Set(staff.map((s) => Number(s.id)));
  try {
    const [old] = await db.execute<RowDataPacket[]>(`SELECT employee_id, sales_target FROM acct_staff_targets WHERE legal_business_id = ? AND target_month = ?`, [user.legal_business_id, month]);
    const was = new Map(old.map((o) => [Number(o.employee_id), Number(o.sales_target)]));
    const changes = entries.filter(([id, a]) => ours.has(id) && (was.get(id) ?? null) !== (a === null ? null : Number(a))).map(([id, a]) => ({ employee: id, before: was.get(id) ?? null, after: a === null ? null : Number(a) }));
    if (changes.length) await audit(db, { businessId: user.legal_business_id, userId: user.id, action: "STAFF_TARGETS_CHANGED", subject: "BUSINESS", subjectId: user.legal_business_id, details: { month, changes } });
    for (const [id, amount] of entries) {
      if (!ours.has(id)) continue;
      if (amount === null) await db.execute(`DELETE FROM acct_staff_targets WHERE legal_business_id = ? AND employee_id = ? AND target_month = ?`, [user.legal_business_id, id, month]);
      else await db.execute(
        `INSERT INTO acct_staff_targets (legal_business_id, employee_id, target_month, sales_target, updated_by) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE sales_target = VALUES(sales_target), updated_by = VALUES(updated_by)`,
        [user.legal_business_id, id, month, amount, user.id]);
    }
  } catch (e) {
    if (isMissingTable(e)) go(month, "error", "Not set up yet. Run the database file 113_helper_and_targets in phpMyAdmin.");
    throw e;
  }
  revalidatePath(PAGE);
  go(month, "saved", "Targets saved.");
}

/** Copies last month's targets into a month, for people who have none yet. */
export async function copyTargetsAction(form: FormData) {
  const user = await requireAccess("salary");
  const month = String(form.get("month") ?? "");
  if (!validMonth(month)) redirect(PAGE);
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  const before = d.toISOString().slice(0, 7);
  try {
    const [res] = await db.execute(
      `INSERT IGNORE INTO acct_staff_targets (legal_business_id, employee_id, target_month, sales_target, updated_by)
       SELECT t.legal_business_id, t.employee_id, ?, t.sales_target, ? FROM acct_staff_targets t
         JOIN acct_employees e ON e.id = t.employee_id AND e.legal_business_id = t.legal_business_id AND e.status <> 'LEFT'
        WHERE t.legal_business_id = ? AND t.target_month = ?`,
      [month, user.id, user.legal_business_id, before]);
    revalidatePath(PAGE);
    const n = (res as { affectedRows?: number }).affectedRows ?? 0;
    if (n > 0) await audit(db, { businessId: user.legal_business_id, userId: user.id, action: "STAFF_TARGETS_COPIED", subject: "BUSINESS", subjectId: user.legal_business_id, details: { from: before, to: month, count: n } });
    go(month, n > 0 ? "saved" : "error", n > 0 ? `${n} targets copied from last month. Change any that differ and save.` : "Last month had no targets to copy (or everyone already has one).");
  } catch (e) {
    if (isMissingTable(e)) go(month, "error", "Not set up yet. Run the database file 113_helper_and_targets in phpMyAdmin.");
    throw e;
  }
}
