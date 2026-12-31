/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.10): saving a month's budgets, moved out of the action so the database test runs the
 * same routine. Branch budgets as before (acct_budgets); a division's own and the group's own budget (file 154,
 * acct_place_budgets) in the same all-or-nothing step, with one history row. Before file 154 the own budgets are
 * refused with the reason and nothing is saved (never branch budgets saved and own budgets silently dropped).
 */
import "server-only";
import { createHash } from "node:crypto";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { audit } from "@/lib/audit";
import { isMissingTable } from "@/lib/db-errors";
import { rupeesToPaise, type Budget } from "@/lib/budget-math";

/** A box's value, or null when the box was not on the form at all (31 Dec 2026, D35-05). */
export type BudgetForm = (key: string) => string | null;
export type SaveResult = { ok: true } | { ok: false; reason: "invalid" | "needs154" | "changed" };

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (31 Dec 2026, review D35-05): the version of a month's budgets as the form shows them: the branches and
 * divisions there are, and every saved branch, division and group budget of that month. The page puts it in the form;
 * saving compares it with the version read again under the company lock. Any change in between (a budget saved by
 * someone else, a branch or division added) gives a different version, and the old form is refused.
 */
export async function budgetVersion(db: Pick<Pool | PoolConnection, "execute">, biz: number, month: string): Promise<string> {
  const [branches] = await db.execute<RowDataPacket[]>(`SELECT id FROM acct_branches WHERE legal_business_id = ? ORDER BY id`, [biz]);
  const [divisions] = await db.execute<RowDataPacket[]>(`SELECT id FROM acct_divisions WHERE legal_business_id = ? ORDER BY id`, [biz]);
  const [budgets] = await db.execute<RowDataPacket[]>(
    `SELECT branch_id, sales_target, expense_limit FROM acct_budgets WHERE legal_business_id = ? AND month = ? ORDER BY branch_id`, [biz, month]);
  let place: RowDataPacket[] = [];
  try {
    [place] = await db.execute<RowDataPacket[]>(
      `SELECT budget_level, division_id, sales_target, expense_limit FROM acct_place_budgets WHERE legal_business_id = ? AND month = ? ORDER BY budget_level, division_id`, [biz, month]);
  } catch (e) {
    if (!isMissingTable(e)) throw e;
  }
  const text = [
    `b:${branches.map((r) => r.id).join(",")}`, `d:${divisions.map((r) => r.id).join(",")}`,
    ...budgets.map((r) => `B${r.branch_id}:${String(r.sales_target)}:${String(r.expense_limit)}`),
    ...place.map((r) => `${r.budget_level}${r.division_id}:${String(r.sales_target)}:${String(r.expense_limit)}`),
  ].join("|");
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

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

/*
 * Author: Ravi Shanker Vidapalapati
 * Change (31 Dec 2026, review D35-05 "missing fields in a stale budget form become zero"): an old form never
 * overwrites a newer budget.
 * Before: the branches and divisions were read before the transaction and a box missing from the form was read as ""
 * and saved as 0, so a form opened before a division was added (or before another owner saved) wrote zero over that
 * budget. Now: the company is locked, the month's budgets are read again and their version must equal the one the
 * form was opened with (else "changed": nothing is saved and the person opens the page again); a box missing from the
 * form also gives "changed". A box left empty still means "no budget" (0), as the page shows it.
 */
export async function saveBudgets(db: Pool, biz: number, userId: number, month: string, form: BudgetForm, seenVersion: string | null): Promise<SaveResult> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [biz]);
    if (!seenVersion || (await budgetVersion(conn, biz, month)) !== seenVersion) {
      await conn.rollback();
      return { ok: false, reason: "changed" };
    }
    const [branches] = await conn.execute<RowDataPacket[]>(`SELECT id FROM acct_branches WHERE legal_business_id = ?`, [biz]);
    const [divisions] = await conn.execute<RowDataPacket[]>(`SELECT id FROM acct_divisions WHERE legal_business_id = ?`, [biz]);
    const read = (prefix: string, id: number | string) => {
      const s = form(`sales_${prefix}${id}`), e = form(`exp_${prefix}${id}`);
      return s === null || e === null ? null : { sales: rupeesToPaise(s), exp: rupeesToPaise(e) };
    };
    const branchRows: Array<[number, bigint, bigint]> = [];
    const placeRows: Array<["DIVISION" | "GROUP", number, bigint, bigint]> = [];
    const take = (v: ReturnType<typeof read>): { sales: bigint; exp: bigint } | "changed" | "invalid" =>
      v === null ? "changed" : v.sales === null || v.exp === null ? "invalid" : { sales: v.sales, exp: v.exp };
    const problem = (x: unknown): x is "changed" | "invalid" => x === "changed" || x === "invalid";
    for (const b of branches) {
      const v = take(read("", Number(b.id)));
      if (problem(v)) { await conn.rollback(); return { ok: false, reason: v }; }
      branchRows.push([Number(b.id), v.sales, v.exp]);
    }
    // Own budgets are saved only when their boxes were on the form (the form shows them once file 154 is run).
    if (form("own_budgets") === "1") {
      for (const d of divisions) {
        const v = take(read("div", Number(d.id)));
        if (problem(v)) { await conn.rollback(); return { ok: false, reason: v }; }
        placeRows.push(["DIVISION", Number(d.id), v.sales, v.exp]);
      }
      const g = take(read("group", ""));
      if (problem(g)) { await conn.rollback(); return { ok: false, reason: g }; }
      placeRows.push(["GROUP", 0, g.sales, g.exp]);
    }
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
