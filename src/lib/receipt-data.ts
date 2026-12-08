import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { branchAddress } from "@/lib/staff-letter-data";
import { shopBaseUrl } from "@/lib/shop-url";
import { shareToken } from "@/lib/bill-send";
import type { ReceiptData } from "@/lib/escpos";
import { soldByName } from "@/lib/sold-by";
import { saleLineBatches } from "@/lib/batches";

type Row = RowDataPacket & Record<string, string | number | null>;

const HOW: Record<string, string> = { CASH: "Cash", UPI: "UPI", CARD: "Card", BANK_TRANSFER: "Bank", CHEQUE: "Cheque", CREDIT: "Credit", EXCHANGE: "Return value", SET_OFF: "Set off", DISCOUNT: "Discount", OTHER: "Other" };
const n = (v: unknown) => Number(v ?? 0);

/**
 * One bill (or estimate) ready for the 58 mm printer. `extraWhere` keeps a person to their division.
 * Null when the bill is not found or is neither confirmed nor an estimate.
 */
export async function receiptFor(
  businessId: number,
  saleId: number,
  userId: number | null,
  extraWhere: { sql: string; params: unknown[] } = { sql: "", params: [] }
): Promise<ReceiptData | null> {
  const [heads] = await db.execute<Row[]>(
    `SELECT s.*, DATE_FORMAT(COALESCE(s.posted_at, s.created_at) + INTERVAL 330 MINUTE, '%d-%m-%Y %H:%i') AS printed_at,
            b.gstin AS business_gstin
       FROM acct_sales_headers s JOIN acct_legal_businesses b ON b.id = s.legal_business_id
      WHERE s.legal_business_id = ? AND s.id = ?${extraWhere.sql}`,
    [businessId, saleId, ...(extraWhere.params as (string | number)[])]
  );
  const s = heads[0];
  if (!s) return null;
  const estimate = Number(s.is_estimate) === 1 && s.status === "DRAFT";
  if (s.status !== "POSTED" && !estimate) return null;

  const [lines] = await db.execute<Row[]>(
    `SELECT l.id, p.product_name, v.size_label, v.color_name, v.unit_of_measure, l.quantity, l.unit_price, l.discount_amount, l.line_total,
            COALESCE(l.cgst_amount, 0) + COALESCE(l.sgst_amount, 0) + COALESCE(l.igst_amount, 0) AS tax
       FROM acct_sales_lines l JOIN acct_product_variants v ON v.id = l.variant_id JOIN acct_products p ON p.id = v.product_id
      WHERE l.legal_business_id = ? AND l.sale_id = ? ORDER BY l.id`,
    [businessId, saleId]
  );
  const [pays] = await db.execute<Row[]>(
    `SELECT payment_method, SUM(amount) AS amount FROM acct_sales_payments
      WHERE legal_business_id = ? AND sale_id = ? AND status = 'RECORDED' GROUP BY payment_method ORDER BY MIN(id)`,
    [businessId, saleId]
  );
  const batchOf = estimate ? new Map<number, string>() : await saleLineBatches(db, businessId, saleId);
  const brand = await getBrand(businessId);
  const { address } = await branchAddress(businessId, s.branch_id, brand.place);
  const base = shopBaseUrl();
  const link = base ? `${base}/shop/bill/${await shareToken(businessId, saleId, userId)}` : null;
  const paid = pays.reduce((t, p) => t + n(p.amount), 0);
  const total = n(s.grand_total);
  const gst = Number(s.gst_applied) === 1;
  return {
    group: brand.groupName, shop: brand.shopName, address, phone: brand.shopPhone,
    gstin: gst ? String(s.buyer_gstin ? s.business_gstin ?? "" : s.business_gstin ?? "") || null : null,
    title: estimate ? "ESTIMATE (not a bill)" : gst ? "TAX INVOICE" : "BILL",
    billNo: String(estimate ? s.estimate_no ?? s.invoice_no : s.invoice_no), date: String(s.printed_at),
    customer: s.customer_name ? String(s.customer_name) : null, customerPhone: s.customer_phone ? String(s.customer_phone) : null,
    soldBy: await soldByName(businessId, s.sold_by_kind, s.sold_by_employee_id, s.helper_employee_id),
    lines: lines.map((l) => ({
      name: [l.product_name, l.size_label, l.color_name].filter(Boolean).join(" / "),
      qty: n(l.quantity), unit: String(l.unit_of_measure), rate: n(l.unit_price), discount: n(l.discount_amount), amount: n(l.line_total),
      batch: batchOf.get(Number(l.id)) ?? null,
    })),
    subtotal: n(s.subtotal), discount: n(s.discount_amount), delivery: n(s.shipping_charge),
    tax: gst ? lines.reduce((t, l) => t + n(l.tax), 0) : 0, total,
    payments: estimate ? [] : pays.map((p) => ({ how: HOW[String(p.payment_method)] ?? String(p.payment_method), amount: n(p.amount) })),
    paid: estimate ? 0 : paid, due: estimate ? 0 : Math.max(0, Math.round((total - paid) * 100) / 100),
    terms: String(s.terms_text ?? ""), link,
  };
}
