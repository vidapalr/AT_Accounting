/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, tracker 1.70, review D18 "payroll reads before the company lock" and "statutory dues must
 * reconcile"): paying salaries and paying statutory dues (PF, ESI, PT, TDS), moved out of payroll-actions.ts so they
 * run on a real test database through the same code the screen uses. The rules are unchanged except where marked.
 *
 * Salaries (payPayslipsCore), what changed:
 *  - each person's payment takes the company lock FIRST, before any ordinary read, in the same order as every other
 *    money save (company, then the rows). Before: the payslip, the person, the advance owed and the branch shares were
 *    read first and the company lock came later (inside the drawer check), so under REPEATABLE READ the reads could be
 *    from before a payment that had just finished elsewhere (for example a cash withdrawal from the same drawer).
 *  - each person is still a separate transaction (one failure does not undo the others), and the answer now says
 *    separately who was paid, who was not paid and why, who could not be confirmed, and how many are still unpaid.
 *  - an error that does not say whether a payment was saved (the reply lost) is checked by reading the payslip again
 *    on a fresh connection: PAID with its expense means paid; still a draft means not paid; unreadable means
 *    "could not be confirmed" (never "not paid").
 *
 * Statutory dues (remitStatutoryCore), what changed:
 *  - the company lock first; then every payslip's linked expense must exist in this company, be the right kind
 *    (salary or employer contribution), not be cancelled, and still owe at least the share being paid. Any missing,
 *    cancelled, wrong or other-company expense stops the WHOLE remittance; nothing is marked paid. Before: a payslip
 *    with no linked expense was skipped silently, yet marked remitted and counted in the challan total.
 *  - after saving, the payments are read back: their count, total, account and method must equal the remittance;
 *    otherwise nothing is kept. Liability = payments = cash or bank movement = remittance.
 */
import "server-only";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { ifNotMigrated } from "@/lib/db-errors";
import { QuickExpenseError, recordExpensePayment, recordQuickExpense } from "@/lib/expense-quick";
import { monthCostShares, saveExpenseShares } from "@/lib/staff-posting-data";
import { takeBackAdvance } from "@/lib/staff-advance-recovery";
import { todayInIndia } from "@/lib/format";
import { advanceOwed, rupeesText, toPaise, type EmployeeForPay } from "@/lib/payroll/data";

type Row = RowDataPacket & Record<string, string | number | null>;
type Actor = { id: number; legal_business_id: number };

/** Last day of a YYYY-MM month, YYYY-MM-DD. */
export const monthEnd = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);
export const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

/** The company lock: the first statement of every money save, so all of them wait in one order. */
async function lockCompany(conn: Pick<PoolConnection, "execute">, businessId: number): Promise<void> {
  const [r] = await conn.execute<RowDataPacket[]>(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
  if (r.length !== 1) throw new QuickExpenseError("company not found");
}

export type PayInput = { month: string; ids: number[]; kind: "CASH" | "BANK" | "INVESTOR"; accountId: number; how: string };
/** paid: names paid; notPaid: "name: why"; unconfirmed: payslips whose outcome could not be read; stillUnpaid: drafts left. */
export type PayResult = { paid: string[]; notPaid: string[]; unconfirmed: string[]; stillUnpaid: number | null };

export async function payPayslipsCore(pool: Pool, user: Actor, i: PayInput): Promise<PayResult> {
  const biz = user.legal_business_id;
  const month = i.month;
  const earnedOn = monthEnd(month);
  const out: PayResult = { paid: [], notPaid: [], unconfirmed: [], stillUnpaid: null };

  for (const id of i.ids) {
    let conn: PoolConnection | null = null;
    let name = `payslip ${id}`;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();
      // Review D18: the company lock is the first statement, before any read (see the header).
      await lockCompany(conn, biz);
      const [ps] = await conn.query<Row[]>(
        `SELECT * FROM acct_payslips WHERE legal_business_id = ? AND id = ? AND salary_month = ? FOR UPDATE`,
        [biz, id, month]
      );
      const p = ps[0];
      if (!p) throw new QuickExpenseError("not found for this month");
      if (p.status !== "DRAFT") throw new QuickExpenseError("already paid");
      const [emps] = await conn.query<Row[]>(`SELECT * FROM acct_employees WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [biz, Number(p.employee_id)]);
      const e = emps[0] as EmployeeForPay | undefined;
      if (!e) throw new QuickExpenseError("person not found");
      name = String(e.full_name);
      // The month is checked again and held inside each person's payment (review D1-02): closing the month waits
      // for this payment, and a payment after the close sees it closed. Only "periods table not there yet" passes.
      const held: Row[] = await ifNotMigrated(async () => (await conn!.query<Row[]>(
        `SELECT status FROM acct_accounting_periods WHERE legal_business_id = ? AND ? BETWEEN start_date AND end_date FOR UPDATE`,
        [biz, earnedOn]
      ))[0], () => [] as Row[]);
      if (held[0] && held[0].status !== "OPEN") throw new QuickExpenseError(`${monthLabel(month)} was closed in the books while salaries were being paid`);
      const [old] = await conn.query<Row[]>(`SELECT id FROM acct_salary_payments WHERE legal_business_id = ? AND employee_id = ? AND salary_month = ? FOR UPDATE`, [biz, Number(e.id), month]);
      if (old.length) throw new QuickExpenseError("already paid for this month");

      // Pay exactly what was checked on the draft (its saved amounts), never a figure worked out again now.
      // Only the advance is checked again, because it may have been taken back elsewhere since.
      const P = (k: string) => toPaise(p[k] ?? 0);
      const slip = {
        gross: P("gross"), net: P("net_pay"),
        employee: { pf: P("emp_pf"), esi: P("emp_esi"), pt: P("emp_pt"), tds: P("emp_tds"), advance: P("advance_deducted") },
        employerCost: P("er_epf") + P("er_eps") + P("er_edli") + P("er_pf_admin") + P("er_esi"),
      };
      if (slip.employee.advance > (await advanceOwed(conn, biz, Number(e.id))))
        throw new QuickExpenseError("the advance to take back is more than is still owed. Correct it on the draft, then pay");
      if (slip.gross <= 0n) throw new QuickExpenseError("no salary for this month (0 days)");
      // Owner decision D1: the month's cost is split by the days worked at each branch (postings and shift moves).
      const who = { id: Number(e.id), divisionId: e.division_id === null ? null : Number(e.division_id), branchId: e.branch_id === null ? null : Number(e.branch_id) };
      const salaryParts = await monthCostShares(conn, biz, who, month, slip.gross);
      const division = salaryParts[0].divisionId;
      const branch = salaryParts[0].branchId;
      const today = todayInIndia();
      const pay = { source: i.kind === "CASH" ? "BUSINESS_CASH" as const : i.kind === "INVESTOR" ? "INVESTOR_BANK" as const : "BUSINESS_BANK" as const, accountId: i.accountId, method: i.how as "CASH" | "UPI" | "BANK_TRANSFER" | "CHEQUE", anyDrawer: true };

      const salary = await recordQuickExpense(conn, {
        businessId: biz, userId: user.id, date: earnedOn, paidOn: today, category: "SALARY",
        description: `Salary ${monthLabel(month)}: ${e.full_name}`, payee: String(e.full_name),
        amount: rupeesText(slip.gross), payAmount: rupeesText(slip.net),
        remarks: `Net ${rupeesText(slip.net)}; PF ${rupeesText(slip.employee.pf)}, ESI ${rupeesText(slip.employee.esi)}, PT ${rupeesText(slip.employee.pt)}, TDS ${rupeesText(slip.employee.tds)} owing to government`,
        divisionId: division, branchId: branch, pay,
      });
      await saveExpenseShares(conn, biz, salary.id, salaryParts);
      await takeBackAdvance(conn, { businessId: biz, employeeId: Number(e.id), expenseId: salary.id, divisionId: division, amount: slip.employee.advance, date: today, userId: user.id });

      let employerExpenseId: number | null = null;
      if (slip.employerCost > 0n) {
        const er = await recordQuickExpense(conn, {
          businessId: biz, userId: user.id, date: earnedOn, paidOn: today, category: "EMPLOYER_CONTRIBUTION",
          description: `Employer PF and ESI ${monthLabel(month)}: ${e.full_name}`, payee: "Government (PF / ESI)",
          amount: rupeesText(slip.employerCost), payAmount: "0",
          divisionId: division, branchId: branch, pay,
        });
        employerExpenseId = er.id;
        await saveExpenseShares(conn, biz, er.id, await monthCostShares(conn, biz, who, month, slip.employerCost));
      }

      await conn.query(
        `INSERT INTO acct_salary_payments (legal_business_id, employee_id, salary_month, amount, advance_deducted, note, expense_id, paid_on, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [biz, Number(e.id), month, rupeesText(slip.gross), rupeesText(slip.employee.advance), "Paid through Payroll", salary.id, today, user.id]
      );
      const [upd] = await conn.query<ResultSetHeader>(
        `UPDATE acct_payslips SET status = 'PAID', salary_expense_id = ?, employer_expense_id = ?, paid_on = ?
          WHERE id = ? AND legal_business_id = ? AND status = 'DRAFT'`,
        [salary.id, employerExpenseId, today, id, biz]
      );
      if (upd.affectedRows !== 1) throw new QuickExpenseError("its payslip changed while it was being paid");
      await conn.query(
        `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
         VALUES (?, ?, 'PAYROLL_PAID', 'PAYSLIP', ?, ?)`,
        [biz, user.id, id, JSON.stringify({ month, gross: rupeesText(slip.gross), net: rupeesText(slip.net), expense: salary.expenseNo })]
      );
      await conn.commit();
      out.paid.push(name);
    } catch (error) {
      await conn?.rollback().catch(() => {});
      if (error instanceof QuickExpenseError) { out.notPaid.push(`${name}: ${error.message}`); continue; }
      console.error("Payroll payment failed:", error);
      // Review D18: an unclear error is checked by reading the payslip again (a lost reply may hide a saved payment).
      const after = await payslipAfterError(pool, biz, id);
      if (after === "PAID") out.paid.push(`${name} (confirmed after a connection problem)`);
      else if (after === "DRAFT") {
        const why = error && typeof error === "object" ? String((error as { sqlMessage?: string; message?: string }).sqlMessage ?? (error as Error).message ?? "").slice(0, 120) : "";
        out.notPaid.push(`${name}: could not be saved${why ? ` (${why})` : ""}`);
      } else out.unconfirmed.push(name);
    } finally {
      conn?.release();
    }
  }
  try {
    const [left] = await pool.query<Row[]>(`SELECT COUNT(*) AS n FROM acct_payslips WHERE legal_business_id = ? AND salary_month = ? AND status = 'DRAFT'`, [biz, month]);
    out.stillUnpaid = Number(left[0]?.n ?? 0);
  } catch {
    out.stillUnpaid = null; // shown as "could not be counted", never as 0
  }
  return out;
}

/** The payslip's status read again after an unclear error: PAID (with its expense), DRAFT, or null when unreadable. */
async function payslipAfterError(pool: Pool, biz: number, id: number): Promise<"PAID" | "DRAFT" | null> {
  try {
    const [r] = await pool.query<Row[]>(`SELECT status, salary_expense_id FROM acct_payslips WHERE legal_business_id = ? AND id = ?`, [biz, id]);
    if (!r[0]) return null;
    if (r[0].status === "PAID" && r[0].salary_expense_id) return "PAID";
    if (r[0].status === "DRAFT") return "DRAFT";
    return null;
  } catch {
    return null;
  }
}

/** The words for the screen: paid, not paid, not confirmed and still unpaid, each separately. */
export function payResultWords(r: PayResult): { ok: boolean; text: string } {
  const parts = [r.paid.length ? `Paid: ${r.paid.join(", ")}.` : "Nobody was paid."];
  if (r.notPaid.length) parts.push(`Not paid: ${r.notPaid.join("; ")}.`);
  if (r.unconfirmed.length) parts.push(`Could not be confirmed (do not pay again; open this month again in a minute): ${r.unconfirmed.join(", ")}.`);
  parts.push(r.stillUnpaid === null ? "The people still to be paid could not be counted." : `Still to be paid this month: ${r.stillUnpaid}.`);
  return { ok: r.notPaid.length === 0 && r.unconfirmed.length === 0, text: parts.join(" ") };
}

export type RemitInput = { month: string; statute: "PF" | "ESI" | "PT" | "TDS"; challan: string; paidOn: string; kind: "CASH" | "BANK"; accountId: number; how: string };

export async function remitStatutoryCore(pool: Pool, user: Actor, i: RemitInput): Promise<{ ok: true; total: string; remittanceId: number } | { ok: false; message: string }> {
  const biz = user.legal_business_id;
  const { month, statute, challan, paidOn, kind, how } = i;
  const col = statute.toLowerCase() + "_remittance_id";
  const parts: Record<string, [string, string]> = {
    PF: ["emp_pf", "er_epf + er_eps + er_edli + er_pf_admin"],
    ESI: ["emp_esi", "er_esi"],
    PT: ["emp_pt", "0"],
    TDS: ["emp_tds", "0"],
  };
  const [empCol, erExpr] = parts[statute];

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await lockCompany(conn, biz); // review D18: the company lock first
    const [slips] = await conn.query<Row[]>(
      `SELECT p.id, p.salary_expense_id, p.employer_expense_id, ${empCol} AS emp, (${erExpr}) AS er,
              e.division_id, e.full_name
         FROM acct_payslips p JOIN acct_employees e ON e.id = p.employee_id AND e.legal_business_id = p.legal_business_id
        WHERE p.legal_business_id = ? AND p.salary_month = ? AND p.status = 'PAID' AND p.${col} IS NULL
          AND (${empCol} > 0 OR (${erExpr}) > 0)
        FOR UPDATE`,
      [biz, month]
    );
    if (slips.length === 0) throw new QuickExpenseError(`Nothing is owing for ${statute} for this month.`);

    // Review D18: every share must have a sound expense to pay against, or the whole remittance stops.
    type Part = { slip: number; expenseId: number; amount: bigint; division: number | null };
    const toPay: Part[] = [];
    const owingLeft = new Map<number, bigint>();
    const expenseOk = async (expenseId: number | null, category: string, share: bigint, who: string): Promise<number> => {
      if (!expenseId) throw new QuickExpenseError(`${who}: the ${category === "SALARY" ? "salary" : "employer contribution"} expense this ${statute} belongs to is missing. Nothing was recorded as paid; check the payslip.`);
      if (!owingLeft.has(expenseId)) {
        const [ex] = await conn.query<Row[]>(
          `SELECT x.legal_business_id, x.status, x.category, x.amount, x.expense_no,
                  (SELECT COALESCE(SUM(y.amount), 0) FROM acct_expense_payments y WHERE y.expense_id = x.id AND y.legal_business_id = x.legal_business_id AND y.status <> 'VOID') AS paid
             FROM acct_expenses x WHERE x.id = ? FOR UPDATE`, [expenseId]);
        const x = ex[0];
        if (!x || Number(x.legal_business_id) !== biz) throw new QuickExpenseError(`${who}: the expense this ${statute} belongs to is not in this company's books. Nothing was recorded as paid.`);
        if (x.status === "VOID") throw new QuickExpenseError(`${who}: the expense ${x.expense_no} this ${statute} belongs to was cancelled. Nothing was recorded as paid.`);
        if (String(x.category) !== category) throw new QuickExpenseError(`${who}: the expense ${x.expense_no} is not a ${category === "SALARY" ? "salary" : "employer contribution"} expense. Nothing was recorded as paid.`);
        owingLeft.set(expenseId, toPaise(x.amount) - toPaise(x.paid));
      }
      const left = owingLeft.get(expenseId)!;
      if (share > left) throw new QuickExpenseError(`${who}: less is still owing on the expense than this ${statute} share (it may have been paid already). Nothing was recorded as paid.`);
      owingLeft.set(expenseId, left - share);
      return expenseId;
    };
    for (const s of slips) {
      const division = s.division_id === null ? null : Number(s.division_id);
      const who = String(s.full_name);
      const emp = toPaise(s.emp), er = toPaise(s.er);
      if (emp > 0n) toPay.push({ slip: Number(s.id), division, amount: emp, expenseId: await expenseOk(s.salary_expense_id === null ? null : Number(s.salary_expense_id), "SALARY", emp, who) });
      if (er > 0n) toPay.push({ slip: Number(s.id), division, amount: er, expenseId: await expenseOk(s.employer_expense_id === null ? null : Number(s.employer_expense_id), "EMPLOYER_CONTRIBUTION", er, who) });
    }
    const total = toPay.reduce((t, x) => t + x.amount, 0n);
    const [rem] = await conn.query<ResultSetHeader>(
      `INSERT INTO acct_statutory_remittances (legal_business_id, statute, salary_month, paid_on, amount, challan_no, bank_account_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [biz, statute, month, paidOn, rupeesText(total), challan || null, kind === "BANK" ? i.accountId : null, user.id]
    );
    const common = {
      businessId: biz, date: paidOn, method: how, source: kind === "CASH" ? "BUSINESS_CASH" as const : "BUSINESS_BANK" as const,
      bankId: kind === "BANK" ? i.accountId : null, cashId: kind === "CASH" ? i.accountId : null,
      reference: challan || `${statute} ${month}`, remarks: `${statute} for ${month} paid to government`, userId: user.id,
    };
    const paymentIds: number[] = [];
    for (const x of toPay) paymentIds.push(await recordExpensePayment(conn, { ...common, divisionId: x.division, expenseId: x.expenseId, amount: rupeesText(x.amount) }));
    for (const s of slips) {
      const [u] = await conn.query<ResultSetHeader>(`UPDATE acct_payslips SET ${col} = ? WHERE id = ? AND legal_business_id = ? AND ${col} IS NULL`, [rem.insertId, Number(s.id), biz]);
      if (u.affectedRows !== 1) throw new QuickExpenseError("A payslip changed while this was being recorded. Nothing was recorded as paid; try again.");
    }
    // Review D18: liability = payments = cash or bank movement = remittance, read back before it is kept.
    const [back] = await conn.query<Row[]>(
      `SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total,
              SUM(bank_account_id <=> ? AND cash_account_id <=> ? AND payment_method = ? AND legal_business_id = ? AND status = 'RECORDED') AS right_way
         FROM acct_expense_payments WHERE id IN (${paymentIds.map(() => "?").join(",") || "NULL"})`,
      [common.bankId, common.cashId, how, biz, ...paymentIds]);
    const [remBack] = await conn.query<Row[]>(`SELECT amount FROM acct_statutory_remittances WHERE id = ? AND legal_business_id = ?`, [rem.insertId, biz]);
    const b = back[0];
    if (Number(b.n) !== toPay.length || toPaise(b.total) !== total || Number(b.right_way) !== toPay.length || !remBack[0] || toPaise(remBack[0].amount) !== total) {
      throw new QuickExpenseError("The payments did not add up to the remittance when read back. Nothing was recorded as paid.");
    }
    await conn.query(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
       VALUES (?, ?, 'STATUTORY_PAID', 'REMITTANCE', ?, ?)`,
      [biz, user.id, rem.insertId, JSON.stringify({ statute, month, amount: rupeesText(total), challan, payments: paymentIds })]
    );
    await conn.commit();
    return { ok: true, total: rupeesText(total), remittanceId: rem.insertId };
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error instanceof QuickExpenseError) return { ok: false, message: error.message };
    throw error;
  } finally {
    conn.release();
  }
}
