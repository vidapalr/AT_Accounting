"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { isMissingTable } from "@/lib/db-errors";
import { todayInIndia } from "@/lib/format";
import { datesBetween, planTransfer, type Posting } from "@/lib/staff-postings";
import { placeFromChoice } from "@/lib/staff-posting-data";

const ROSTER = "/accounting/salaries/roster";
const NOT_READY = "Not set up yet. Run the database file 110_staff_postings_and_shifts in phpMyAdmin.";

function back(id: number, kind: "saved" | "error", text: string): never {
  redirect(`/accounting/salaries/${id}?tab=details&${kind}=${encodeURIComponent(text.slice(0, 220))}#place`);
}
function roster(kind: "saved" | "error", text: string, from?: string): never {
  redirect(`${ROSTER}?${from ? `from=${from}&` : ""}${kind}=${encodeURIComponent(text.slice(0, 220))}`);
}

/** Move a person to another branch (or the group office) from a date. Cost from that date goes to the new place. */
export async function transferStaffAction(formData: FormData) {
  const user = await requireAccess("salary");
  const get = (n: string) => String(formData.get(n) ?? "").trim();
  const id = Number(get("employee_id"));
  if (!Number.isInteger(id) || id <= 0) redirect("/accounting/salaries");
  const to = await placeFromChoice(db, user.legal_business_id, get("place"));
  if (!to) back(id, "error", "Choose where the person will work.");
  const fromDate = get("from_date");
  const note = get("note").slice(0, 200) || null;

  const conn = await db.getConnection();
  let message = "";
  try {
    await conn.beginTransaction();
    const [emp] = await conn.execute<RowDataPacket[]>(
      `SELECT id, full_name, division_id, branch_id, DATE_FORMAT(COALESCE(joined_on, '2000-01-01'), '%Y-%m-%d') AS j FROM acct_employees WHERE legal_business_id = ? AND id = ? FOR UPDATE`,
      [user.legal_business_id, id]);
    if (!emp[0]) throw new Error("Person not found.");
    let openRows: RowDataPacket[];
    try {
      [openRows] = await conn.execute<RowDataPacket[]>(
        `SELECT id, division_id, branch_id, DATE_FORMAT(from_date, '%Y-%m-%d') AS f FROM acct_staff_postings
          WHERE legal_business_id = ? AND employee_id = ? AND to_date IS NULL ORDER BY from_date DESC, id DESC LIMIT 1`,
        [user.legal_business_id, id]);
    } catch (e) {
      if (isMissingTable(e)) throw new Error(NOT_READY);
      throw e;
    }
    const o = openRows[0];
    const open: (Posting & { id: number }) | null = o
      ? { id: Number(o.id), divisionId: o.division_id === null ? null : Number(o.division_id), branchId: o.branch_id === null ? null : Number(o.branch_id), fromDate: String(o.f), toDate: null }
      : null;
    const plan = planTransfer(open, to, fromDate, todayInIndia());
    if ("error" in plan) throw new Error(plan.error);
    if (plan.kind === "CHANGE" && open) {
      await conn.execute(`UPDATE acct_staff_postings SET division_id = ?, branch_id = ?, note = COALESCE(?, note) WHERE id = ?`, [to.divisionId, to.branchId, note, open.id]);
    } else {
      if (plan.closeOn && open) await conn.execute(`UPDATE acct_staff_postings SET to_date = ? WHERE id = ?`, [plan.closeOn, open.id]);
      await conn.execute(
        `INSERT INTO acct_staff_postings (legal_business_id, employee_id, division_id, branch_id, from_date, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [user.legal_business_id, id, to.divisionId, to.branchId, fromDate, note, user.id]);
    }
    await conn.execute(`UPDATE acct_employees SET division_id = ?, branch_id = ? WHERE legal_business_id = ? AND id = ?`, [to.divisionId, to.branchId, user.legal_business_id, id]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'EMPLOYEE_MOVED', 'EMPLOYEE', ?, ?)`,
      [user.legal_business_id, user.id, id, JSON.stringify({ from: open ? { division: open.divisionId, branch: open.branchId } : null, to: { division: to.divisionId, branch: to.branchId }, fromDate })]);
    await conn.commit();
    message = `${emp[0].full_name} works at ${to.name} from ${fromDate}. Salary from that day goes to ${to.name}.`;
  } catch (e) {
    await conn.rollback();
    conn.release();
    if (e instanceof Error && !("code" in e)) back(id, "error", e.message);
    throw e;
  }
  conn.release();
  revalidatePath(`/accounting/salaries/${id}`);
  back(id, "saved", message);
}

/** The manager marks a person working at another branch for some days (owner decision D2). */
export async function addShiftMoveAction(formData: FormData) {
  const user = await requireAccess("salary");
  const get = (n: string) => String(formData.get(n) ?? "").trim();
  const id = Number(get("employee_id"));
  const from = get("from"), to = get("to") || get("from");
  const branch = await placeFromChoice(db, user.legal_business_id, get("branch_id"));
  if (!Number.isInteger(id) || id <= 0) roster("error", "Choose the person.");
  if (!branch || branch.branchId === null) roster("error", "Choose the branch they worked at.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) roster("error", "Choose the first and last day.");
  const days = datesBetween(from, to, 31);
  if (days[days.length - 1] !== to) roster("error", "Mark at most 31 days at a time.");
  const [emp] = await db.execute<RowDataPacket[]>(`SELECT full_name, branch_id FROM acct_employees WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [user.legal_business_id, id]);
  if (!emp[0]) roster("error", "Choose the person.");
  try {
    for (const d of days) {
      await db.execute(
        `INSERT INTO acct_staff_shift_moves (legal_business_id, employee_id, branch_id, work_date, created_by) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE branch_id = VALUES(branch_id), created_by = VALUES(created_by)`,
        [user.legal_business_id, id, branch.branchId, d, user.id]);
    }
  } catch (e) {
    if (isMissingTable(e)) roster("error", NOT_READY);
    throw e;
  }
  revalidatePath(ROSTER);
  const when = from === to ? from : `${from} to ${to}`;
  roster("saved", `${emp[0].full_name} marked at ${branch.name} on ${when}. Their salary for ${days.length === 1 ? "that day" : "those days"} goes to ${branch.name}.`, from.slice(0, 7) + "-01");
}

/** Take a marked day off the roster (only before that month's salary is paid). */
export async function removeShiftMoveAction(formData: FormData) {
  const user = await requireAccess("salary");
  const id = Number(formData.get("move_id"));
  const [m] = await db.execute<RowDataPacket[]>(
    `SELECT m.employee_id, DATE_FORMAT(m.work_date, '%Y-%m') AS ym FROM acct_staff_shift_moves m WHERE m.legal_business_id = ? AND m.id = ?`,
    [user.legal_business_id, id]).catch(() => [[] as RowDataPacket[]]);
  if (!m[0]) roster("error", "That day is already off the roster.");
  const [paid] = await db.execute<RowDataPacket[]>(
    `SELECT 1 FROM acct_salary_payments WHERE legal_business_id = ? AND employee_id = ? AND salary_month = ? LIMIT 1`,
    [user.legal_business_id, Number(m[0].employee_id), String(m[0].ym)]);
  if (paid.length) roster("error", "That month's salary is already paid, so the day stays as it was booked.");
  await db.execute(`DELETE FROM acct_staff_shift_moves WHERE legal_business_id = ? AND id = ?`, [user.legal_business_id, id]);
  revalidatePath(ROSTER);
  roster("saved", "Day taken off the roster.");
}
