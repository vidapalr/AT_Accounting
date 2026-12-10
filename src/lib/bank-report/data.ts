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

/** What the app knows about the business for the written chapters (the report's own figures are added by the page). */
export async function loadBusinessFacts(businessId: number): Promise<{
  legalName: string; legalForm: string | null; startedYear: number | null; booksSince: string | null; gstin: string | null; udyam: string | null;
  owner: string | null; divisions: Array<{ name: string; trade: string | null; branches: Array<{ name: string; city: string | null; openedOn: string | null }> }>;
  staff: number; seats: Array<{ title: string; holder: string | null }>; products: number; customers: number; documents: string[];
}> {
  const safe = async <T,>(fn: () => Promise<T>, fallback: T): Promise<T> => { try { return await fn(); } catch { return fallback; } };
  const [biz] = await db.execute<Row[]>(`SELECT * FROM acct_legal_businesses WHERE id = ?`, [businessId]);
  const b = biz[0] ?? {};
  const [first] = await db.execute<Row[]>(`SELECT DATE_FORMAT(MIN(entry_date), '%d-%m-%Y') AS d FROM acct_journal_entries WHERE legal_business_id = ? AND status = 'POSTED'`, [businessId]);
  const owner = await safe(async () => {
    const [seat] = await db.execute<Row[]>(
      `SELECT e.full_name FROM acct_positions p JOIN acct_employees e ON e.id = p.holder_employee_id AND e.legal_business_id = p.legal_business_id
        WHERE p.legal_business_id = ? AND p.status = 'ACTIVE' AND p.reports_to_position_id IS NULL AND e.status <> 'LEFT' ORDER BY p.sort_order, p.id LIMIT 1`, [businessId]);
    if (seat[0]) return String(seat[0].full_name);
    const [u] = await db.execute<Row[]>(
      `SELECT u.full_name FROM acct_user_access a JOIN acct_app_users u ON u.id = a.user_id WHERE a.legal_business_id = ? AND a.role = 'GROUP_OWNER' ORDER BY u.id LIMIT 1`, [businessId]);
    return u[0] ? String(u[0].full_name) : null;
  }, null);
  const [divs] = await db.execute<Row[]>(`SELECT id, name, trade_type FROM acct_divisions WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY name`, [businessId]).catch(() => [[] as Row[]]);
  const [brs] = await db.execute<Row[]>(
    `SELECT division_id, branch_name, city, DATE_FORMAT(opened_on, '%d-%m-%Y') AS opened FROM acct_branches WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY branch_name`, [businessId]);
  const count = async (sql: string) => safe(async () => { const [r] = await db.execute<Row[]>(sql, [businessId]); return Number(r[0]?.n ?? 0); }, 0);
  const seats = await safe(async () => {
    const [r] = await db.execute<Row[]>(
      `SELECT p.title, CASE WHEN e.status = 'LEFT' THEN NULL ELSE e.full_name END AS holder FROM acct_positions p
         LEFT JOIN acct_employees e ON e.id = p.holder_employee_id AND e.legal_business_id = p.legal_business_id
        WHERE p.legal_business_id = ? AND p.status = 'ACTIVE' ORDER BY p.sort_order, p.id`, [businessId]);
    return r.map((x) => ({ title: String(x.title), holder: x.holder === null ? null : String(x.holder) }));
  }, [] as Array<{ title: string; holder: string | null }>);
  const DOC_WORDS: Record<string, string> = { GST_CERTIFICATE: "GST registration", PAN_DOCUMENT: "PAN", UDYAM_CERTIFICATE: "Udyam (MSME) registration", REGISTRATION_CERTIFICATE: "business registration" };
  const documents = await safe(async () => {
    const [r] = await db.execute<Row[]>(
      `SELECT document_type, document_name FROM acct_business_documents WHERE legal_business_id = ? AND status = 'ACTIVE' AND document_type <> 'AGREEMENT' ORDER BY id`, [businessId]);
    return [...new Set(r.map((x) => DOC_WORDS[String(x.document_type)] ?? String(x.document_name)))];
  }, [] as string[]);
  const text = (v: unknown) => (v === null || v === undefined || String(v).trim() === "" ? null : String(v));
  return {
    legalName: String(b.legal_name ?? b.trading_name ?? ""), legalForm: text(b.legal_form),
    startedYear: b.registration_year ? Number(b.registration_year) : null, booksSince: text(first[0]?.d),
    gstin: text(b.gstin), udyam: text(b.udyam_registration_no), owner,
    divisions: divs.map((d) => ({
      name: String(d.name), trade: text(d.trade_type),
      branches: brs.filter((x) => Number(x.division_id) === Number(d.id)).map((x) => ({ name: String(x.branch_name), city: text(x.city), openedOn: text(x.opened) })),
    })),
    staff: await count(`SELECT COUNT(*) AS n FROM acct_employees WHERE legal_business_id = ? AND status <> 'LEFT'`),
    seats,
    products: await count(`SELECT COUNT(*) AS n FROM acct_products WHERE legal_business_id = ? AND status = 'ACTIVE'`),
    customers: await count(`SELECT COUNT(*) AS n FROM acct_customers WHERE legal_business_id = ?`),
    documents,
  };
}

/** What the books say, for checking the owner's typed facts and the plan (bank report checks, 10 Dec 2026). */
export async function loadBookRefs(businessId: number, actuals: Actuals): Promise<{
  booksStartYear: number | null; averageBillPaise: bigint | null; billCount: number;
  salesPerBranchYear: bigint | null; costsPerBranchMonth: bigint | null; branchesWithSales: number;
}> {
  const [first] = await db.execute<Row[]>(`SELECT YEAR(MIN(entry_date)) AS y FROM acct_journal_entries WHERE legal_business_id = ? AND status = 'POSTED'`, [businessId]);
  const [bills] = await db.execute<Row[]>(
    `SELECT COUNT(*) AS n, CAST(COALESCE(SUM(grand_total), 0) AS CHAR) AS total, COUNT(DISTINCT branch_id) AS branches FROM acct_sales_headers
      WHERE legal_business_id = ? AND status = 'POSTED' AND COALESCE(is_estimate, 0) = 0 AND invoice_date BETWEEN ? AND ?`,
    [businessId, actuals.from, actuals.to]);
  const n = Number(bills[0]?.n ?? 0);
  const total = BigInt(Math.round(Number(bills[0]?.total ?? 0) * 100));
  const branches = Number(bills[0]?.branches ?? 0);
  const months = actuals.months;
  return {
    booksStartYear: first[0]?.y ? Number(first[0].y) : null,
    averageBillPaise: n > 0 ? total / BigInt(n) : null,
    billCount: n,
    salesPerBranchYear: months > 0 && branches > 0 ? (actuals.netSales * 12n) / BigInt(months) / BigInt(branches) : null,
    costsPerBranchMonth: months > 0 && branches > 0 ? actuals.runningExpenses / BigInt(months) / BigInt(branches) : null,
    branchesWithSales: branches,
  };
}
