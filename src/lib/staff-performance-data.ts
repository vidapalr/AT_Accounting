import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import {
  awardWinners, branchSales, monthsOf, previousPeriod, scoreStaff,
  type Attendance, type Bill, type Period, type PersonRow, type Return, type Winner,
} from "@/lib/staff-performance";

const paise = (v: unknown) => BigInt(Math.round(Number(v ?? 0) * 100));

/** Posted bills of the period with who sold and helped (drafts, estimates and cancelled bills never count). */
async function loadBills(businessId: number, p: Period): Promise<Bill[]> {
  const select = (helper: string) => `SELECT s.id, s.branch_id, s.customer_id, s.customer_phone, s.sold_by_kind, s.sold_by_employee_id, ${helper} AS helper_id,
         s.grand_total - COALESCE(s.shipping_charge, 0) - COALESCE(s.shipping_cgst, 0) - COALESCE(s.shipping_sgst, 0) - COALESCE(s.shipping_igst, 0)
           - COALESCE((SELECT SUM(d.amount) FROM acct_sales_payments d WHERE d.legal_business_id = s.legal_business_id AND d.sale_id = s.id AND d.status = 'RECORDED' AND d.payment_method = 'DISCOUNT'), 0)
           - COALESCE((SELECT SUM(COALESCE(l.cgst_amount, 0) + COALESCE(l.sgst_amount, 0) + COALESCE(l.igst_amount, 0) + COALESCE(l.cess_amount, 0)) FROM acct_sales_lines l WHERE l.legal_business_id = s.legal_business_id AND l.sale_id = s.id), 0) AS value,
         (SELECT COALESCE(SUM(l.total_cost), 0) FROM acct_sales_lines l WHERE l.legal_business_id = s.legal_business_id AND l.sale_id = s.id) AS cost,
         (SELECT COUNT(*) FROM acct_sales_lines l WHERE l.legal_business_id = s.legal_business_id AND l.sale_id = s.id AND l.total_cost IS NULL) AS cost_missing
    FROM acct_sales_headers s
   WHERE s.legal_business_id = ? AND s.status = 'POSTED' AND s.invoice_date BETWEEN ? AND ?`;
  let rows: RowDataPacket[];
  try {
    [rows] = await db.execute<RowDataPacket[]>(select("s.helper_employee_id"), [businessId, p.from, p.to]);
  } catch (e) {
    if (!isMissingColumn(e)) throw e;
    [rows] = await db.execute<RowDataPacket[]>(select("NULL"), [businessId, p.from, p.to]); // before migration 113
  }
  return rows.map((r) => ({
    saleId: Number(r.id), branchId: Number(r.branch_id),
    customerKey: r.customer_id ? `c${r.customer_id}` : r.customer_phone ? `p${String(r.customer_phone).replace(/\D/g, "").slice(-10)}` : null,
    sellerId: r.sold_by_kind === "STAFF" && r.sold_by_employee_id ? Number(r.sold_by_employee_id) : null,
    helperId: r.helper_id ? Number(r.helper_id) : null,
    valuePaise: paise(r.value), costPaise: paise(r.cost), costMissing: Number(r.cost_missing) > 0,
  }));
}

/** Returns made in the period (value without delivery and GST), with the bills they belong to. */
async function loadReturns(businessId: number, p: Period): Promise<{ returns: Return[]; saleIds: number[] }> {
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT r.sale_id,
            r.refund_value - COALESCE(r.delivery_value, 0) - COALESCE(r.cgst_amount, 0) - COALESCE(r.sgst_amount, 0) - COALESCE(r.igst_amount, 0) AS value,
            (SELECT COALESCE(SUM(rl.total_cost), 0) FROM acct_sales_return_lines rl WHERE rl.legal_business_id = r.legal_business_id AND rl.return_id = r.id) AS cost
       FROM acct_sales_returns r WHERE r.legal_business_id = ? AND r.status = 'POSTED' AND r.return_date BETWEEN ? AND ?`,
    [businessId, p.from, p.to]);
  return { returns: rows.map((r) => ({ saleId: Number(r.sale_id), valuePaise: paise(r.value), costPaise: paise(r.cost) })), saleIds: [...new Set(rows.map((r) => Number(r.sale_id)))] };
}

/** Who sold bills from other periods that had returns in this one. */
async function billsByIds(businessId: number, ids: number[]): Promise<Bill[]> {
  if (ids.length === 0) return [];
  const marks = ids.map(() => "?").join(",");
  let rows: RowDataPacket[];
  try {
    [rows] = await db.execute<RowDataPacket[]>(`SELECT id, branch_id, sold_by_kind, sold_by_employee_id, helper_employee_id AS helper_id FROM acct_sales_headers WHERE legal_business_id = ? AND id IN (${marks})`, [businessId, ...ids]);
  } catch (e) {
    if (!isMissingColumn(e)) throw e;
    [rows] = await db.execute<RowDataPacket[]>(`SELECT id, branch_id, sold_by_kind, sold_by_employee_id, NULL AS helper_id FROM acct_sales_headers WHERE legal_business_id = ? AND id IN (${marks})`, [businessId, ...ids]);
  }
  return rows.map((r) => ({
    saleId: Number(r.id), branchId: Number(r.branch_id), customerKey: null,
    sellerId: r.sold_by_kind === "STAFF" && r.sold_by_employee_id ? Number(r.sold_by_employee_id) : null,
    helperId: r.helper_id ? Number(r.helper_id) : null, valuePaise: 0n, costPaise: 0n, costMissing: false,
  }));
}

/** Pay-slip cost (salary + employer PF/ESI) per person per month; months without a slip use the salary on record. */
async function staffCosts(businessId: number, p: Period, today: string, people: Array<{ id: number; salary: bigint; joined: string | null; left: string | null }>) {
  const months = monthsOf(p);
  const [slips] = await db.execute<RowDataPacket[]>(
    `SELECT employee_id, salary_month, gross, COALESCE(er_epf,0) + COALESCE(er_eps,0) + COALESCE(er_edli,0) + COALESCE(er_pf_admin,0) + COALESCE(er_esi,0) AS employer
       FROM acct_payslips WHERE legal_business_id = ? AND salary_month IN (${months.map(() => "?").join(",")})`,
    [businessId, ...months]).catch((e) => { if (isMissingTable(e)) return [[] as RowDataPacket[]]; throw e; });
  const slip = new Map<string, bigint>();
  for (const s of slips) slip.set(`${s.employee_id}:${s.salary_month}`, paise(s.gross) + paise(s.employer));
  const out = new Map<number, { cost: bigint; estimated: boolean }>();
  for (const person of people) {
    let cost = 0n, estimated = false;
    for (const m of months) {
      const start = `${m}-01`;
      const end = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);
      if (start > today) continue;
      const got = slip.get(`${person.id}:${m}`);
      if (got !== undefined) { cost += got; continue; }
      if ((person.joined && person.joined > end) || (person.left && person.left < start) || person.salary <= 0n) continue;
      // No pay slip yet: the salary on record, the current month only up to today.
      const days = Number(end.slice(8, 10));
      const upTo = today < end ? Number(today.slice(8, 10)) : days;
      cost += (person.salary * BigInt(upTo)) / BigInt(days);
      estimated = true;
    }
    out.set(person.id, { cost, estimated });
  }
  return out;
}

/** Days present, half days, absent, leave and days with attendance kept, per person. */
async function attendanceOf(businessId: number, p: Period, today: string): Promise<Map<number, Attendance>> {
  const to = today < p.to ? today : p.to;
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT employee_id,
            SUM(status = 'PRESENT' OR (status IS NULL AND in_time IS NOT NULL)) AS present, SUM(status = 'HALF_DAY') AS half,
            SUM(status = 'ABSENT') AS absent, SUM(status = 'LEAVE') AS leave_days, COUNT(*) AS recorded
       FROM acct_attendance WHERE legal_business_id = ? AND work_date BETWEEN ? AND ? GROUP BY employee_id`,
    [businessId, p.from, to]).catch((e) => { if (isMissingTable(e)) return [[] as RowDataPacket[]]; throw e; });
  return new Map(rows.map((r) => [Number(r.employee_id), { present: Number(r.present ?? 0), half: Number(r.half ?? 0), absent: Number(r.absent ?? 0), leave: Number(r.leave_days ?? 0), recorded: Number(r.recorded ?? 0) }]));
}

/** Monthly targets added up for the period (null when none was set). */
async function targetsOf(businessId: number, p: Period): Promise<{ ready: boolean; byPerson: Map<number, bigint> }> {
  const months = monthsOf(p);
  try {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT employee_id, SUM(sales_target) AS t FROM acct_staff_targets WHERE legal_business_id = ? AND target_month IN (${months.map(() => "?").join(",")}) GROUP BY employee_id`,
      [businessId, ...months]);
    return { ready: true, byPerson: new Map(rows.map((r) => [Number(r.employee_id), paise(r.t)])) };
  } catch (e) {
    if (isMissingTable(e)) return { ready: false, byPerson: new Map() };
    throw e;
  }
}

/** Branch staff cost: pay-slip expenses booked to each branch (split salaries counted by their shares). */
async function branchStaffCost(businessId: number, p: Period): Promise<Map<number, bigint>> {
  const months = monthsOf(p);
  const out = new Map<number, bigint>();
  const [exp] = await db.execute<RowDataPacket[]>(
    `SELECT x.id, x.branch_id, x.amount FROM acct_expenses x
       JOIN acct_payslips ps ON ps.legal_business_id = x.legal_business_id AND (ps.salary_expense_id = x.id OR ps.employer_expense_id = x.id)
      WHERE x.legal_business_id = ? AND ps.salary_month IN (${months.map(() => "?").join(",")})`,
    [businessId, ...months]).catch((e) => { if (isMissingTable(e) || isMissingColumn(e)) return [[] as RowDataPacket[]]; throw e; });
  if (exp.length === 0) return out;
  const ids = exp.map((x) => Number(x.id));
  const [shares] = await db.execute<RowDataPacket[]>(
    `SELECT expense_id, branch_id, amount FROM acct_expense_shares WHERE legal_business_id = ? AND expense_id IN (${ids.map(() => "?").join(",")})`,
    [businessId, ...ids]).catch((e) => { if (isMissingTable(e)) return [[] as RowDataPacket[]]; throw e; });
  const split = new Set(shares.map((s) => Number(s.expense_id)));
  const add = (branch: unknown, amount: unknown) => { if (branch === null || branch === undefined) return; const b = Number(branch); out.set(b, (out.get(b) ?? 0n) + paise(amount)); };
  for (const s of shares) add(s.branch_id, s.amount);
  for (const x of exp) if (!split.has(Number(x.id))) add(x.branch_id, x.amount);
  return out;
}

export type PerformanceReport = {
  period: Period; people: PersonRow[]; branches: Array<{ id: number; name: string; netSales: bigint; margin: bigint; cost: bigint }>;
  winners: Winner[]; targetsReady: boolean; ownerSales: bigint; daysElapsed: number;
};

/** Everything the Performance and awards screen shows for one period. */
export async function performanceReport(businessId: number, period: Period, today: string): Promise<PerformanceReport> {
  const [emps] = await db.execute<RowDataPacket[]>(
    `SELECT id, full_name, branch_id, status, monthly_salary, DATE_FORMAT(joined_on, '%Y-%m-%d') AS joined, DATE_FORMAT(left_on, '%Y-%m-%d') AS left_on
       FROM acct_employees WHERE legal_business_id = ? ORDER BY full_name`, [businessId])
    .catch(async (e) => {
      if (!isMissingColumn(e)) throw e;
      return db.execute<RowDataPacket[]>(`SELECT id, full_name, branch_id, status, monthly_salary, DATE_FORMAT(joined_on, '%Y-%m-%d') AS joined, NULL AS left_on FROM acct_employees WHERE legal_business_id = ? ORDER BY full_name`, [businessId]);
    });
  const prev = previousPeriod(period);
  const [bills, { returns, saleIds }, prevBills, prevRet] = await Promise.all([loadBills(businessId, period), loadReturns(businessId, period), loadBills(businessId, prev), loadReturns(businessId, prev)]);
  const known = new Map(bills.map((b) => [b.saleId, b]));
  for (const b of await billsByIds(businessId, saleIds.filter((id) => !known.has(id)))) known.set(b.saleId, b);
  const prevKnown = new Map(prevBills.map((b) => [b.saleId, b]));
  for (const b of await billsByIds(businessId, prevRet.saleIds.filter((id) => !prevKnown.has(id)))) prevKnown.set(b.saleId, b);

  const scores = scoreStaff(bills, returns, known);
  const prevScores = scoreStaff(prevBills, prevRet.returns, prevKnown);
  const people = emps.map((e) => ({ id: Number(e.id), salary: paise(e.monthly_salary), joined: e.joined ? String(e.joined) : null, left: e.left_on ? String(e.left_on) : null }));
  const costs = await staffCosts(businessId, period, today, people);
  const attendance = await attendanceOf(businessId, period, today);
  const { ready: targetsReady, byPerson: targets } = await targetsOf(businessId, period);
  const empty = (id: number) => ({ employeeId: id, bills: 0, netSales: 0n, margin: 0n, costMissing: false, customers: 0, repeatCustomers: 0 });

  const rows: PersonRow[] = emps
    .filter((e) => e.status !== "LEFT" || scores.has(Number(e.id)))
    .map((e) => {
      const id = Number(e.id);
      return {
        employeeId: id, name: String(e.full_name), branchId: e.branch_id === null ? null : Number(e.branch_id), active: e.status !== "LEFT",
        score: scores.get(id) ?? empty(id), cost: costs.get(id)?.cost ?? 0n, costEstimated: costs.get(id)?.estimated ?? false,
        target: targets.get(id) ?? null, attendance: attendance.get(id) ?? { present: 0, half: 0, absent: 0, leave: 0, recorded: 0 },
        previousNetSales: prevScores.get(id)?.netSales ?? 0n,
      };
    });

  const [branchRows] = await db.execute<RowDataPacket[]>(`SELECT id, branch_name FROM acct_branches WHERE legal_business_id = ? ORDER BY branch_name`, [businessId]);
  const sales = branchSales(bills, returns, known);
  const bCost = await branchStaffCost(businessId, period);
  const branches = branchRows
    .map((b) => ({ id: Number(b.id), name: String(b.branch_name), netSales: sales.get(Number(b.id))?.netSales ?? 0n, margin: sales.get(Number(b.id))?.margin ?? 0n, cost: bCost.get(Number(b.id)) ?? 0n }))
    .filter((b) => b.netSales !== 0n || b.cost !== 0n);
  const ownerSales = bills.filter((b) => b.sellerId === null).reduce((s, b) => s + b.valuePaise, 0n);
  const end = today < period.to ? today : period.to;
  const daysElapsed = today < period.from ? 0 : Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${period.from}T00:00:00Z`)) / 86400000) + 1;
  return { period, people: rows, branches, winners: awardWinners(rows, branches, daysElapsed), targetsReady, ownerSales, daysElapsed };
}
