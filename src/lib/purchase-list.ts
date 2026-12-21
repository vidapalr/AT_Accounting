/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, owner 17:02 "a view of all the items like how we are showing invoices"): every supplier bill
 * of the division in one list, like the invoices list, and every item bought (one line per item on a bill).
 * - Bills: date, number, supplier, supplier's bill number, place, items, bill total, returned credit, paid, still owed.
 *   The figures are worked out the same way as on "Pay supplier bills" (lines less returned credit; only VERIFIED
 *   payments count as paid), so the two screens agree. "Still owed" is shown only for received (POSTED) bills.
 * - Items bought: item, SKU, quantity, cost, amount, with the bill and supplier.
 * - Nothing is cut silently: the list is paged with the full count and the totals of every matching row, not only
 *   the page shown.
 * - A branch login that may only buy for its own shops sees only bills received into those shops (same rule as the
 *   purchases page). Company and division are always in the query.
 */
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { billCreditSql } from "./supplier-ledger.ts";
import { parsePaise } from "./returns-math.ts";
import { isDate } from "./reports/money.ts";

type Queryable = Pool | PoolConnection;
type Row = RowDataPacket & Record<string, string | number | null>;

export const PAGE_SIZE = 100;

export type ListScope = { businessId: number; divisionId: number; shopsOnly: boolean; shopIds: number[] };
export type ListFilter = { q: string; from: string | null; to: string | null; status: "all" | "received" | "draft"; page: number };

export type BillRow = {
  id: number; purchaseNo: string; supplierId: number; supplier: string; supplierBillNo: string | null; date: string;
  place: string; items: number; total: bigint; credit: bigint; paid: bigint; owed: bigint | null; status: string;
};
export type ItemRow = {
  purchaseId: number; purchaseNo: string; supplierId: number; supplier: string; date: string; item: string; sku: string;
  quantity: string; unitCost: string; amount: bigint; status: string;
};
export type ListResult<T> = { rows: T[]; count: number; page: number; pages: number; totals: { amount: bigint; paid?: bigint; owed?: bigint; quantity?: string } };

/** Reads the filter from the page address. Dates that are not real calendar dates are ignored, never guessed. */
export function readFilter(query: Record<string, string | undefined>): ListFilter {
  const q = String(query.q ?? "").trim().slice(0, 60);
  const from = query.from && isDate(query.from) ? query.from : null;
  const to = query.to && isDate(query.to) ? query.to : null;
  const status = query.status === "received" || query.status === "draft" ? query.status : "all";
  const page = Math.max(1, Math.min(100000, Math.floor(Number(query.page)) || 1));
  return { q, from, to, status, page };
}

function where(scope: ListScope, f: ListFilter, itemSearch: boolean): { sql: string; params: (string | number)[] } {
  const parts = ["h.legal_business_id = ?", "h.division_id = ?"];
  const params: (string | number)[] = [scope.businessId, scope.divisionId];
  if (scope.shopsOnly) {
    // No shops = nothing to see (never "all places").
    if (!scope.shopIds.length) parts.push("1 = 0");
    else { parts.push(`h.receiving_location_id IN (${scope.shopIds.map(() => "?").join(",")})`); params.push(...scope.shopIds); }
  }
  if (f.from) { parts.push("h.invoice_date >= ?"); params.push(f.from); }
  if (f.to) { parts.push("h.invoice_date <= ?"); params.push(f.to); }
  if (f.status === "received") parts.push("h.status = 'POSTED'");
  if (f.status === "draft") parts.push("h.status = 'DRAFT'");
  if (f.q) {
    const like = `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const fields = ["h.purchase_no", "s.supplier_name", "COALESCE(h.supplier_invoice_no, '')"];
    if (itemSearch) fields.push("p.product_name", "v.sku", "COALESCE(v.barcode, '')");
    parts.push(`(${fields.map((x) => `${x} LIKE ?`).join(" OR ")})`);
    params.push(...fields.map(() => like));
  }
  return { sql: parts.join(" AND "), params };
}

const BILL_FROM = `FROM acct_purchase_headers h
  JOIN acct_suppliers s ON s.legal_business_id = h.legal_business_id AND s.id = h.supplier_id
  LEFT JOIN acct_inventory_locations w ON w.legal_business_id = h.legal_business_id AND w.id = h.receiving_location_id`;

/** Every supplier bill matching the filter, newest first, one page at a time. */
export async function listBills(db: Queryable, scope: ListScope, f: ListFilter): Promise<ListResult<BillRow>> {
  const w = where(scope, f, false);
  const lineSum = `COALESCE((SELECT SUM(l.line_amount) FROM acct_purchase_lines l
      WHERE l.legal_business_id = h.legal_business_id AND l.division_id = h.division_id AND l.purchase_id = h.id), 0)`;
  const paidSum = `COALESCE((SELECT SUM(pp.amount) FROM acct_purchase_payments pp
      WHERE pp.legal_business_id = h.legal_business_id AND pp.division_id = h.division_id AND pp.purchase_id = h.id
        AND pp.status = 'VERIFIED'), 0)`;
  const inner = `SELECT h.id, h.purchase_no, h.supplier_id, s.supplier_name, h.supplier_invoice_no,
        DATE_FORMAT(h.invoice_date, '%Y-%m-%d') AS d, h.invoice_date, w.location_name, h.status,
        (SELECT COUNT(*) FROM acct_purchase_lines l WHERE l.legal_business_id = h.legal_business_id AND l.purchase_id = h.id) AS items,
        CAST(${lineSum} AS CHAR) AS total, CAST(${billCreditSql("h")} AS CHAR) AS credit, CAST(${paidSum} AS CHAR) AS paid
      ${BILL_FROM} WHERE ${w.sql}`;

  const [[sum]] = await db.query<Row[]>(
    `SELECT COUNT(*) AS n, CAST(COALESCE(SUM(x.total), 0) AS CHAR) AS total, CAST(COALESCE(SUM(x.paid), 0) AS CHAR) AS paid,
            CAST(COALESCE(SUM(CASE WHEN x.status = 'POSTED' AND x.total - x.credit - x.paid > 0 THEN x.total - x.credit - x.paid ELSE 0 END), 0) AS CHAR) AS owed
       FROM (${inner}) x`, w.params);
  const count = Number(sum.n);
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const page = Math.min(f.page, pages);
  const [rows] = await db.query<Row[]>(`${inner} ORDER BY h.invoice_date DESC, h.id DESC LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`, w.params);
  return {
    count, page, pages,
    totals: { amount: parsePaise(String(sum.total)), paid: parsePaise(String(sum.paid)), owed: parsePaise(String(sum.owed)) },
    rows: rows.map((r) => {
      const total = parsePaise(String(r.total));
      const credit = parsePaise(String(r.credit));
      const paid = parsePaise(String(r.paid));
      const left = total - credit - paid;
      return {
        id: Number(r.id), purchaseNo: String(r.purchase_no), supplierId: Number(r.supplier_id), supplier: String(r.supplier_name),
        supplierBillNo: r.supplier_invoice_no == null || r.supplier_invoice_no === "" ? null : String(r.supplier_invoice_no),
        date: String(r.d), place: r.location_name == null ? "—" : String(r.location_name), items: Number(r.items),
        total, credit, paid, owed: r.status === "POSTED" ? (left > 0n ? left : 0n) : null, status: String(r.status),
      };
    }),
  };
}

/** Every item line on the bills matching the filter (search also finds item name, SKU and barcode). */
export async function listItems(db: Queryable, scope: ListScope, f: ListFilter): Promise<ListResult<ItemRow>> {
  const w = where(scope, f, true);
  const from = `${BILL_FROM}
    JOIN acct_purchase_lines l ON l.legal_business_id = h.legal_business_id AND l.division_id = h.division_id AND l.purchase_id = h.id
    JOIN acct_product_variants v ON v.legal_business_id = l.legal_business_id AND v.id = l.variant_id
    JOIN acct_products p ON p.legal_business_id = v.legal_business_id AND p.id = v.product_id
    WHERE ${w.sql}`;
  const [[sum]] = await db.query<Row[]>(
    `SELECT COUNT(*) AS n, CAST(COALESCE(SUM(l.line_amount), 0) AS CHAR) AS amount, CAST(COALESCE(SUM(l.quantity), 0) AS CHAR) AS qty ${from}`, w.params);
  const count = Number(sum.n);
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const page = Math.min(f.page, pages);
  const [rows] = await db.query<Row[]>(
    `SELECT h.id, h.purchase_no, h.supplier_id, s.supplier_name, DATE_FORMAT(h.invoice_date, '%Y-%m-%d') AS d, h.status,
            p.product_name, v.size_label, v.color_name, v.sku, CAST(l.quantity AS CHAR) AS qty, CAST(l.unit_cost AS CHAR) AS cost,
            CAST(l.line_amount AS CHAR) AS amount
       ${from} ORDER BY h.invoice_date DESC, h.id DESC, l.line_no, l.id LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`, w.params);
  return {
    count, page, pages,
    totals: { amount: parsePaise(String(sum.amount)), quantity: trimQty(String(sum.qty)) },
    rows: rows.map((r) => ({
      purchaseId: Number(r.id), purchaseNo: String(r.purchase_no), supplierId: Number(r.supplier_id), supplier: String(r.supplier_name),
      date: String(r.d), status: String(r.status),
      item: [r.product_name, r.size_label, r.color_name].filter((x) => x != null && String(x).trim() !== "").join(" · "),
      sku: String(r.sku ?? "—"), quantity: trimQty(String(r.qty)), unitCost: String(r.cost), amount: parsePaise(String(r.amount)),
    })),
  };
}

/** "12.000" -> "12", "2.500" -> "2.5". */
export function trimQty(text: string): string {
  return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
}
