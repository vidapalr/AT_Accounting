"use server";

import { branchOfLocation, nextPaperNumber } from "@/lib/doc-numbers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PoolConnection } from "mysql2/promise";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { claimOperation, opKeyOf, recordOperation } from "@/lib/operation-keys";
import { requireAccess } from "@/lib/auth";
import { deliveryPlaceAllowed } from "@/lib/purchase-order-data";
import { orderProgress } from "@/lib/purchase-order-progress";
import { todayInIndia } from "@/lib/reports/money";
import { nextCode } from "@/lib/codes";
import { getActiveDivisionId } from "@/lib/division-context";
import { parseOrderLines } from "@/lib/po-math";
import { isDate as isRealDate } from "@/lib/reports/money";

const PAGE = "/accounting/purchase-orders";
const isRedirect = (e: unknown) =>
  typeof (e as { digest?: unknown })?.digest === "string" && String((e as { digest: string }).digest).startsWith("NEXT_REDIRECT");
class Stop extends Error {}

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
// Review D28-04 (21 Dec 2026): the shared strict check (a real calendar day; 2027-02-29 refused). Before: a local copy let it pass.
const validDate = (v: string) => isRealDate(v);

async function run(back: string, work: (conn: PoolConnection) => Promise<string>): Promise<never> {
  const conn = await db.getConnection();
  let target = `${back}?error=${encodeURIComponent("Something went wrong. Nothing was saved.")}`;
  try {
    await conn.beginTransaction();
    target = await work(conn);
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (isRedirect(error)) throw error;
    if (error instanceof Stop) target = `${back}?error=${encodeURIComponent(error.message)}`;
    else console.error("Purchase order action failed:", error);
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  redirect(target);
}

/** Write a new order, or change an open one (the items are replaced by what is on the form). */
export async function savePurchaseOrderAction(form: FormData): Promise<void> {
  const user = await requireAccess("purchases");
  const businessId = user.legal_business_id;
  const divisionId = await getActiveDivisionId(user);
  const orderId = Number(text(form, "order_id")) || 0;
  const back = orderId ? `${PAGE}/${orderId}` : `${PAGE}/new`;

  const supplierId = Number(text(form, "supplier_id"));
  const locationId = Number(text(form, "location_id"));
  const orderDate = text(form, "order_date");
  const expected = text(form, "expected_date");
  const remarks = text(form, "remarks").slice(0, 500);
  const rows = Array.from({ length: 100 }, (_, i) => ({
    variant: text(form, `line_${i}_variant`), quantity: text(form, `line_${i}_quantity`), cost: text(form, `line_${i}_cost`),
  }));
  const lines = parseOrderLines(rows);

  if (!supplierId || !locationId) redirect(`${back}?error=${encodeURIComponent("Choose the supplier and where the goods arrive")}`);
  if (!validDate(orderDate) || (expected && !validDate(expected))) redirect(`${back}?error=${encodeURIComponent("Check the dates")}`);
  if (!lines) redirect(`${back}?error=${encodeURIComponent("Add at least one item with a quantity and a price. Each item can be used once")}`);

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.54, review 05): an assistant draft saves with its fixed reference (op_key).
   * Before: approving the same draft again after a timeout made a second order. Now: the reference is claimed
   * with the order in one transaction; a second try opens the order made the first time. Why: no duplicates.
   */
  const opKey = orderId ? null : opKeyOf(form.get("op_key"));
  await run(back, async (conn) => {
    const used = await claimOperation(conn, businessId, opKey, user.id);
    if (used?.link) return used.link;
    const [sup] = await conn.execute<RowDataPacket[]>(`SELECT id FROM acct_suppliers WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, supplierId]);
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (22 Dec 2026, tracker 1.79): Before: only the central warehouse. Now: the warehouse or a shop (RETAIL) of
     * this company and division that is active and that this person may buy into; another company's, another
     * division's or a closed place is refused.
     */
    if (sup.length !== 1 || !(await deliveryPlaceAllowed(conn, user, divisionId, locationId))) throw new Stop("That supplier or delivery place is not available");
    const [vars] = await conn.execute<RowDataPacket[]>(
      `SELECT id, unit_of_measure FROM acct_product_variants WHERE legal_business_id = ? AND division_id = ? AND status = 'ACTIVE' AND id IN (${lines.map(() => "?").join(",")})`,
      [businessId, divisionId, ...lines.map((l) => l.variantId)]
    );
    const unit = new Map(vars.map((v) => [Number(v.id), String(v.unit_of_measure)]));
    for (const l of lines) {
      if (!unit.has(l.variantId)) throw new Stop("One of the items is not available");
      if (["PCS", "SET"].includes(unit.get(l.variantId)!) && !l.quantity.endsWith(".000")) throw new Stop("Pieces and sets must be whole numbers");
    }

    let id = orderId;
    if (orderId) {
      const [own] = await conn.execute<RowDataPacket[]>(
        `SELECT id FROM acct_purchase_orders WHERE legal_business_id = ? AND division_id = ? AND id = ? AND status = 'OPEN' FOR UPDATE`,
        [businessId, divisionId, orderId]
      );
      if (own.length !== 1) throw new Stop("This order can no longer be changed");
      await conn.execute(
        `UPDATE acct_purchase_orders SET supplier_id = ?, location_id = ?, order_date = ?, expected_date = ?, remarks = ? WHERE id = ?`,
        [supplierId, locationId, orderDate, expected || null, remarks || null, orderId]
      );
      await conn.execute(`DELETE FROM acct_purchase_order_lines WHERE order_id = ?`, [orderId]);
    } else {
      const orderNo = await nextCode(conn, { table: "acct_purchase_orders", column: "order_no", prefix: "PO-", width: 4, where: "legal_business_id = ?", params: [businessId] });
      const [ins] = await conn.execute<ResultSetHeader>(
        `INSERT INTO acct_purchase_orders (legal_business_id, division_id, order_no, supplier_id, location_id, order_date, expected_date, remarks, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [businessId, divisionId, orderNo, supplierId, locationId, orderDate, expected || null, remarks || null, user.id]
      );
      id = ins.insertId;
    }
    for (const [i, l] of lines.entries()) {
      await conn.execute(
        `INSERT INTO acct_purchase_order_lines (order_id, line_no, variant_id, quantity, unit_cost, line_amount) VALUES (?, ?, ?, ?, ?, ?)`,
        [id, i + 1, l.variantId, l.quantity, l.unitCost, l.lineAmount]
      );
    }
    const target = `${PAGE}/${id}?saved=${orderId ? "changed" : "created"}`;
    await recordOperation(conn, businessId, opKey, { type: "PURCHASE_ORDER", id, link: target });
    return target;
  });
}

export async function cancelPurchaseOrderAction(form: FormData): Promise<void> {
  const user = await requireAccess("purchases");
  const divisionId = await getActiveDivisionId(user);
  const id = Number(text(form, "order_id"));
  const back = `${PAGE}/${id}`;
  await run(back, async (conn) => {
    const [r] = await conn.execute<ResultSetHeader>(
      `UPDATE acct_purchase_orders SET status = 'CANCELLED' WHERE legal_business_id = ? AND division_id = ? AND id = ? AND status = 'OPEN'`,
      [user.legal_business_id, divisionId, id]
    );
    if (r.affectedRows !== 1) throw new Stop("Only an order with nothing received yet can be cancelled. Use Close the rest instead.");
    return `${back}?saved=cancelled`;
  });
}

/** The supplier will not send the rest: the order is closed with what was received. */
export async function closePurchaseOrderAction(form: FormData): Promise<void> {
  const user = await requireAccess("purchases");
  const divisionId = await getActiveDivisionId(user);
  const id = Number(text(form, "order_id"));
  const back = `${PAGE}/${id}`;
  await run(back, async (conn) => {
    const [r] = await conn.execute<ResultSetHeader>(
      `UPDATE acct_purchase_orders SET status = 'CLOSED' WHERE legal_business_id = ? AND division_id = ? AND id = ? AND status = 'PART_RECEIVED'`,
      [user.legal_business_id, divisionId, id]
    );
    if (r.affectedRows !== 1) throw new Stop("Only a partly received order can be closed");
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'PURCHASE_ORDER_CLOSED', 'PURCHASE_ORDER', ?, '{}')`,
      [user.legal_business_id, user.id, id]
    );
    return `${back}?saved=closed`;
  });
}

/**
 * Goods arrived: make a purchase draft for what is still to come (items and prices copied) and open it.
 * Change the quantities on the draft to what really arrived. The order moves to Partly received or
 * Received only when that purchase is received (posted). If a draft from this order is already waiting,
 * that draft is opened instead of making another.
 */
export async function receivePurchaseOrderAction(form: FormData): Promise<void> {
  const user = await requireAccess("purchases");
  const businessId = user.legal_business_id;
  const divisionId = await getActiveDivisionId(user);
  const id = Number(text(form, "order_id"));
  const back = `${PAGE}/${id}`;
  await run(back, async (conn) => {
    const [orders] = await conn.execute<RowDataPacket[]>(
      `SELECT * FROM acct_purchase_orders WHERE legal_business_id = ? AND division_id = ? AND id = ? AND status IN ('OPEN', 'PART_RECEIVED') FOR UPDATE`,
      [businessId, divisionId, id]
    );
    const o = orders[0];
    if (!o) throw new Stop("This order is not waiting for goods");
    const [waiting] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_purchase_headers WHERE legal_business_id = ? AND purchase_order_id = ? AND status = 'DRAFT' ORDER BY id LIMIT 1`,
      [businessId, id]
    );
    if (waiting[0]) return `/accounting/purchases/${Number(waiting[0].id)}?result=from-order`;
    const progress = (await orderProgress(conn, businessId, id)).filter((l) => l.open > 0n);
    if (progress.length === 0) throw new Stop("Everything on this order has been received");
    const purchaseNo = await nextPaperNumber(conn, {
      businessId, divisionId: Number(o.division_id), branchId: await branchOfLocation(conn, businessId, Number(o.location_id)),
      date: todayInIndia(), kind: "PURCHASE", table: "acct_purchase_headers", column: "purchase_no",
    });
    const [h] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_purchase_headers (legal_business_id, division_id, purchase_no, supplier_id, invoice_date, receiving_location_id, status, remarks, created_by, purchase_order_id)
       VALUES (?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?)`,
      [businessId, o.division_id, purchaseNo, o.supplier_id, todayInIndia(), o.location_id, `From purchase order ${o.order_no}`, user.id, id]
    );
    for (const [i, l] of progress.entries()) {
      const qty = `${l.open / 1000n}.${String(l.open % 1000n).padStart(3, "0")}`;
      await conn.execute(
        `INSERT INTO acct_purchase_lines (legal_business_id, division_id, purchase_id, line_no, variant_id, quantity, unit_cost, line_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [businessId, o.division_id, h.insertId, i + 1, l.variantId, qty, l.unitCost.toFixed(4), ((l.unitCost * Number(l.open)) / 1000).toFixed(2)]
      );
    }
    await conn.execute(`UPDATE acct_purchase_orders SET purchase_id = COALESCE(purchase_id, ?) WHERE id = ?`, [h.insertId, id]);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'PURCHASE_ORDER_GOODS_DRAFT', 'PURCHASE_ORDER', ?, ?)`,
      [businessId, user.id, id, JSON.stringify({ orderNo: o.order_no, purchaseId: h.insertId, purchaseNo })]
    );
    revalidatePath("/accounting/purchases");
    return `/accounting/purchases/${h.insertId}?result=from-order`;
  });
}
