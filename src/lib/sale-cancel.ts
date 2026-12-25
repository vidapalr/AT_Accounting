import "server-only";
import { moveBack } from "@/lib/batches";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";
import { moveExcessToCustomerCredit, MONEY_METHODS } from "@/lib/sale-payments";
import { todayInIndia } from "@/lib/reports/money";
import { cancelSetoffInTx, hasSetoffLifecycle, SetoffClosed, SetoffStop, setoffsOf } from "@/lib/party-setoff";

/**
 * Cancels a whole bill inside the caller's transaction (business row already locked). Nothing is deleted:
 * the bill stays on record as cancelled (VOID), its entries in the books are reversed, the pieces go back into
 * stock, serial numbers are free to sell again, and points or customer credit used on it come back. Money taken
 * is either given back (payment removed) or kept as customer credit. Throws "cancel-..." codes when not allowed.
 */
export async function cancelSaleInTx(conn: PoolConnection, o: { businessId: number; userId: number; saleId: number; why: string; money: "refund" | "credit" }): Promise<void> {
  const { businessId, saleId, why, money } = o;
  const user = { id: o.userId };
  const [heads] = await conn.execute<RowDataPacket[]>(
    `SELECT id, invoice_no, status, is_estimate, division_id, location_id, customer_id
       FROM acct_sales_headers WHERE legal_business_id = ? AND id = ? FOR UPDATE`,
    [businessId, saleId]
  );
  const sale = heads[0];
  if (!sale || (sale.status !== "POSTED" && sale.status !== "DRAFT")) throw new Error("invalid");
  const invoiceNo = String(sale.invoice_no);
  const today = todayInIndia();

  if (sale.status === "DRAFT") {
    // A draft never moved stock or money: it is simply cancelled.
    await conn.execute(`UPDATE acct_sales_headers SET status = 'VOID' WHERE id = ?`, [saleId]);
  } else {
    const [ret] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_sales_returns WHERE legal_business_id = ? AND sale_id = ? AND status = 'POSTED' LIMIT 1`, [businessId, saleId]);
    if (ret.length) throw new Error("cancel-has-returns");
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (24 Dec 2026, automatic set-offs): a bill set off against a supplier bill is cancelled by first undoing
     * each set-off on it (in this same transaction: its entry reversed, its payments on both sides voided, the reason
     * kept), so the supplier bills it paid become unpaid again. Before: such a bill could not be cancelled at all
     * ("undo the set-off first"), and there was no way to undo one. Without file 155 the old refusal stays.
     */
    const [soPays] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_sales_payments WHERE legal_business_id = ? AND sale_id = ? AND status = 'RECORDED' AND payment_method = 'SET_OFF' FOR UPDATE`,
      [businessId, saleId]);
    if (soPays.length) {
      if (!(await hasSetoffLifecycle(conn))) throw new Error("cancel-has-setoff");
      const ids = await setoffsOf(conn, businessId, "SALE", saleId);
      for (const id of ids) {
        try {
          await cancelSetoffInTx(conn, { businessId, userId: user.id, setoffId: id, reason: `Invoice ${invoiceNo} cancelled: ${why}`.slice(0, 250) });
        } catch (e) {
          if (e instanceof SetoffClosed || (e instanceof SetoffStop && /closed/.test(e.message))) throw new Error("cancel-period-closed");
          if (e instanceof SetoffStop) throw new Error("failed");
          throw e;
        }
      }
      // Every set-off payment on the bill must now be undone; one left means a set-off was not found.
      const [still] = await conn.execute<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM acct_sales_payments WHERE legal_business_id = ? AND sale_id = ? AND status = 'RECORDED' AND payment_method = 'SET_OFF'`,
        [businessId, saleId]);
      if (Number(still[0]?.n) > 0) throw new Error("cancel-has-setoff");
    }
    const [pays] = await conn.execute<RowDataPacket[]>(
      `SELECT id, payment_method, ROUND(amount * 100) AS paise FROM acct_sales_payments
        WHERE legal_business_id = ? AND sale_id = ? AND status = 'RECORDED' FOR UPDATE`, [businessId, saleId]);

    // 1. The bill's entry in the books is reversed (kept, marked reversed).
    const undone = await autoReverseForEdit(conn, { businessId, userId: user.id, sourceType: "SALES_INVOICE", sourceId: saleId, reason: `Cancelled: invoice ${invoiceNo}. ${why}` });
    if (!undone.ok) throw new Error(undone.reason === "period-closed" ? "cancel-period-closed" : "failed");

    // 2. Money taken: kept as customer credit, or given back (payment removed).
    const customerId = Number(sale.customer_id ?? 0);
    const moneyPaid = pays.filter((p) => MONEY_METHODS.has(String(p.payment_method))).reduce((s, p) => s + BigInt(String(p.paise)), 0n);
    if (money === "credit" && moneyPaid > 0n) {
      if (!customerId) throw new Error("cancel-no-customer");
      const moved = await moveExcessToCustomerCredit(conn, { businessId, userId: user.id, saleId, invoiceNo, divisionId: Number(sale.division_id), customerId, excess: moneyPaid });
      if (!moved.ok) throw new Error(moved.reason === "period-closed" ? "cancel-period-closed" : "failed");
    }
    const [left] = await conn.execute<RowDataPacket[]>(
      `SELECT id, payment_method, amount, DATE_FORMAT(payment_date, '%Y-%m-%d') AS d FROM acct_sales_payments
        WHERE legal_business_id = ? AND sale_id = ? AND status = 'RECORDED'`, [businessId, saleId]);
    for (const p of left) {
      const r = await autoReverseForEdit(conn, { businessId, userId: user.id, sourceType: "SALES_RECEIPT", sourceId: Number(p.id), reason: `Cancelled: invoice ${invoiceNo}` });
      if (!r.ok) throw new Error(r.reason === "period-closed" ? "cancel-period-closed" : "failed");
      await conn.execute(`UPDATE acct_sales_payments SET status = 'VOID', remarks = ? WHERE id = ?`,
        [MONEY_METHODS.has(String(p.payment_method)) ? "Given back: bill cancelled" : "Bill cancelled", Number(p.id)]);
      if (String(p.payment_method) === "CREDIT" && customerId) {
        // Customer credit used on this bill comes back to the customer.
        await conn.execute(
          `INSERT INTO acct_customer_credits (legal_business_id, division_id, customer_id, entry_type, entry_date, amount, source_sale_id, remarks, created_by)
           VALUES (?, ?, ?, 'RECEIVED', ?, ?, ?, ?, ?)`,
          [businessId, sale.division_id, customerId, today, String(p.amount), saleId, `Credit back: bill ${invoiceNo} cancelled`, user.id]
        );
      }
    }

    // 3. Pieces go back into stock at the cost they left at.
    const [lines] = await conn.execute<RowDataPacket[]>(
      `SELECT id, variant_id, quantity, unit_cost, total_cost FROM acct_sales_lines WHERE legal_business_id = ? AND sale_id = ?`, [businessId, saleId]);
    for (const l of lines) {
      if (l.unit_cost == null) continue;
      // Back into the same batches the bill took them from.
      await moveBack(conn, {
        businessId, divisionId: Number(sale.division_id), locationId: Number(sale.location_id), variantId: Number(l.variant_id),
        date: today, movementType: "SALES_RETURN", sourceType: "SALES_INVOICE_EDIT", sourceId: saleId, sourceLineId: Number(l.id),
        qtyMilli: milli(String(l.quantity)), unitCost: String(l.unit_cost), totalPaise: paiseOf(String(l.total_cost)),
        remarks: `Invoice ${invoiceNo} cancelled: back to stock`, userId: user.id,
      }, { sourceType: "SALES_INVOICE", sourceId: saleId, sourceLineId: Number(l.id), movementType: "SALE" });
    }
    try {
      await conn.execute(`UPDATE acct_serials SET status = 'IN_STOCK', sale_id = NULL, sold_on = NULL WHERE legal_business_id = ? AND sale_id = ?`, [businessId, saleId]);
    } catch { /* serial numbers not in use */ }

    await conn.execute(`UPDATE acct_sales_headers SET status = 'VOID' WHERE id = ?`, [saleId]);
  }
  await conn.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, 'SALE_CANCELLED', 'SALE', ?, ?)`,
    [businessId, user.id, saleId, JSON.stringify({ invoiceNo, why, money })]
  );
}

function milli(v: string): bigint {
  const [w, f = ""] = v.replace("-", "").split(".");
  return BigInt(w || "0") * 1000n + BigInt((f + "000").slice(0, 3));
}

function paiseOf(v: string): bigint {
  const [w, f = ""] = v.replace("-", "").split(".");
  return BigInt(w || "0") * 100n + BigInt((f + "00").slice(0, 2));
}
