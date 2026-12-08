import "server-only";

import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { allocateFefo, allocateRemoval, lowestMrp, splitPaise, type Bucket, type Part } from "@/lib/batches-core";

/**
 * Stock movements that know batches (tracker 3.17). Every screen that moves stock of an item goes through
 * these, so an item with "has batch and expiry" keeps its stock per batch, and every other item (or a database
 * where file 124 is not run yet) is moved exactly as before, in one row.
 */

export class BatchError extends Error {
  constructor(public kind: "EXPIRED" | "SHORT" | "ABOVE_MRP" | "NEEDS_BATCH", public detail: string) {
    super(detail);
  }
}

export type Movement = {
  businessId: number;
  divisionId: number;
  locationId: number;
  variantId: number;
  date: string;
  movementType: string;
  sourceType: string;
  sourceId: number;
  sourceLineId: number | null;
  /** Quantity moved, positive, in thousandths. */
  qtyMilli: bigint;
  /** Unit cost (4 decimals as text) and total cost (paise, positive) of the whole movement. */
  unitCost: string | null;
  totalPaise: bigint | null;
  remarks: string;
  userId: number;
};

const qtyText = (milli: bigint) => {
  const neg = milli < 0n;
  const a = neg ? -milli : milli;
  return `${neg ? "-" : ""}${a / 1000n}.${String(a % 1000n).padStart(3, "0")}`;
};
const moneyText = (paise: bigint) => {
  const neg = paise < 0n;
  const a = neg ? -paise : paise;
  return `${neg ? "-" : ""}${a / 100n}.${String(a % 100n).padStart(2, "0")}`;
};
const toMilli = (v: unknown) => {
  const s = String(v ?? "0");
  const neg = s.startsWith("-");
  const [w, f = ""] = (neg ? s.slice(1) : s).split(".");
  const m = BigInt(w || "0") * 1000n + BigInt((f + "000").slice(0, 3));
  return neg ? -m : m;
};
const toPaise = (v: unknown) => {
  if (v === null || v === undefined) return null;
  const s = String(v);
  const neg = s.startsWith("-");
  const [w, f = ""] = (neg ? s.slice(1) : s).split(".");
  const p = BigInt(w || "0") * 100n + BigInt((f + "00").slice(0, 2));
  return neg ? -p : p;
};

const readyCache = new WeakMap<object, boolean>();

/** Is database file 124 run? (Checked once per connection.) */
export async function batchesReady(conn: PoolConnection): Promise<boolean> {
  const known = readyCache.get(conn);
  if (known !== undefined) return known;
  const [r] = await conn.execute<RowDataPacket[]>(
    `SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'acct_stock_movements' AND COLUMN_NAME = 'batch_id'`
  );
  readyCache.set(conn, r.length > 0);
  return r.length > 0;
}

/** Which of these items have batch and expiry switched on. */
export async function trackedVariants(conn: PoolConnection, businessId: number, variantIds: number[]): Promise<Set<number>> {
  if (variantIds.length === 0 || !(await batchesReady(conn))) return new Set();
  const [r] = await conn.execute<RowDataPacket[]>(
    `SELECT id FROM acct_product_variants WHERE legal_business_id = ? AND track_batches = 1 AND id IN (${variantIds.map(() => "?").join(",")})`,
    [businessId, ...variantIds]
  );
  return new Set(r.map((x) => Number(x.id)));
}

/** Find the batch (same item, batch number and expiry) or make it; the MRP is updated if a new one is given. */
export async function ensureBatch(conn: PoolConnection, b: { businessId: number; divisionId: number; variantId: number; batchNo: string; expiry: string | null; mrp: string | null; userId: number }): Promise<number> {
  const batchNo = b.batchNo.trim().slice(0, 60);
  const [found] = await conn.execute<RowDataPacket[]>(
    `SELECT id FROM acct_stock_batches WHERE legal_business_id = ? AND variant_id = ? AND batch_no = ? AND expiry_date <=> ? FOR UPDATE`,
    [b.businessId, b.variantId, batchNo, b.expiry]
  );
  if (found[0]) {
    if (b.mrp) await conn.execute(`UPDATE acct_stock_batches SET mrp = ? WHERE id = ?`, [b.mrp, found[0].id]);
    return Number(found[0].id);
  }
  const [ins] = await conn.execute<ResultSetHeader>(
    `INSERT INTO acct_stock_batches (legal_business_id, division_id, variant_id, batch_no, expiry_date, mrp, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [b.businessId, b.divisionId, b.variantId, batchNo, b.expiry, b.mrp, b.userId]
  );
  return ins.insertId;
}

/** Stock of one item at one place, per batch (rows without a batch together). */
export async function batchBuckets(conn: PoolConnection, businessId: number, locationId: number, variantId: number): Promise<Bucket[]> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT m.batch_id, DATE_FORMAT(b.expiry_date, '%Y-%m-%d') AS expiry, b.mrp, b.batch_no, CAST(SUM(m.quantity_change) AS CHAR) AS qty
       FROM acct_stock_movements m
       LEFT JOIN acct_stock_batches b ON b.id = m.batch_id AND b.legal_business_id = m.legal_business_id
      WHERE m.legal_business_id = ? AND m.location_id = ? AND m.variant_id = ?
      GROUP BY m.batch_id, b.expiry_date, b.mrp, b.batch_no`,
    [businessId, locationId, variantId]
  );
  return rows.map((r) => ({
    batchId: r.batch_id === null ? null : Number(r.batch_id),
    expiry: r.expiry ? String(r.expiry) : null,
    qtyMilli: toMilli(r.qty),
    mrpPaise: toPaise(r.mrp),
    batchNo: r.batch_no ? String(r.batch_no) : undefined,
  }));
}

async function insertRow(conn: PoolConnection, m: Movement, batchId: number | null, qtyMilli: bigint, totalPaise: bigint | null, withBatch: boolean) {
  const cols = `legal_business_id, division_id, location_id, variant_id, movement_date, movement_type, source_type, source_id,
                source_line_id, quantity_change, unit_cost, total_cost, remarks, created_by${withBatch ? ", batch_id" : ""}`;
  const vals = [m.businessId, m.divisionId, m.locationId, m.variantId, m.date, m.movementType, m.sourceType, m.sourceId,
    m.sourceLineId, qtyText(qtyMilli), m.unitCost, totalPaise === null ? null : moneyText(totalPaise), m.remarks, m.userId];
  if (withBatch) vals.push(batchId);
  await conn.execute(`INSERT INTO acct_stock_movements (${cols}) VALUES (${vals.map(() => "?").join(", ")})`, vals);
}

/** Stock coming in to a known batch (a purchase, opening stock), or with no batch for an item without batches. */
export async function moveIn(conn: PoolConnection, m: Movement, batchId: number | null): Promise<void> {
  await insertRow(conn, m, batchId, m.qtyMilli, m.totalPaise, (await batchesReady(conn)) && batchId !== null);
}

/**
 * Stock going out (a sale, a move to another place). For an item with batches: from the batches that expire
 * first; refuses expired stock and, when `priceCapPaise` is given, a price above the lowest MRP taken.
 * Returns the parts taken (one part with no batch for other items).
 */
export async function moveOut(conn: PoolConnection, m: Movement, opts: { today: string; unitPricePaise?: bigint | null }): Promise<Part[]> {
  const tracked = (await trackedVariants(conn, m.businessId, [m.variantId])).has(m.variantId);
  if (!tracked) {
    // Costs are kept positive; the minus is on the quantity (how every screen stores stock going out).
    await insertRow(conn, m, null, -m.qtyMilli, m.totalPaise, false);
    return [{ batchId: null, qtyMilli: m.qtyMilli, expiry: null, mrpPaise: null }];
  }
  const buckets = await batchBuckets(conn, m.businessId, m.locationId, m.variantId);
  const a = allocateFefo(buckets, m.qtyMilli, opts.today);
  if (a.shortMilli > 0n) {
    throw a.expiredMilli > 0n
      ? new BatchError("EXPIRED", `${qtyText(a.expiredMilli).replace(/\.000$/, "")} of this item at this place are past their expiry date and cannot be sold or moved.`)
      : new BatchError("SHORT", "Not enough stock of this item at this place.");
  }
  if (opts.unitPricePaise != null) {
    const mrp = lowestMrp(a.parts);
    if (mrp !== null && opts.unitPricePaise > mrp) throw new BatchError("ABOVE_MRP", `The price is above the MRP on the pack (₹${moneyText(mrp)}).`);
  }
  const costs = m.totalPaise === null ? a.parts.map(() => null) : splitPaise(m.totalPaise, a.parts);
  for (const [i, p] of a.parts.entries()) {
    const c = costs[i];
    await insertRow(conn, m, p.batchId, -p.qtyMilli, c, true);
  }
  return a.parts;
}

/**
 * Stock leaving that is not a sale: a write-off or goods going back to the supplier. Expired batches may leave.
 * With `onlyBatchId` (a batch chosen on the Expiring soon page) only that batch is used; otherwise `prefer`
 * first, then expired, then nearest expiry, then no-batch stock. Items without batches: one row, as before.
 * The caller has already checked the item's total stock at the place.
 */
export async function moveRemove(conn: PoolConnection, m: Movement, opts: { onlyBatchId?: number | null; prefer?: number[] } = {}): Promise<Part[]> {
  const ready = await batchesReady(conn);
  const tracked = ready && (opts.onlyBatchId != null || (await trackedVariants(conn, m.businessId, [m.variantId])).has(m.variantId));
  if (!tracked) {
    await insertRow(conn, m, null, -m.qtyMilli, m.totalPaise, false);
    return [{ batchId: null, qtyMilli: m.qtyMilli, expiry: null, mrpPaise: null }];
  }
  const buckets = await batchBuckets(conn, m.businessId, m.locationId, m.variantId);
  const a = allocateRemoval(buckets, m.qtyMilli, opts.onlyBatchId != null ? { onlyBatchId: opts.onlyBatchId } : { prefer: opts.prefer });
  if (a.shortMilli > 0n) {
    throw new BatchError("SHORT", opts.onlyBatchId != null
      ? `Only ${qtyText(m.qtyMilli - a.shortMilli).replace(/\.000$/, "")} of that batch is at this place.`
      : "Not enough stock of this item at this place.");
  }
  const costs = m.totalPaise === null ? a.parts.map(() => null) : splitPaise(m.totalPaise, a.parts);
  for (const [i, p] of a.parts.entries()) await insertRow(conn, m, p.batchId, -p.qtyMilli, costs[i], true);
  return a.parts;
}

/**
 * Stock coming back from an earlier movement (a cancelled or corrected bill, a customer return, goods arriving
 * from another place): into the same batches it left from, as far as they cover the quantity; the rest with
 * no batch. `from` names the earlier movement rows.
 */
export async function moveBack(conn: PoolConnection, m: Movement, from: { sourceType: string; sourceId: number; sourceLineId: number | null; movementType?: string }): Promise<void> {
  if (!(await batchesReady(conn))) {
    await insertRow(conn, m, null, m.qtyMilli, m.totalPaise, false);
    return;
  }
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT batch_id, CAST(-SUM(quantity_change) AS CHAR) AS qty FROM acct_stock_movements
      WHERE legal_business_id = ? AND source_type = ? AND source_id = ? AND source_line_id <=> ? AND variant_id = ? AND quantity_change < 0
        ${from.movementType ? "AND movement_type = ?" : ""}
      GROUP BY batch_id ORDER BY MIN(id)`,
    [m.businessId, from.sourceType, from.sourceId, from.sourceLineId, m.variantId, ...(from.movementType ? [from.movementType] : [])]
  );
  // What earlier movements of the same kind already brought back from that line (a second partial return).
  const [back] = await conn.execute<RowDataPacket[]>(
    `SELECT batch_id, CAST(SUM(quantity_change) AS CHAR) AS qty FROM acct_stock_movements
      WHERE legal_business_id = ? AND source_type = ? AND source_line_id <=> ? AND variant_id = ? AND quantity_change > 0
      GROUP BY batch_id`,
    [m.businessId, m.sourceType, m.sourceLineId, m.variantId]
  );
  const already = new Map(back.map((r) => [r.batch_id === null ? null : Number(r.batch_id), toMilli(r.qty)]));
  const parts: Array<{ batchId: number | null; qtyMilli: bigint }> = [];
  let left = m.qtyMilli;
  for (const r of rows) {
    if (left <= 0n) break;
    const id = r.batch_id === null ? null : Number(r.batch_id);
    const q = toMilli(r.qty) - (already.get(id) ?? 0n);
    const take = q < left ? q : left;
    if (take > 0n) parts.push({ batchId: r.batch_id === null ? null : Number(r.batch_id), qtyMilli: take });
    left -= take;
  }
  if (left > 0n) parts.push({ batchId: null, qtyMilli: left });
  if (parts.length === 1 && parts[0].batchId === null) {
    await insertRow(conn, m, null, m.qtyMilli, m.totalPaise, true);
    return;
  }
  const costs = m.totalPaise === null ? parts.map(() => null) : splitPaise(m.totalPaise, parts);
  for (const [i, p] of parts.entries()) await insertRow(conn, m, p.batchId, p.qtyMilli, costs[i], true);
}

/** Batch and expiry text for a bill line ("B123 exp 03/2027"), from the sale's own movements. */
export async function saleLineBatches(conn: PoolConnection | { execute: PoolConnection["execute"] }, businessId: number, saleId: number): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  try {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT m.source_line_id, b.batch_no, DATE_FORMAT(b.expiry_date, '%m/%Y') AS exp
         FROM acct_stock_movements m JOIN acct_stock_batches b ON b.id = m.batch_id
        WHERE m.legal_business_id = ? AND m.source_type = 'SALES_INVOICE' AND m.source_id = ? AND m.movement_type = 'SALE'
        ORDER BY m.id`,
      [businessId, saleId]
    );
    for (const r of rows) {
      const key = Number(r.source_line_id);
      const text = `${r.batch_no}${r.exp ? ` exp ${r.exp}` : ""}`;
      out.set(key, out.has(key) ? `${out.get(key)}, ${text}` : text);
    }
  } catch { /* file 124 not run: no batches */ }
  return out;
}

/** The batch for a purchase or opening-stock line of an item with batches; null for other items. */
export async function batchForLine(conn: PoolConnection, b: { businessId: number; divisionId: number; variantId: number; lot: string | null; expiry: string | null; mrp: string | null; userId: number }): Promise<number | null> {
  if (!b.lot) return null;
  const tracked = await trackedVariants(conn, b.businessId, [b.variantId]);
  if (!tracked.has(b.variantId)) return null;
  return ensureBatch(conn, { businessId: b.businessId, divisionId: b.divisionId, variantId: b.variantId, batchNo: b.lot, expiry: b.expiry, mrp: b.mrp, userId: b.userId });
}

/**
 * Take out again what an earlier movement brought in (a received purchase being corrected): from the same
 * batches, in the same amounts. `m.qtyMilli` and `m.totalPaise` are positive; the rows written are minus.
 */
export async function reverseIn(conn: PoolConnection, m: Movement, from: { sourceTypes: string[]; sourceId: number; sourceLineId: number | null }): Promise<void> {
  if (!(await batchesReady(conn))) {
    await insertRow(conn, m, null, -m.qtyMilli, m.totalPaise, false);
    return;
  }
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT batch_id, CAST(SUM(quantity_change) AS CHAR) AS qty FROM acct_stock_movements
      WHERE legal_business_id = ? AND source_type IN (${from.sourceTypes.map(() => "?").join(",")}) AND source_id = ? AND source_line_id <=> ?
        AND variant_id = ? AND quantity_change > 0
      GROUP BY batch_id ORDER BY MIN(id)`,
    [m.businessId, ...from.sourceTypes, from.sourceId, from.sourceLineId, m.variantId]
  );
  const parts: Array<{ batchId: number | null; qtyMilli: bigint }> = [];
  let left = m.qtyMilli;
  for (const r of rows) {
    if (left <= 0n) break;
    const q = toMilli(r.qty);
    const take = q < left ? q : left;
    if (take > 0n) parts.push({ batchId: r.batch_id === null ? null : Number(r.batch_id), qtyMilli: take });
    left -= take;
  }
  if (left > 0n) parts.push({ batchId: null, qtyMilli: left });
  const costs = m.totalPaise === null ? parts.map(() => null) : splitPaise(m.totalPaise, parts);
  for (const [i, p] of parts.entries()) await insertRow(conn, m, p.batchId, -p.qtyMilli, costs[i], true);
}
