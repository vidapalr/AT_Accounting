import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { loadStandardCoder } from "@/lib/ledger/account-map";
import { ACCOUNT } from "@/lib/ledger/posting-rules";
import { SETUP_ACCOUNT } from "@/lib/reports/profit-levels";
import { addDays, toPaise } from "@/lib/reports/money";
import type { Actuals } from "./engine";

type Row = RowDataPacket & Record<string, string | number | null>;

/** Whole months between two dates (at least 1 when there is any trading), at most 12. */
export function monthsBetween(from: string, to: string): number {
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  if (!Number.isFinite(days) || days <= 0) return 0;
  return Math.max(1, Math.min(12, Math.round(days / 30.44)));
}

/**
 * The actual figures for the bank report, from posted entries only: the last 12 months up to `to`
 * (or since the first entry, when the books are younger), and the position on `to`.
 */
export async function loadActuals(businessId: number, to: string): Promise<Actuals> {
  const std = await loadStandardCoder(db, businessId);
  const [first] = await db.execute<Row[]>(
    `SELECT DATE_FORMAT(MIN(entry_date), '%Y-%m-%d') AS d FROM acct_journal_entries WHERE legal_business_id = ? AND status = 'POSTED' AND entry_date <= ?`,
    [businessId, to]
  );
  const yearAgo = addDays(to, -364);
  const firstDate = first[0]?.d ? String(first[0].d) : null;
  const from = firstDate && firstDate > yearAgo ? firstDate : yearAgo;

  const [lines] = await db.execute<Row[]>(
    `SELECT a.account_code,
            SUM(CASE WHEN j.entry_date >= ? THEN l.debit ELSE 0 END) AS pd,
            SUM(CASE WHEN j.entry_date >= ? THEN l.credit ELSE 0 END) AS pc,
            SUM(l.debit) AS td, SUM(l.credit) AS tc
       FROM acct_journal_lines l
       JOIN acct_journal_entries j ON j.id = l.journal_entry_id AND j.legal_business_id = l.legal_business_id
       JOIN acct_chart_of_accounts a ON a.id = l.account_id AND a.legal_business_id = l.legal_business_id
      WHERE l.legal_business_id = ? AND j.status = 'POSTED' AND j.entry_date <= ?
      GROUP BY a.account_code`,
    [from, from, businessId, to]
  );

  const a: Actuals = {
    months: 0, from, to,
    netSales: 0n, costOfGoods: 0n, runningExpenses: 0n, depreciation: 0n, interest: 0n,
    cashBank: 0n, receivables: 0n, inventory: 0n, otherCurrentAssets: 0n, fixedAssetsNet: 0n, otherAssets: 0n,
    payables: 0n, otherCurrentLiabilities: 0n, loans: 0n,
  };
  for (const r of lines) {
    const code = std(String(r.account_code));
    const periodDebit = toPaise(r.pd) - toPaise(r.pc);
    const balance = toPaise(r.td) - toPaise(r.tc);
    if (code.startsWith("4")) a.netSales -= periodDebit;
    else if (code.startsWith("5")) a.costOfGoods += periodDebit;
    else if (code === ACCOUNT.DEPRECIATION) a.depreciation += periodDebit;
    else if (code === ACCOUNT.INVESTOR_RETURN_COST) a.interest += periodDebit;
    else if (code === SETUP_ACCOUNT) { /* one-off set-up costs are not a yearly running cost */ }
    else if (code.startsWith("6")) a.runningExpenses += periodDebit;
    else if (code.startsWith("10")) a.cashBank += balance;
    else if (code === ACCOUNT.RECEIVABLES) a.receivables += balance;
    else if (code === ACCOUNT.INVENTORY) a.inventory += balance;
    else if (code.startsWith("15")) a.fixedAssetsNet += balance;
    else if (code === ACCOUNT.DEPOSITS || code === ACCOUNT.SETUP_ASSET) a.otherAssets += balance;
    else if (code.startsWith("1")) a.otherCurrentAssets += balance;
    else if (code === ACCOUNT.PAYABLES) a.payables -= balance;
    else if (code.startsWith("21")) a.loans -= balance;
    else if (code.startsWith("2")) a.otherCurrentLiabilities -= balance;
    // 3xxx (capital) is left out: net worth is what the business owns less what it owes, so it always balances.
  }
  a.months = a.netSales > 0n || a.runningExpenses > 0n ? monthsBetween(from, to) : 0;
  return a;
}
