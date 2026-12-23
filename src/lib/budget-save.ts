/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.10): saving a month's budgets, moved out of the action so the database test runs the
 * same routine. Branch budgets as before (acct_budgets); a division's own and the group's own budget (file 154,
 * acct_place_budgets) in the same all-or-nothing step, with one history row. Before file 154 the own budgets are
 * refused with the reason and nothing is saved (never branch budgets saved and own budgets silently dropped).
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

import { audit } from "@/lib/audit";
import { isMissingTable } from "@/lib/db-errors";
import { rupeesToPaise, type Budget } from "@/lib/budget-math";

export type BudgetForm = (key: string) => string;
export type SaveResult = { ok: true } | { ok: false; reason: "invalid" | "needs154" };

/** Own budgets: Map key "DIVISION:<id>" or "GROUP:0"; null when file 154 has not been run. */
export async function loadPlaceBudgets(db: Pool, biz: number, month: string): Promise<Map<string, Budget> | null> {
  try {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT budget_level, division_id, sales_target, expense_limit FROM acct_place_budgets WHERE legal_business_id = ? AND month = ?`, [biz, month]);
    return new Map(rows.map((r) => [`${r.budget_level}:${Number(r.division_id)}`, { sales: BigInt(String(r.sales_target)), expenses: BigInt(String(r.expense_limit)) }]));
  } catch (e) {
    if (isMissingTable(e)) return null;
    throw e;
  }
}

export async function saveBudgets(db: Pool, biz: number, userId: number, month: string, form: BudgetForm): Promise<SaveResult> {
  const [branches] = await db.execute<RowDataPacket[]>(`SELECT id FROM acct_branches WHERE legal_business_id = ?`, [biz]);
  const [divisions] = await db.execute<RowDataPacket[]>(`SELECT id FROM acct_divisions WHERE legal_business_id = ?`, [biz]);
  const read = (prefix: string, id: number | string) => ({ sales: rupeesToPaise(form(`sales_${prefix}${id}`)), exp: rupeesToPaise(form(`exp_${prefix}${id}`)) });
  const branchRows: Array<[number, bigint, bigint]> = [];
  for (const b of branches) {
    const v = read("", Number(b.id));
    if (v.sales === null || v.exp === null) return { ok: false, reason: "invalid" };
    branchRows.push([Number(b.id), v.sales, v.exp]);
  }
  // Own budgets are saved only when their boxes were on the form (the form shows them once file 154 is run).
  const placeRows: Array<["DIVISION" | "GROUP", number, bigint, bigint]> = [];
  const hasOwn = form("own_budgets") === "1";
  if (hasOwn) {
    for (const d of divisions) {
      const v = read("div", Number(d.id));
      if (v.sales === null || v.exp === null) return { ok: false, reason: "invalid" };
      placeRows.push(["DIVISION", Number(d.id), v.sales, v.exp]);
    }
    const g = read("group", "");
    if (g.sales === null || g.exp === null) return { ok: false, reason: "invalid" };
    placeRows.push(["GROUP", 0, g.sales, g.exp]);
  }
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    for (const [id, sales, exp] of branchRows) {
      await conn.execute(
        `INSERT INTO acct_budgets (legal_business_id, month, branch_id, sales_target, expense_limit, updated_by)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE sales_target = VALUES(sales_target), expense_limit = VALUES(expense_limit), updated_by = VALUES(updated_by)`,
        [biz, month, id, sales.toString(), exp.toString(), userId]);
    }
    for (const [level, id, sales, exp] of placeRows) {
      await conn.execute(
        `INSERT INTO acct_place_budgets (legal_business_id, month, budget_level, division_id, sales_target, expense_limit, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE sales_target = VALUES(sales_target), expense_limit = VALUES(expense_limit), updated_by = VALUES(updated_by)`,
        [biz, month, level, id, sales.toString(), exp.toString(), userId]);
    }
    await audit(conn, { businessId: biz, userId, action: "BUDGETS_SAVED", subject: "BUSINESS", subjectId: biz,
      details: { month, branches: branchRows.map(([id, s, e]) => ({ branch: id, sales: s, spending: e })),
        own: placeRows.map(([level, id, s, e]) => ({ level, division: id, sales: s, spending: e })) } });
    await conn.commit();
    return { ok: true };
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    if (isMissingTable(e)) return { ok: false, reason: "needs154" };
    throw e;
  } finally {
    conn.release();
  }
}
