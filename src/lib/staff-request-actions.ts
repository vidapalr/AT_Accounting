"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { todayInIndia } from "@/lib/format";
import { rupeesToPaise } from "@/lib/budget-math";
import { afterManagerYes, canDecide, checkRequest, firstStep, KIND_LABEL, requestDays, type RequestKind, type Step } from "@/lib/staff-requests";
import { managerOf, myEmployee } from "@/lib/staff-request-data";

const PAGE = "/accounting/requests";
const NOT_READY = "Not set up yet. Run the database file 111_staff_requests in phpMyAdmin.";

function go(tab: string, kind: "saved" | "error", text: string): never {
  redirect(`${PAGE}?tab=${tab}&${kind}=${encodeURIComponent(text.slice(0, 240))}`);
}
const rupees = (paise: bigint) => `Rs ${(Number(paise) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** A person asks for leave, an attendance correction, a day at another branch or an advance. */
export async function createRequestAction(formData: FormData) {
  const user = await requireUser();
  const get = (n: string) => String(formData.get(n) ?? "").trim();
  const biz = user.legal_business_id;
  // The owner or the salary staff can file for someone without a login; everyone else asks for themself.
  const onBehalf = Number(get("employee_id")) || 0;
  let employee: { id: number; name: string; branchId: number | null } | null = null;
  if (onBehalf > 0 && (user.role === "GROUP_OWNER" || canAccess(user, "salary", "EDIT"))) {
    const [r] = await db.execute<RowDataPacket[]>(`SELECT id, full_name, branch_id FROM acct_employees WHERE legal_business_id = ? AND id = ? AND status <> 'LEFT'`, [biz, onBehalf]);
    if (r[0]) employee = { id: Number(r[0].id), name: String(r[0].full_name), branchId: r[0].branch_id === null ? null : Number(r[0].branch_id) };
  } else {
    employee = await myEmployee(biz, user.id);
  }
  if (!employee) go("mine", "error", "Your login is not tied to a staff record. Ask the owner to make your login from your staff record.");

  const amountText = get("amount");
  const amountPaise = amountText ? rupeesToPaise(amountText) : null;
  const checked = checkRequest({
    kind: get("kind"), fromDate: get("from_date"), toDate: get("to_date"), dayStatus: get("day_status"),
    branchId: Number(get("branch_id")) || null, amountPaise, reason: get("reason"),
  }, todayInIndia(), employee.branchId);
  if ("error" in checked) go("mine", "error", checked.error);
  if (checked.branchId) {
    const [b] = await db.execute<RowDataPacket[]>(`SELECT 1 FROM acct_branches WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [biz, checked.branchId]);
    if (!b[0]) go("mine", "error", "Choose the branch from the list.");
  }

  let manager: Awaited<ReturnType<typeof managerOf>> = null;
  try {
    manager = await managerOf(biz, employee.id);
    const step = firstStep(manager);
    await db.execute(
      `INSERT INTO acct_staff_requests (legal_business_id, employee_id, kind, from_date, to_date, day_status, branch_id, amount, reason, step, manager_employee_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [biz, employee.id, checked.kind, checked.fromDate, checked.toDate, checked.dayStatus, checked.branchId,
       checked.amountPaise === null ? null : (Number(checked.amountPaise) / 100).toFixed(2), checked.reason || null, step,
       manager?.employeeId ?? null, user.id]);
  } catch (e) {
    if (isMissingTable(e) || isMissingColumn(e)) go("mine", "error", NOT_READY);
    throw e;
  }
  revalidatePath(PAGE);
  const who = manager?.hasLogin ? manager.name : "the owner";
  go("mine", "saved", `${KIND_LABEL[checked.kind]} request sent to ${who}. You will see the answer here.`);
}

/** Someone asking takes back a request nobody has answered yet. */
export async function cancelRequestAction(formData: FormData) {
  const user = await requireUser();
  const id = Number(formData.get("request_id"));
  const me = await myEmployee(user.legal_business_id, user.id);
  const [res] = await db.execute(
    `UPDATE acct_staff_requests SET status = 'CANCELLED', decided_by = ?, decided_at = CURRENT_TIMESTAMP
      WHERE legal_business_id = ? AND id = ? AND status = 'WAITING' AND (employee_id = ? OR created_by = ?)`,
    [user.id, user.legal_business_id, id, me?.id ?? 0, user.id]);
  revalidatePath(PAGE);
  if ((res as { affectedRows?: number }).affectedRows !== 1) go("mine", "error", "That request was already answered.");
  go("mine", "saved", "Request taken back.");
}

/** Approved: write the days into attendance or the roster. Refused when that month's salary is already paid. */
async function applyApproved(conn: PoolConnection, biz: number, userId: number, r: RowDataPacket): Promise<void> {
  const kind = r.kind as RequestKind;
  if (kind === "ADVANCE") return; // the money is given on the staff record (Give advance), with the cash or bank account
  const days = requestDays(String(r.f), String(r.t));
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  const [paid] = await conn.execute<RowDataPacket[]>(
    `SELECT salary_month FROM acct_salary_payments WHERE legal_business_id = ? AND employee_id = ? AND salary_month IN (${months.map(() => "?").join(",")}) LIMIT 1`,
    [biz, Number(r.employee_id), ...months]);
  if (paid[0]) throw new Error(`The salary for ${paid[0].salary_month} is already paid, so these days cannot change now. The owner can correct it on the attendance page.`);
  for (const d of days) {
    if (kind === "SHIFT_MOVE") {
      await conn.execute(
        `INSERT INTO acct_staff_shift_moves (legal_business_id, employee_id, branch_id, work_date, created_by) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE branch_id = VALUES(branch_id), created_by = VALUES(created_by)`,
        [biz, Number(r.employee_id), Number(r.branch_id), d, userId]);
    } else if (kind === "LEAVE") {
      // Leave never hides a day the person actually came in.
      await conn.execute(
        `INSERT INTO acct_attendance (legal_business_id, employee_id, work_date, status, source, note, updated_by) VALUES (?, ?, ?, 'LEAVE', 'MANUAL', 'Leave approved', ?)
         ON DUPLICATE KEY UPDATE status = IF(status IN ('PRESENT','HALF_DAY') OR in_time IS NOT NULL, status, 'LEAVE'), updated_by = VALUES(updated_by)`,
        [biz, Number(r.employee_id), d, userId]);
    } else {
      await conn.execute(
        `INSERT INTO acct_attendance (legal_business_id, employee_id, work_date, status, source, note, updated_by) VALUES (?, ?, ?, ?, 'MANUAL', 'Correction approved', ?)
         ON DUPLICATE KEY UPDATE status = VALUES(status), note = VALUES(note), updated_by = VALUES(updated_by)`,
        [biz, Number(r.employee_id), d, String(r.day_status), userId]);
    }
  }
}

/** The manager (or the owner) says yes or no. */
export async function decideRequestAction(formData: FormData) {
  const user = await requireUser();
  const biz = user.legal_business_id;
  const id = Number(formData.get("request_id"));
  const yes = String(formData.get("decision")) === "yes";
  const note = String(formData.get("note") ?? "").trim().slice(0, 300) || null;
  const me = await myEmployee(biz, user.id);
  const isOwner = user.role === "GROUP_OWNER";

  const conn = await db.getConnection();
  let message = "";
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT r.*, DATE_FORMAT(r.from_date, '%Y-%m-%d') AS f, DATE_FORMAT(r.to_date, '%Y-%m-%d') AS t,
              TIMESTAMPDIFF(HOUR, r.created_at, NOW()) AS age_hours, e.full_name
         FROM acct_staff_requests r JOIN acct_employees e ON e.id = r.employee_id AND e.legal_business_id = r.legal_business_id
        WHERE r.legal_business_id = ? AND r.id = ? FOR UPDATE`, [biz, id]);
    const r = rows[0];
    if (!r) throw new Error("Request not found.");
    const open = { status: r.status, step: r.step as Step, managerEmployeeId: r.manager_employee_id === null ? null : Number(r.manager_employee_id), employeeId: Number(r.employee_id), ageHours: Number(r.age_hours ?? 0) };
    if (!canDecide(open, { isOwner, employeeId: me?.id ?? null })) throw new Error("This request is not yours to answer (or it was already answered).");
    const label = KIND_LABEL[r.kind as RequestKind];
    if (!yes) {
      await conn.execute(`UPDATE acct_staff_requests SET status = 'REJECTED', decided_by = ?, decided_at = CURRENT_TIMESTAMP, decision_note = ? WHERE id = ?`, [user.id, note, id]);
      message = `${label} for ${r.full_name}: refused.`;
    } else {
      const amountPaise = r.amount === null ? null : BigInt(Math.round(Number(r.amount) * 100));
      const managerActs = open.step === "MANAGER" && me?.id === open.managerEmployeeId;
      const next = managerActs ? afterManagerYes(r.kind as RequestKind, amountPaise) : "APPROVED";
      if (next === "OWNER") {
        await conn.execute(`UPDATE acct_staff_requests SET step = 'OWNER', manager_decided_by = ?, manager_decided_at = CURRENT_TIMESTAMP, decision_note = ? WHERE id = ?`, [user.id, note, id]);
        message = `${label} of ${amountPaise ? rupees(amountPaise) : ""} for ${r.full_name}: you said yes. Above Rs 5,000, so it now goes to the owner.`;
      } else {
        await applyApproved(conn, biz, user.id, r);
        await conn.execute(
          `UPDATE acct_staff_requests SET status = 'APPROVED', decided_by = ?, decided_at = CURRENT_TIMESTAMP, decision_note = ?,
                  manager_decided_by = IF(? AND manager_decided_at IS NULL, ?, manager_decided_by),
                  manager_decided_at = IF(? AND manager_decided_at IS NULL, CURRENT_TIMESTAMP, manager_decided_at)
            WHERE id = ?`,
          [user.id, note, managerActs, user.id, managerActs, id]);
        message = r.kind === "ADVANCE"
          ? `Advance for ${r.full_name} approved. Give the money on the staff record (Advances), so it is booked and taken back from salary.`
          : `${label} for ${r.full_name} approved${r.kind === "SHIFT_MOVE" ? " and put on the shift roster" : " and written into attendance"}.`;
      }
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'STAFF_REQUEST', ?, ?)`,
      [biz, user.id, yes ? "STAFF_REQUEST_YES" : "STAFF_REQUEST_NO", id, JSON.stringify({ kind: r.kind, step: r.step, note })]);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    conn.release();
    if (e instanceof Error && !("code" in e)) go("waiting", "error", e.message);
    throw e;
  }
  conn.release();
  revalidatePath(PAGE);
  go("waiting", "saved", message);
}
