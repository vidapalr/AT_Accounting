import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { canUseBranch, scopeOf, type ScopedUser } from "@/lib/scope";
import { performanceReport } from "@/lib/staff-performance-data";
import { periodContaining } from "@/lib/staff-performance";

type Row = RowDataPacket & Record<string, string | number | null>;
type HomeUser = ScopedUser & { id: number; legal_business_id: number; full_name: string };

const paise = (v: unknown): bigint => BigInt(Math.round(Number(v ?? 0) * 100));
const missing = (e: unknown) => isMissingTable(e) || isMissingColumn(e);

export type Person = {
  id: number; name: string; job: string | null; phone: string | null; code: string | null; joined: string | null;
  branchId: number | null; branchName: string | null; status: string; photo: boolean;
};

const PERSON_SQL = (photo: boolean) =>
  `SELECT e.id, e.full_name, e.job_title, e.phone, e.employee_code, DATE_FORMAT(e.joined_on, '%d %b %Y') AS joined, e.branch_id, e.status,
          b.branch_name, ${photo ? "e.photo_key" : "NULL AS photo_key"}
     FROM acct_employees e LEFT JOIN acct_branches b ON b.id = e.branch_id AND b.legal_business_id = e.legal_business_id`;

const toPerson = (r: Row): Person => ({
  id: Number(r.id), name: String(r.full_name), job: r.job_title ? String(r.job_title) : null, phone: r.phone ? String(r.phone) : null,
  code: r.employee_code ? String(r.employee_code) : null, joined: r.joined ? String(r.joined) : null,
  branchId: r.branch_id === null ? null : Number(r.branch_id), branchName: r.branch_name ? String(r.branch_name) : null,
  status: String(r.status), photo: Boolean(r.photo_key),
});

/** Runs a person query with the photo column, and again without it before migration 117. */
async function people(where: string, params: unknown[]): Promise<Person[]> {
  try {
    const [rows] = await db.execute<Row[]>(`${PERSON_SQL(true)} ${where}`, params as never[]);
    return rows.map(toPerson);
  } catch (e) {
    if (!isMissingColumn(e)) throw e;
    const [rows] = await db.execute<Row[]>(`${PERSON_SQL(false)} ${where}`, params as never[]);
    return rows.map(toPerson);
  }
}

/** The staff record tied to a login: a working one first, else the latest (a person who left still sees who they were). */
export async function personOfLogin(businessId: number, userId: number): Promise<Person | null> {
  try {
    const list = await people(`WHERE e.legal_business_id = ? AND e.user_id = ? ORDER BY (e.status = 'LEFT'), e.id DESC LIMIT 1`, [businessId, userId]);
    return list[0] ?? null;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

export type Day = { status: string | null; inTime: string | null; outTime: string | null };

async function attendanceOn(businessId: number, employeeIds: number[], day: string): Promise<Map<number, Day>> {
  if (employeeIds.length === 0) return new Map();
  try {
    const [rows] = await db.query<Row[]>(
      `SELECT employee_id, status, TIME_FORMAT(in_time, '%h:%i %p') AS in_t, TIME_FORMAT(out_time, '%h:%i %p') AS out_t
         FROM acct_attendance WHERE legal_business_id = ? AND work_date = ? AND employee_id IN (?)`, [businessId, day, employeeIds]);
    return new Map(rows.map((r) => [Number(r.employee_id), { status: r.status ? String(r.status) : null, inTime: r.in_t ? String(r.in_t) : null, outTime: r.out_t ? String(r.out_t) : null }]));
  } catch (e) {
    if (missing(e)) return new Map();
    throw e;
  }
}

export type BranchCard = {
  id: number; divisionId: number; name: string; address: string; todayBills: number; todaySales: bigint;
  monthSales: bigint; staff: number; presentToday: number;
};

/** The branches this login works in (all for the whole group), with today's and this month's sales. */
async function branchCards(user: HomeUser, today: string, monthNet: Map<number, bigint>): Promise<BranchCard[]> {
  const biz = user.legal_business_id;
  const [rows] = await db.execute<Row[]>(
    `SELECT b.id, b.division_id, b.branch_name, CONCAT_WS(', ', NULLIF(b.address_line1, ''), NULLIF(b.city, '')) AS addr,
            (SELECT COUNT(*) FROM acct_sales_headers s WHERE s.legal_business_id = b.legal_business_id AND s.branch_id = b.id AND s.status = 'POSTED' AND COALESCE(s.is_estimate, 0) = 0 AND s.invoice_date = ?) AS bills,
            (SELECT COALESCE(SUM(s.grand_total), 0) FROM acct_sales_headers s WHERE s.legal_business_id = b.legal_business_id AND s.branch_id = b.id AND s.status = 'POSTED' AND COALESCE(s.is_estimate, 0) = 0 AND s.invoice_date = ?) AS total,
            (SELECT COUNT(*) FROM acct_employees e WHERE e.legal_business_id = b.legal_business_id AND e.branch_id = b.id AND e.status <> 'LEFT') AS staff,
            (SELECT COUNT(*) FROM acct_employees e JOIN acct_attendance a ON a.legal_business_id = e.legal_business_id AND a.employee_id = e.id AND a.work_date = ?
              WHERE e.legal_business_id = b.legal_business_id AND e.branch_id = b.id AND e.status <> 'LEFT'
                AND (a.status IN ('PRESENT','HALF_DAY') OR (a.status IS NULL AND a.in_time IS NOT NULL))) AS present
       FROM acct_branches b WHERE b.legal_business_id = ? AND b.status = 'ACTIVE' ORDER BY b.branch_name`,
    [today, today, today, biz]).catch(async (e) => {
      if (!missing(e)) throw e;
      return db.execute<Row[]>(
        `SELECT b.id, b.division_id, b.branch_name, '' AS addr, 0 AS bills, 0 AS total, 0 AS staff, 0 AS present FROM acct_branches b WHERE b.legal_business_id = ? AND b.status = 'ACTIVE' ORDER BY b.branch_name`, [biz]);
    });
  return rows
    .filter((r) => canUseBranch(user, Number(r.division_id), Number(r.id)))
    .map((r) => ({
      id: Number(r.id), divisionId: Number(r.division_id), name: String(r.branch_name), address: r.addr ? String(r.addr) : "",
      todayBills: Number(r.bills), todaySales: paise(r.total), monthSales: monthNet.get(Number(r.id)) ?? 0n,
      staff: Number(r.staff), presentToday: Number(r.present),
    }));
}

export type HomeData = {
  me: Person | null; today: Day | null;
  month: { label: string; sales: bigint; bills: number; target: bigint | null; daysPresent: number } | null;
  requests: { mine: number; waitingForMe: number; ready: boolean };
  team: Array<{ id: number; name: string; job: string; branch: string; dayStatus: string | null; inTime: string | null; openRequests: number }>;
  branches: BranchCard[]; wholeGroup: boolean;
  payslips: Array<{ id: number; month: string; net: bigint; paidOn: string }>;
};

/** Everything the home page shows for this login. */
export async function loadHome(user: HomeUser, today: string, isOwner: boolean): Promise<HomeData> {
  const biz = user.legal_business_id;
  const me = await personOfLogin(biz, user.id);
  const month = periodContaining("MONTH", today);
  const report = await performanceReport(biz, month, today).catch((e) => { if (missing(e)) return null; throw e; });
  const mine = me && report ? report.people.find((p) => p.employeeId === me.id) : undefined;
  const monthNet = new Map((report?.branches ?? []).map((b) => [b.id, b.netSales]));

  const day = me ? (await attendanceOn(biz, [me.id], today)).get(me.id) ?? null : null;
  const { loadRequests, myTeam } = await import("@/lib/staff-request-data");
  const working = me && me.status !== "LEFT" ? { id: me.id, name: me.name, branchId: me.branchId, managerId: null } : null;
  const req = await loadRequests(biz, working, isOwner);
  const team = working ? await myTeam(biz, working.id, today) : [];

  // The person's own paid payslips (the WhatsApp message links to one of these).
  const payslips = me ? await db.execute<Row[]>(
    `SELECT id, salary_month, net_pay, DATE_FORMAT(paid_on, '%d %b %Y') AS paid FROM acct_payslips
      WHERE legal_business_id = ? AND employee_id = ? AND status = 'PAID' ORDER BY salary_month DESC LIMIT 6`, [biz, me.id])
    .then(([r]) => r.map((x) => ({ id: Number(x.id), month: String(x.salary_month), net: paise(x.net_pay), paidOn: x.paid ? String(x.paid) : "" })))
    .catch((e) => { if (missing(e)) return []; throw e; }) : [];

  return {
    me, today: day, payslips,
    month: me ? {
      label: month.label, sales: mine?.score.netSales ?? 0n, bills: mine?.score.bills ?? 0,
      target: mine?.target ?? null, daysPresent: (mine?.attendance.present ?? 0) + (mine?.attendance.half ?? 0) / 2,
    } : null,
    requests: { mine: req.mine.filter((r) => r.status === "WAITING").length, waitingForMe: req.waiting.length, ready: req.ready },
    team, branches: await branchCards(user, today, monthNet), wholeGroup: scopeOf(user).all,
  };
}

export type BranchPage = {
  card: BranchCard; staff: Array<Person & { day: Day | null }>; managers: string[];
  recentBills: Array<{ id: number; no: string; customer: string; total: bigint; date: string }>;
  stockPieces: number; places: string[];
};

/** One branch's own page. Null when the branch does not exist or this login does not work there. */
export async function loadBranchPage(user: HomeUser, branchId: number, today: string): Promise<BranchPage | null> {
  const biz = user.legal_business_id;
  const report = await performanceReport(biz, periodContaining("MONTH", today), today).catch((e) => { if (missing(e)) return null; throw e; });
  const cards = await branchCards(user, today, new Map((report?.branches ?? []).map((b) => [b.id, b.netSales])));
  const card = cards.find((c) => c.id === branchId);
  if (!card) return null;

  const staffList = await people(`WHERE e.legal_business_id = ? AND e.branch_id = ? AND e.status <> 'LEFT' ORDER BY e.full_name`, [biz, branchId])
    .catch((e) => { if (missing(e)) return [] as Person[]; throw e; });
  const days = await attendanceOn(biz, staffList.map((p) => p.id), today);

  // Logins whose work place is this branch (or its whole division) and who run it.
  const [mgr] = await db.execute<Row[]>(
    `SELECT DISTINCT u.full_name FROM acct_user_scopes s
       JOIN acct_app_users u ON u.id = s.user_id AND u.status = 'ACTIVE'
       JOIN acct_user_access a ON a.user_id = u.id AND a.legal_business_id = s.legal_business_id AND a.role = 'DIVISION_MANAGER'
      WHERE s.legal_business_id = ? AND (s.branch_id = ? OR (s.branch_id IS NULL AND s.division_id = ?)) ORDER BY u.full_name`,
    [biz, branchId, card.divisionId]).catch((e) => { if (missing(e)) return [[] as Row[]]; throw e; });

  const [bills] = await db.execute<Row[]>(
    `SELECT id, invoice_no, customer_name, grand_total, DATE_FORMAT(invoice_date, '%d %b') AS d FROM acct_sales_headers
      WHERE legal_business_id = ? AND branch_id = ? AND status = 'POSTED' AND COALESCE(is_estimate, 0) = 0 ORDER BY invoice_date DESC, id DESC LIMIT 8`,
    [biz, branchId]);

  const [places] = await db.execute<Row[]>(
    `SELECT l.location_name, COALESCE((SELECT SUM(m.quantity_change) FROM acct_stock_movements m WHERE m.legal_business_id = l.legal_business_id AND m.location_id = l.id), 0) AS pcs
       FROM acct_inventory_locations l WHERE l.legal_business_id = ? AND l.branch_id = ? AND l.status = 'ACTIVE' ORDER BY l.location_name`,
    [biz, branchId]);

  return {
    card, staff: staffList.map((p) => ({ ...p, day: days.get(p.id) ?? null })), managers: mgr.map((m) => String(m.full_name)),
    recentBills: bills.map((b) => ({ id: Number(b.id), no: String(b.invoice_no), customer: b.customer_name ? String(b.customer_name) : "Walk-in", total: paise(b.grand_total), date: String(b.d) })),
    stockPieces: places.reduce((s, p) => s + Math.max(0, Number(p.pcs)), 0), places: places.map((p) => String(p.location_name)),
  };
}

/** May this login see this person's photo (themselves, staff managers, or anyone working at that person's branch)? */
export async function photoAllowed(user: HomeUser & { role: string }, employeeId: number, canSeeStaff: boolean): Promise<{ key: string | null; ok: boolean }> {
  try {
    const [rows] = await db.execute<Row[]>(`SELECT user_id, division_id, branch_id, photo_key FROM acct_employees WHERE legal_business_id = ? AND id = ?`, [user.legal_business_id, employeeId]);
    const e = rows[0];
    if (!e) return { key: null, ok: false };
    const ok = canSeeStaff || Number(e.user_id) === user.id || (e.branch_id !== null && canUseBranch(user, Number(e.division_id), Number(e.branch_id)));
    return { key: e.photo_key ? String(e.photo_key) : null, ok };
  } catch (e) {
    if (missing(e)) return { key: null, ok: false };
    throw e;
  }
}
