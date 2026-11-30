import "server-only";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { orderStatus, spreadReceived, stillToCome, type OrderLine } from "@/lib/purchase-order-status";

type Q = Pool | PoolConnection;
const milli = (v: unknown) => BigInt(Math.round(Number(v ?? 0) * 1000));

/** Ordered, received (posted purchases made from the order) and still to come, per order line. */
export async function orderProgress(q: Q, businessId: number, orderId: number): Promise<Array<OrderLine & { open: bigint; lineId: number; unitCost: number }>> {
  const [lines] = await q.execute<RowDataPacket[]>(
    `SELECT id, variant_id, quantity, unit_cost FROM acct_purchase_order_lines WHERE order_id = ? ORDER BY line_no`, [orderId]
  );
  let received = new Map<number, bigint>();
  try {
    const [got] = await q.execute<RowDataPacket[]>(
      `SELECT pl.variant_id, SUM(pl.quantity) AS qty
         FROM acct_purchase_lines pl
         JOIN acct_purchase_headers h ON h.id = pl.purchase_id AND h.legal_business_id = pl.legal_business_id
        WHERE h.legal_business_id = ? AND h.purchase_order_id = ? AND h.status = 'POSTED'
        GROUP BY pl.variant_id`,
      [businessId, orderId]
    );
    received = new Map(got.map((r) => [Number(r.variant_id), milli(r.qty)]));
  } catch { /* migration 105 not run yet: nothing counted */ }
  const spread = stillToCome(spreadReceived(lines.map((l) => ({ variantId: Number(l.variant_id), ordered: milli(l.quantity) })), received));
  return spread.map((l, i) => ({ ...l, lineId: Number(lines[i].id), unitCost: Number(lines[i].unit_cost) }));
}

/** After a purchase is received, edited or cancelled: move its order to Open / Partly received / Received. */
export async function refreshOrderForPurchase(conn: PoolConnection, businessId: number, purchaseId: number): Promise<void> {
  let orderId: number | null = null;
  try {
    const [h] = await conn.execute<RowDataPacket[]>(
      `SELECT purchase_order_id FROM acct_purchase_headers WHERE legal_business_id = ? AND id = ?`, [businessId, purchaseId]
    );
    orderId = h[0]?.purchase_order_id ? Number(h[0].purchase_order_id) : null;
  } catch {
    return; // migration 105 not run yet
  }
  if (!orderId) return;
  const progress = await orderProgress(conn, businessId, orderId);
  await conn.execute(
    `UPDATE acct_purchase_orders SET status = ? WHERE legal_business_id = ? AND id = ? AND status IN ('OPEN', 'PART_RECEIVED', 'RECEIVED')`,
    [orderStatus(progress), businessId, orderId]
  );
}
