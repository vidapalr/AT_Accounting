/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.10): the entries behind a figure on Budget against actual, moved out of the page so
 * a test can check they add up to the figure. Before: the page read at most 500 entries and added up only those, so
 * a busy month showed a total smaller than the budget page, and a division matched only lines that named the division
 * (a line with just a branch was left out, though the profit report counts it for the branch's division). Now: the
 * total and count come from every entry; the list shows the newest 500 and says how many there are; places follow
 * the profit report's rule (a line's division, or its branch's division); a division's or the group's own entries
 * (not at any branch / not in any division) can be listed too.
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

import { loadStandardCoder } from "@/lib/ledger/account-map";
import { ACCOUNT } from "@/lib/ledger/posting-rules";
import { toPaise } from "@/lib/reports/money";

export type BudgetPlace =
  | { kind: "group" }
  | { kind: "groupOwn" }
  | { kind: "division"; id: number }
  | { kind: "divisionOwn"; id: number }
  | { kind: "branch"; id: number };

export const ENTRY_LIST_LIMIT = 500;

/** The place filter on a line `l` joined to its branch `br` (null when the line has none). */
export function placeSql(p: BudgetPlace): { sql: string; params: number[] } {
  const div = "COALESCE(l.division_id, br.division_id)";
  switch (p.kind) {
    case "group": return { sql: "", params: [] };
    case "groupOwn": return { sql: ` AND ${div} IS NULL`, params: [] };
    case "division": return { sql: ` AND ${div} = ?`, params: [p.id] };
    case "divisionOwn": return { sql: ` AND ${div} = ? AND (l.branch_id IS NULL OR br.division_id IS NULL OR br.division_id <> ?)`, params: [p.id, p.id] };
    case "branch": return { sql: " AND l.branch_id = ?", params: [p.id] };
  }
}

export async function budgetEntries(db: Pool, biz: number, range: { from: string; to: string }, kind: "sales" | "expenses", place: BudgetPlace) {
  const std = await loadStandardCoder(db, biz);
  const [chart] = await db.execute<RowDataPacket[]>(`SELECT account_code FROM acct_chart_of_accounts WHERE legal_business_id = ?`, [biz]);
  const wanted = chart.map((c) => String(c.account_code)).filter((code) => {
    const s = std(code);
    return kind === "sales" ? s === ACCOUNT.SALES || s === ACCOUNT.DELIVERY_INCOME : s.startsWith("6") && s !== ACCOUNT.SETUP_COSTS;
  });
  if (wanted.length === 0) return { rows: [], total: 0n, count: 0 };
  const where = placeSql(place);
  const from = `FROM acct_journal_lines l
       JOIN acct_journal_entries j ON j.id = l.journal_entry_id AND j.legal_business_id = l.legal_business_id
       JOIN acct_chart_of_accounts a ON a.id = l.account_id AND a.legal_business_id = l.legal_business_id
       LEFT JOIN acct_branches br ON br.id = l.branch_id AND br.legal_business_id = l.legal_business_id
      WHERE l.legal_business_id = ? AND j.status = 'POSTED' AND j.entry_date BETWEEN ? AND ?
        AND a.account_code IN (${wanted.map(() => "?").join(",")})${where.sql}`;
  const params = [biz, range.from, range.to, ...wanted, ...where.params];
  const sign = kind === "sales" ? "SUM(l.credit) - SUM(l.debit)" : "SUM(l.debit) - SUM(l.credit)";
  const [sum] = await db.execute<RowDataPacket[]>(
    `SELECT ${sign} AS total, COUNT(DISTINCT j.id, a.account_code) AS n ${from}`, params);
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT j.id, j.journal_no, DATE_FORMAT(j.entry_date, '%Y-%m-%d') AS day, j.description, j.source_type, j.source_id,
            a.account_code, a.account_name, ${sign} AS amount
       ${from}
      GROUP BY j.id, a.account_code, a.account_name
      ORDER BY j.entry_date DESC, j.id DESC LIMIT ${ENTRY_LIST_LIMIT}`, params);
  return {
    rows: rows.map((r) => ({ r, amount: toPaise(r.amount) })),
    total: toPaise(sum[0]?.total ?? 0),
    count: Number(sum[0]?.n ?? 0),
  };
}
