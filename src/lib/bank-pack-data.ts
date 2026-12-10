import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { getBalanceReport, getProfitReport } from "@/lib/reports/report-data";
import { ACCOUNT } from "@/lib/ledger/posting-rules";
import { monthRange, previousMonth, unpaidOlderThan, type MonthFigures } from "@/lib/bank-pack-core";

type Row = RowDataPacket & Record<string, string | number | null>;

const paise = (v: unknown) => BigInt(Math.round(Number(v ?? 0) * 100));

/** Stock at cost for the whole company at the end of a day, from the stock records (book weighted average). */
async function stockAt(businessId: number, day: string): Promise<{ value: bigint; minusItems: number }> {
  const [rows] = await db.execute<Row[]>(
    `SELECT m.variant_id, SUM(m.quantity_change) AS qty,
            SUM(CASE WHEN m.quantity_change > 0 THEN COALESCE(m.total_cost, 0) ELSE -COALESCE(m.total_cost, 0) END) AS cost
       FROM acct_stock_movements m
      WHERE m.legal_business_id = ? AND m.movement_date <= ?
      GROUP BY m.variant_id`,
    [businessId, day]
  );
  let value = 0n;
  let minusItems = 0;
  for (const r of rows) {
    // Whole company: transfers between places cancel out, so one line per item.
    if (Number(r.qty) < 0) { minusItems += 1; continue; }
    value += paise(r.cost);
  }
  return { value, minusItems };
}

/** Customers' unpaid bills older than `days` at the end of `day` (payments up to that day, oldest bills first). */
async function oldDebts(businessId: number, day: string, days: number): Promise<bigint> {
  if (days <= 0) return 0n;
  const [sales] = await db.execute<Row[]>(
    `SELECT s.customer_id, DATE_FORMAT(s.invoice_date, '%Y-%m-%d') AS d, ROUND(s.grand_total * 100) AS total_paise
       FROM acct_sales_headers s
      WHERE s.legal_business_id = ? AND s.status = 'POSTED' AND s.customer_id IS NOT NULL
        AND COALESCE(s.is_estimate, 0) = 0 AND s.invoice_date <= ?`,
    [businessId, day]
  );
  const [paid] = await db.execute<Row[]>(
    `SELECT s.customer_id, SUM(ROUND(p.amount * 100)) AS paid_paise
       FROM acct_sales_payments p JOIN acct_sales_headers s ON s.id = p.sale_id AND s.legal_business_id = p.legal_business_id
      WHERE p.legal_business_id = ? AND p.status = 'RECORDED' AND p.payment_date <= ? AND s.customer_id IS NOT NULL
      GROUP BY s.customer_id`,
    [businessId, day]
  );
  const paidBy = new Map(paid.map((r) => [Number(r.customer_id), BigInt(Math.round(Number(r.paid_paise ?? 0)))]));
  const bills = new Map<number, { date: string; amount: bigint }[]>();
  for (const s of sales) {
    const list = bills.get(Number(s.customer_id)) ?? [];
    list.push({ date: String(s.d), amount: BigInt(Math.round(Number(s.total_paise ?? 0))) });
    bills.set(Number(s.customer_id), list);
  }
  let old = 0n;
  for (const [customer, list] of bills) old += unpaidOlderThan(list, paidBy.get(customer) ?? 0n, day, days);
  return old;
}

/** Everything the monthly bank pack needs for one month, whole company. `today` caps a month not yet over. */
export async function loadMonthFigures(businessId: number, month: string, today: string, debtorDays: number): Promise<MonthFigures | null> {
  const range = monthRange(month);
  if (!range) return null;
  const partial = range.to >= today && range.from <= today;
  const to = partial ? today : range.to;
  const prevEnd = monthRange(previousMonth(month))!.to;

  const profit = (await getProfitReport(db, businessId, range.from, to)).find((s) => s.scope === "GROUP")?.figures;
  const balance = await getBalanceReport(db, businessId, to);
  const bal = (std: string) => balance.accounts.filter((a) => a.standard === std).reduce((s, a) => s + (a.debit - a.credit), 0n);

  const [bought] = await db.execute<Row[]>(
    `SELECT COALESCE(SUM(total_cost), 0) AS cost FROM acct_stock_movements
      WHERE legal_business_id = ? AND movement_type = 'PURCHASE_RECEIPT' AND quantity_change > 0 AND movement_date BETWEEN ? AND ?`,
    [businessId, range.from, to]
  );
  const [bills] = await db.execute<Row[]>(
    `SELECT COUNT(*) AS n FROM acct_purchase_headers WHERE legal_business_id = ? AND status = 'POSTED' AND invoice_date BETWEEN ? AND ?`,
    [businessId, range.from, to]
  );
  const opening = await stockAt(businessId, prevEnd);
  const closing = await stockAt(businessId, to);
  const name = (code: string) => balance.names.get(code) ?? code;
  const codeOfStd = new Map(balance.accounts.map((a) => [a.standard, a.code]));
  const show = (code: string) => name(codeOfStd.get(code) ?? code);
  const cash = balance.accounts.filter((a) => a.subtype === "CASH" || a.subtype === "BANK").reduce((s, a) => s + (a.debit - a.credit), 0n);

  return {
    month, from: range.from, to, partial,
    sales: profit ? profit.sales - profit.discounts : 0n,
    returns: profit?.returns ?? 0n,
    purchases: paise(bought[0]?.cost),
    purchaseBills: Number(bills[0]?.n ?? 0),
    costOfGoods: profit?.costOfGoods ?? 0n,
    gross: profit?.gross ?? 0n,
    runningExpenses: profit?.runningExpenses ?? 0n,
    operating: profit?.operating ?? 0n,
    setupCosts: profit?.setupCosts ?? 0n,
    net: profit?.net ?? 0n,
    openingStock: opening.value,
    closingStock: closing.value,
    stockInBooks: bal(ACCOUNT.INVENTORY),
    minusItems: closing.minusItems,
    debtors: bal(ACCOUNT.RECEIVABLES),
    debtorsOld: await oldDebts(businessId, to, debtorDays),
    creditors: -bal(ACCOUNT.PAYABLES),
    loans: -bal(ACCOUNT.LOANS_PAYABLE),
    cash,
    totalAssets: balance.sheet.totalAssets,
    totalLiabilitiesAndCapital: balance.sheet.totalLiabilitiesAndCapital,
    assets: balance.sheet.assets.filter((a) => a.amount !== 0n).map((a) => ({ name: show(a.code), amount: a.amount })),
    liabilities: balance.sheet.liabilities.filter((a) => a.amount !== 0n).map((a) => ({ name: show(a.code), amount: a.amount })),
    capital: balance.sheet.capital.filter((a) => a.amount !== 0n).map((a) => ({ name: show(a.code), amount: a.amount })),
    profitToDate: balance.sheet.profitToDate,
  };
}

export type SavedPack = { id: number; month: string; version: number; figuresJson: string; note: string | null; sentTo: string | null; sentAt: string | null; createdAt: string; createdBy: string | null };

/** Saved versions of a month, newest first; [] when migration 128 has not been run (`ready` false). */
export async function loadSavedPacks(businessId: number, month: string): Promise<{ ready: boolean; packs: SavedPack[] }> {
  try {
    const [rows] = await db.execute<Row[]>(
      `SELECT p.id, p.pack_month, p.version, p.figures_json, p.note, p.sent_to,
              DATE_FORMAT(CONVERT_TZ(p.sent_at, '+00:00', '+05:30'), '%d %b %Y, %H:%i') AS sent_at, DATE_FORMAT(CONVERT_TZ(p.created_at, '+00:00', '+05:30'), '%d %b %Y, %H:%i') AS created_at, u.full_name
         FROM acct_bank_packs p LEFT JOIN acct_app_users u ON u.id = p.created_by
        WHERE p.legal_business_id = ? AND p.pack_month = ? AND p.status = 'ACTIVE' ORDER BY p.version DESC`,
      [businessId, month]
    );
    return {
      ready: true,
      packs: rows.map((r) => ({
        id: Number(r.id), month: String(r.pack_month), version: Number(r.version), figuresJson: String(r.figures_json),
        note: r.note === null ? null : String(r.note), sentTo: r.sent_to === null ? null : String(r.sent_to),
        sentAt: r.sent_at === null ? null : String(r.sent_at), createdAt: String(r.created_at), createdBy: r.full_name === null ? null : String(r.full_name),
      })),
    };
  } catch (e) {
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return { ready: false, packs: [] };
    throw e;
  }
}
