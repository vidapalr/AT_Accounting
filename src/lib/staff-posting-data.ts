import "server-only";

import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import { db } from "@/lib/db";
import { isMissingTable } from "@/lib/db-errors";
import { costByPlace, type Place, type Posting, type ShiftMove, type WorkDay } from "@/lib/staff-postings";

type Q = PoolConnection | typeof db;

/** A person's postings, oldest first (empty before migration 110). */
export async function loadPostings(q: Q, businessId: number, employeeId: number): Promise<Array<Posting & { id: number; note: string | null; divisionName: string | null; branchName: string | null }>> {
  try {
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT p.id, p.division_id, p.branch_id, DATE_FORMAT(p.from_date, '%Y-%m-%d') AS from_date, DATE_FORMAT(p.to_date, '%Y-%m-%d') AS to_date, p.note,
              d.name AS division_name, b.branch_name
         FROM acct_staff_postings p
         LEFT JOIN acct_divisions d ON d.id = p.division_id AND d.legal_business_id = p.legal_business_id
         LEFT JOIN acct_branches b ON b.id = p.branch_id AND b.legal_business_id = p.legal_business_id
        WHERE p.legal_business_id = ? AND p.employee_id = ? ORDER BY p.from_date, p.id`,
      [businessId, employeeId]
    );
    return rows.map((r) => ({
      id: Number(r.id), divisionId: r.division_id === null ? null : Number(r.division_id), branchId: r.branch_id === null ? null : Number(r.branch_id),
      fromDate: String(r.from_date), toDate: r.to_date ? String(r.to_date) : null, note: r.note ? String(r.note) : null,
      divisionName: r.division_name ? String(r.division_name) : null, branchName: r.branch_name ? String(r.branch_name) : null,
    }));
  } catch (e) {
    if (isMissingTable(e)) return [];
    throw e;
  }
}

/** A person's shift moves between two dates. */
export async function loadMoves(q: Q, businessId: number, employeeId: number, from: string, to: string): Promise<ShiftMove[]> {
  try {
    const [rows] = await q.execute<RowDataPacket[]>(
      `SELECT DATE_FORMAT(m.work_date, '%Y-%m-%d') AS d, m.branch_id, b.division_id
         FROM acct_staff_shift_moves m JOIN acct_branches b ON b.id = m.branch_id AND b.legal_business_id = m.legal_business_id
        WHERE m.legal_business_id = ? AND m.employee_id = ? AND m.work_date BETWEEN ? AND ?`,
      [businessId, employeeId, from, to]
    );
    return rows.map((r) => ({ date: String(r.d), branchId: Number(r.branch_id), divisionId: r.division_id === null ? null : Number(r.division_id) }));
  } catch (e) {
    if (isMissingTable(e)) return [];
    throw e;
  }
}

/**
 * The month's cost of a person split by days worked at each branch (owner decision D1): attendance days, shift moves
 * and postings. One part means no split.
 */
export async function monthCostShares(q: Q, businessId: number, employee: { id: number; divisionId: number | null; branchId: number | null }, month: string, totalPaise: bigint) {
  const from = `${month}-01`;
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const [att] = await q.execute<RowDataPacket[]>(
    `SELECT DATE_FORMAT(work_date, '%Y-%m-%d') AS d, status, in_time FROM acct_attendance WHERE legal_business_id = ? AND employee_id = ? AND work_date BETWEEN ? AND ?`,
    [businessId, employee.id, from, end]
  ).catch(() => [[] as RowDataPacket[]]);
  const days: WorkDay[] = att.map((r) => ({ date: String(r.d), status: r.status ? String(r.status) : null, inTime: r.in_time ? String(r.in_time) : null }));
  const fallback: Place = { divisionId: employee.divisionId, branchId: employee.branchId };
  return costByPlace(totalPaise, days, await loadPostings(q, businessId, employee.id), await loadMoves(q, businessId, employee.id, from, end), fallback, end);
}

const rupees = (paise: bigint) => { const t = (paise < 0n ? -paise : paise).toString().padStart(3, "0"); return `${paise < 0n ? "-" : ""}${t.slice(0, -2)}.${t.slice(-2)}`; };

/** Keep the split of one expense (only when it is really split). */
export async function saveExpenseShares(conn: PoolConnection, businessId: number, expenseId: number, parts: Array<Place & { amount: bigint }>): Promise<void> {
  if (parts.length < 2) return;
  for (const p of parts) {
    await conn.execute(
      `INSERT INTO acct_expense_shares (legal_business_id, expense_id, division_id, branch_id, amount) VALUES (?, ?, ?, ?, ?)`,
      [businessId, expenseId, p.divisionId, p.branchId, rupees(p.amount)]
    );
  }
}

/** "GROUP" (group office, not a shop) or a branch id from a form, as a place. Null when it is not a choice. */
export async function placeFromChoice(q: Q, businessId: number, choice: string): Promise<(Place & { name: string }) | null> {
  if (choice === "GROUP") return { divisionId: null, branchId: null, name: "Group office" };
  const id = Number(choice);
  if (!Number.isInteger(id) || id <= 0) return null;
  const [b] = await q.execute<RowDataPacket[]>(
    `SELECT division_id, branch_name FROM acct_branches WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, id]);
  if (b.length !== 1) return null;
  return { divisionId: b[0].division_id === null ? null : Number(b[0].division_id), branchId: id, name: String(b[0].branch_name) };
}

/** The first posting of a new person (quietly skipped before migration 110). */
export async function startPosting(q: Q, businessId: number, employeeId: number, place: Place, fromDate: string, userId: number): Promise<void> {
  try {
    await q.execute(
      `INSERT INTO acct_staff_postings (legal_business_id, employee_id, division_id, branch_id, from_date, note, created_by) VALUES (?, ?, ?, ?, ?, 'Joined', ?)`,
      [businessId, employeeId, place.divisionId, place.branchId, fromDate, userId]
    );
  } catch (e) {
    if (!isMissingTable(e)) throw e;
  }
}

/** Shift moves from a date onwards, for the roster page. */
export async function rosterMoves(businessId: number, from: string, to: string) {
  try {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT m.id, m.employee_id, e.full_name, DATE_FORMAT(m.work_date, '%Y-%m-%d') AS d, m.branch_id, b.branch_name, hb.branch_name AS home_branch
         FROM acct_staff_shift_moves m
         JOIN acct_employees e ON e.id = m.employee_id AND e.legal_business_id = m.legal_business_id
         JOIN acct_branches b ON b.id = m.branch_id AND b.legal_business_id = m.legal_business_id
         LEFT JOIN acct_branches hb ON hb.id = e.branch_id AND hb.legal_business_id = e.legal_business_id
        WHERE m.legal_business_id = ? AND m.work_date BETWEEN ? AND ? ORDER BY m.work_date, e.full_name`,
      [businessId, from, to]
    );
    return { ready: true, rows: rows.map((r) => ({ id: Number(r.id), employeeId: Number(r.employee_id), name: String(r.full_name), date: String(r.d), branch: String(r.branch_name), home: r.home_branch ? String(r.home_branch) : "Group office" })) };
  } catch (e) {
    if (isMissingTable(e)) return { ready: false, rows: [] };
    throw e;
  }
}
