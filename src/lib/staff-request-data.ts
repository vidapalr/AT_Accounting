import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import type { RequestKind, RequestStatus, Step } from "@/lib/staff-requests";

export type Me = { id: number; name: string; branchId: number | null; managerId: number | null };

/** The staff record tied to this login (null for a login without one, such as the owner). */
export async function myEmployee(businessId: number, userId: number): Promise<Me | null> {
  try {
    const [r] = await db.execute<RowDataPacket[]>(
      `SELECT id, full_name, branch_id, reports_to_employee_id FROM acct_employees WHERE legal_business_id = ? AND user_id = ? AND status <> 'LEFT' ORDER BY id LIMIT 1`,
      [businessId, userId]);
    if (!r[0]) return null;
    return { id: Number(r[0].id), name: String(r[0].full_name), branchId: r[0].branch_id === null ? null : Number(r[0].branch_id), managerId: r[0].reports_to_employee_id === null ? null : Number(r[0].reports_to_employee_id) };
  } catch (e) {
    if (isMissingColumn(e) || isMissingTable(e)) return null;
    throw e;
  }
}

/** A person's manager and whether that manager can sign in (an active login). */
export async function managerOf(businessId: number, employeeId: number): Promise<{ employeeId: number; name: string; hasLogin: boolean } | null> {
  const [r] = await db.execute<RowDataPacket[]>(
    `SELECT m.id, m.full_name, (u.id IS NOT NULL AND u.status = 'ACTIVE') AS has_login
       FROM acct_employees e
       JOIN acct_employees m ON m.id = e.reports_to_employee_id AND m.legal_business_id = e.legal_business_id AND m.status <> 'LEFT'
       LEFT JOIN acct_app_users u ON u.id = m.user_id
      WHERE e.legal_business_id = ? AND e.id = ?`,
    [businessId, employeeId]);
  return r[0] ? { employeeId: Number(r[0].id), name: String(r[0].full_name), hasLogin: Number(r[0].has_login) === 1 } : null;
}

export type RequestRow = {
  id: number; employeeId: number; employeeName: string; kind: RequestKind; fromDate: string | null; toDate: string | null;
  dayStatus: string | null; branchName: string | null; amount: string | null; reason: string; status: RequestStatus; step: Step;
  managerEmployeeId: number | null; managerName: string | null; managerSaidYes: boolean; decisionNote: string | null;
  decidedByName: string | null; ageHours: number; createdLabel: string; advanceId: number | null;
};

const SELECT = `SELECT r.id, r.employee_id, e.full_name, r.kind, DATE_FORMAT(r.from_date, '%Y-%m-%d') AS f, DATE_FORMAT(r.to_date, '%Y-%m-%d') AS t,
         r.day_status, b.branch_name, r.amount, r.reason, r.status, r.step, r.manager_employee_id, m.full_name AS manager_name,
         r.manager_decided_at IS NOT NULL AS manager_yes, r.decision_note, du.full_name AS decided_by_name,
         TIMESTAMPDIFF(HOUR, r.created_at, NOW()) AS age_hours, DATE_FORMAT(CONVERT_TZ(r.created_at, '+00:00', '+05:30'), '%d-%m-%Y %h:%i %p') AS created_label, r.advance_id
    FROM acct_staff_requests r
    JOIN acct_employees e ON e.id = r.employee_id AND e.legal_business_id = r.legal_business_id
    LEFT JOIN acct_employees m ON m.id = r.manager_employee_id AND m.legal_business_id = r.legal_business_id
    LEFT JOIN acct_branches b ON b.id = r.branch_id AND b.legal_business_id = r.legal_business_id
    LEFT JOIN acct_app_users du ON du.id = r.decided_by`;

const toRow = (r: RowDataPacket): RequestRow => ({
  id: Number(r.id), employeeId: Number(r.employee_id), employeeName: String(r.full_name), kind: r.kind as RequestKind,
  fromDate: r.f ? String(r.f) : null, toDate: r.t ? String(r.t) : null, dayStatus: r.day_status ? String(r.day_status) : null,
  branchName: r.branch_name ? String(r.branch_name) : null, amount: r.amount === null ? null : String(r.amount), reason: String(r.reason ?? ""),
  status: r.status as RequestStatus, step: r.step as Step, managerEmployeeId: r.manager_employee_id === null ? null : Number(r.manager_employee_id),
  managerName: r.manager_name ? String(r.manager_name) : null, managerSaidYes: Number(r.manager_yes) === 1, decisionNote: r.decision_note ? String(r.decision_note) : null,
  decidedByName: r.decided_by_name ? String(r.decided_by_name) : null, ageHours: Number(r.age_hours ?? 0), createdLabel: String(r.created_label),
  advanceId: r.advance_id === null ? null : Number(r.advance_id),
});

/** Requests for the Requests screen. `ready` is false before migration 111. */
export async function loadRequests(businessId: number, me: Me | null, isOwner: boolean) {
  try {
    const mine = me
      ? (await db.execute<RowDataPacket[]>(`${SELECT} WHERE r.legal_business_id = ? AND r.employee_id = ? ORDER BY r.id DESC LIMIT 50`, [businessId, me.id]))[0].map(toRow)
      : [];
    // Waiting for me: my team's requests at the manager step, and (owner) everything still open.
    const where = isOwner
      ? `r.status = 'WAITING'`
      : `r.status = 'WAITING' AND r.step = 'MANAGER' AND r.manager_employee_id = ?`;
    const waiting = isOwner || me
      ? (await db.execute<RowDataPacket[]>(`${SELECT} WHERE r.legal_business_id = ? AND ${where} ORDER BY r.id`, isOwner ? [businessId] : [businessId, me!.id]))[0].map(toRow)
      : [];
    const decided = isOwner || me
      ? (await db.execute<RowDataPacket[]>(
          `${SELECT} WHERE r.legal_business_id = ? AND r.status IN ('APPROVED','REJECTED') ${isOwner ? "" : "AND r.manager_employee_id = ?"} ORDER BY r.decided_at DESC, r.id DESC LIMIT 30`,
          isOwner ? [businessId] : [businessId, me!.id]))[0].map(toRow)
      : [];
    return { ready: true, mine, waiting, decided };
  } catch (e) {
    if (isMissingTable(e) || isMissingColumn(e)) return { ready: false, mine: [], waiting: [], decided: [] };
    throw e;
  }
}

/** The people who report to me, with today's attendance and open requests. */
export async function myTeam(businessId: number, managerId: number, today: string) {
  try {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT e.id, e.full_name, e.job_title, b.branch_name, a.status AS day_status, TIME_FORMAT(a.in_time, '%h:%i %p') AS in_time,
              (SELECT COUNT(*) FROM acct_staff_requests r WHERE r.legal_business_id = e.legal_business_id AND r.employee_id = e.id AND r.status = 'WAITING') AS open_requests
         FROM acct_employees e
         LEFT JOIN acct_branches b ON b.id = e.branch_id AND b.legal_business_id = e.legal_business_id
         LEFT JOIN acct_attendance a ON a.legal_business_id = e.legal_business_id AND a.employee_id = e.id AND a.work_date = ?
        WHERE e.legal_business_id = ? AND e.reports_to_employee_id = ? AND e.status <> 'LEFT' ORDER BY e.full_name`,
      [today, businessId, managerId]);
    return rows.map((r) => ({
      id: Number(r.id), name: String(r.full_name), job: r.job_title ? String(r.job_title) : "", branch: r.branch_name ? String(r.branch_name) : "Group office",
      dayStatus: r.day_status ? String(r.day_status) : null, inTime: r.in_time ? String(r.in_time) : null, openRequests: Number(r.open_requests),
    }));
  } catch (e) {
    if (isMissingTable(e) || isMissingColumn(e)) return [];
    throw e;
  }
}
