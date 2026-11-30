import "server-only";

import type { Pool, RowDataPacket } from "mysql2/promise";

import { toPaise } from "@/lib/reports/money";
import { getProfitReport } from "@/lib/reports/report-data";
import { metricSet, stockAlerts, type MetricSet, type StockAlert } from "@/lib/reports/metric-defs";

type Row = RowDataPacket & Record<string, string | number | null>;

/** Money that really came in for bills (not discounts, set-offs, exchanges or credit). */
const CASH_METHODS = "('CASH','UPI','BANK_TRANSFER','CARD','OTHER')";

/**
 * The shared sales figures for a period (see metric-defs.ts for what each one means). Insights, the reports
 * and the assistant all call this, so the same period always gives the same numbers everywhere.
 */
export async function salesMetrics(db: Pool, businessId: number, from: string, to: string): Promise<MetricSet> {
  const range = [businessId, from, to];
  const [[billed], [returns], [received], [refunded], [pending], scopes] = await Promise.all([
    db.query<Row[]>(`SELECT COALESCE(SUM(grand_total), 0) AS amount, COUNT(*) AS bills FROM acct_sales_headers WHERE legal_business_id = ? AND status = 'POSTED' AND invoice_date BETWEEN ? AND ?`, range),
    db.query<Row[]>(`SELECT COALESCE(SUM(refund_value), 0) AS amount FROM acct_sales_returns WHERE legal_business_id = ? AND status = 'POSTED' AND return_date BETWEEN ? AND ?`, range),
    db.query<Row[]>(`SELECT COALESCE(SUM(amount), 0) AS amount FROM acct_sales_payments WHERE legal_business_id = ? AND status = 'RECORDED' AND payment_method IN ${CASH_METHODS} AND payment_date BETWEEN ? AND ?`, range),
    db.query<Row[]>(`SELECT COALESCE(SUM(amount), 0) AS amount FROM acct_sales_refunds WHERE legal_business_id = ? AND status = 'RECORDED' AND refund_date BETWEEN ? AND ?`, range),
    db.query<Row[]>(
      `SELECT COUNT(*) AS bills, COALESCE(SUM(h.grand_total), 0) AS amount FROM acct_sales_headers h
        WHERE h.legal_business_id = ? AND h.status = 'POSTED' AND h.invoice_date BETWEEN ? AND ?
          AND NOT EXISTS (SELECT 1 FROM acct_journal_entries j WHERE j.legal_business_id = h.legal_business_id
                             AND j.source_type = 'SALES_INVOICE' AND j.source_id = h.id AND j.status = 'POSTED')`,
      range
    ),
    getProfitReport(db, businessId, from, to),
  ]);
  const group = scopes.find((s) => s.scope === "GROUP")?.figures;
  return metricSet({
    billed: toPaise(billed[0]?.amount ?? 0),
    bills: Number(billed[0]?.bills ?? 0),
    returns: toPaise(returns[0]?.amount ?? 0),
    booksSales: group?.sales ?? 0n,
    booksDiscounts: group?.discounts ?? 0n,
    cogs: group?.costOfGoods ?? 0n,
    received: toPaise(received[0]?.amount ?? 0),
    refunded: toPaise(refunded[0]?.amount ?? 0),
    notInBooks: Number(pending[0]?.bills ?? 0),
    notInBooksAmount: toPaise(pending[0]?.amount ?? 0),
  });
}

export type PlacedStockAlert = StockAlert & { item: string; place: string };

/** Stock alerts for each item at each place, including items sold out there (metric-defs stockAlerts). */
export async function stockAlertsByPlace(db: Pool, businessId: number, from: string, to: string, days: number, limit: number): Promise<PlacedStockAlert[]> {
  const [rows] = await db.query<Row[]>(
    `SELECT k.variant_id, k.location_id, COALESCE(s.onhand, 0) AS onhand, COALESCE(sold.qty, 0) AS sold,
            p.product_name, v.size_label, v.color_name, COALESCE(loc.location_name, CONCAT('Place ', k.location_id)) AS place
       FROM (SELECT variant_id, location_id FROM acct_stock_movements WHERE legal_business_id = ? AND location_id IS NOT NULL GROUP BY variant_id, location_id) k
       LEFT JOIN (SELECT variant_id, location_id, SUM(quantity_change) AS onhand FROM acct_stock_movements
                   WHERE legal_business_id = ? GROUP BY variant_id, location_id) s ON s.variant_id = k.variant_id AND s.location_id = k.location_id
       LEFT JOIN (SELECT l.variant_id, h.location_id, SUM(l.quantity) AS qty FROM acct_sales_lines l
                    JOIN acct_sales_headers h ON h.id = l.sale_id AND h.legal_business_id = l.legal_business_id
                   WHERE h.legal_business_id = ? AND h.status = 'POSTED' AND h.invoice_date BETWEEN ? AND ?
                   GROUP BY l.variant_id, h.location_id) sold ON sold.variant_id = k.variant_id AND sold.location_id = k.location_id
       JOIN acct_product_variants v ON v.id = k.variant_id AND v.legal_business_id = ?
       JOIN acct_products p ON p.id = v.product_id
       LEFT JOIN acct_inventory_locations loc ON loc.id = k.location_id AND loc.legal_business_id = v.legal_business_id`,
    [businessId, businessId, businessId, from, to, businessId]
  );
  const info = new Map(rows.map((r) => [`${r.variant_id}:${r.location_id}`, r]));
  return stockAlerts(
    rows.map((r) => ({ variantId: Number(r.variant_id), locationId: Number(r.location_id), onhand: Number(r.onhand), sold: Number(r.sold), days })),
    limit
  ).map((a) => {
    const r = info.get(`${a.variantId}:${a.locationId}`)!;
    const extra = [r.size_label, r.color_name].filter(Boolean).join(", ");
    return { ...a, item: `${r.product_name}${extra ? ` (${extra})` : ""}`, place: String(r.place) };
  });
}
