/**
 * Author: Ravi Shanker Vidapalapati
 * Created (20 Dec 2026, tracker 1.74 part 2 and 1.80): reading stock moves for the stock trail (where each supplier
 * bill's pieces went) and for "Investment in each branch" (who paid for the stock each branch got). Rules are pure in
 * stock-trail.ts and branch-investment.ts. Any unreadable quantity or amount stops the page (never taken as zero).
 */
import "server-only";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { parsePaise } from "@/lib/returns-math";
import { billTrails, type TrailIn, type TrailOut } from "@/lib/stock-trail";
import { fundingByBranch, splitByPayer, type FundingEvent, type StockFunding } from "@/lib/branch-investment";

type Queryable = Pool | PoolConnection;
type Row = RowDataPacket & Record<string, string | number | null>;

const milli = (v: unknown) => {
  const m = /^(-?)(\d+)(?:\.(\d{1,3}))?$/.exec(String(v));
  if (!m) throw new Error(`Unreadable quantity: ${String(v)}`);
  const q = BigInt(m[2]) * 1000n + BigInt((m[3] ?? "").padEnd(3, "0"));
  return m[1] ? -q : q;
};

/**
 * Every piece in and out of one place up to a date, as trail lots and outs. A bill's receipt and its later edits are
 * one lot per item; any other piece in is its own lot. An out sent elsewhere carries the receiving place's id in
 * `to` and its name in `toName`.
 */
export async function placeMoves(db: Queryable, businessId: number, locationId: number, to: string): Promise<{ ins: TrailIn[]; outs: (TrailOut & { toId: number | null; costPaise: bigint })[] }> {
  const [mv] = await db.query<Row[]>(
    `SELECT m.id, m.movement_type, m.source_type, DATE_FORMAT(m.movement_date, '%Y-%m-%d') AS d, m.variant_id,
            CAST(m.quantity_change AS CHAR) AS q, CAST(ABS(m.total_cost) AS CHAR) AS cost,
            ph.purchase_no, t.transfer_no, t.to_location_id, tl.location_name AS to_name
       FROM acct_stock_movements m
       LEFT JOIN acct_purchase_headers ph ON ph.id = m.source_id AND ph.legal_business_id = m.legal_business_id AND m.movement_type = 'PURCHASE_RECEIPT'
       LEFT JOIN acct_stock_transfers t ON t.id = m.source_id AND t.legal_business_id = m.legal_business_id AND m.movement_type = 'TRANSFER_OUT'
       LEFT JOIN acct_inventory_locations tl ON tl.id = t.to_location_id AND tl.legal_business_id = t.legal_business_id
      WHERE m.legal_business_id = ? AND m.location_id = ? AND m.movement_date <= ?
      ORDER BY m.movement_date, m.id`,
    [businessId, locationId, to]);
  const lots = new Map<string, TrailIn>();
  // 24 Dec 2026: each out also carries the cost it left with (used for moves between branches).
  const outs: (TrailOut & { toId: number | null; costPaise: bigint })[] = [];
  for (const m of mv) {
    const q = milli(m.q);
    const cost = parsePaise(String(m.cost ?? "0"));
    const type = String(m.movement_type);
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (21 Dec 2026, review D25-F04): each receipt movement is its own lot at its own date and order. Before: the
     * receipts of one bill and item were added into the first one, so a later correction counted from the first
     * receipt's time. A correction lowering a bill's quantity is now a move off that bill (kind CORRECTED).
     */
    if (type === "PURCHASE_RECEIPT" && m.purchase_no && q > 0n) {
      lots.set(`m${String(m.id)}`, { billRef: String(m.purchase_no), date: String(m.d), seq: Number(m.id), variantId: Number(m.variant_id), qtyMilli: q, costPaise: cost });
    } else if (type === "PURCHASE_RECEIPT" && m.purchase_no && q < 0n) {
      outs.push({ date: String(m.d), seq: Number(m.id), variantId: Number(m.variant_id), qtyMilli: -q, kind: "CORRECTED", to: null, toId: null,
        ref: String(m.purchase_no), billRef: String(m.purchase_no), costPaise: cost });
    } else if (q > 0n) {
      lots.set(`m${String(m.id)}`, { billRef: `other-${String(m.id)}`, date: String(m.d), seq: Number(m.id), variantId: Number(m.variant_id), qtyMilli: q, costPaise: cost });
    } else if (q < 0n) {
      const kind = type === "TRANSFER_OUT" ? "SENT" : type === "SALE" ? "SOLD" : type === "PURCHASE_RETURN" ? "RETURNED" : "ADJUSTED";
      outs.push({ date: String(m.d), seq: Number(m.id), variantId: Number(m.variant_id), qtyMilli: -q, kind,
        to: kind === "SENT" ? String(m.to_name ?? "another place") : null, toId: kind === "SENT" && m.to_location_id !== null ? Number(m.to_location_id) : null,
        ref: String(m.transfer_no ?? m.source_type ?? ""), costPaise: cost });
    }
  }
  return { ins: [...lots.values()], outs };
}

/**
 * Who paid for the stock each branch got from the warehouses, up to a date: the warehouse's pieces sent to a branch
 * are traced to their supplier bills (oldest first, item by item) and split by who had paid those bills by that date
 * (group, investor, you; the rest still owed to the supplier). Stock a branch sent back to a warehouse comes off in
 * the same proportions. Stock moved from one branch to another takes its part of the sender's figures with it
 * (owner 24 Dec 2026: "Investment moves with the stock", at cost).
 *
 * Change (24 Dec 2026, Ravi Shanker Vidapalapati): every move is now an event handled in date order by
 * fundingByBranch (branch-investment.ts). Before: moves between branches were not counted at all, and stock sent back
 * to a warehouse was taken off at the average cost of everything that came in for that item. Now: both use the cost
 * the stock actually left with.
 */
export async function loadStockFunding(db: Queryable, businessId: number, to: string): Promise<Map<number, StockFunding>> {
  const [locs] = await db.query<Row[]>(`SELECT id, branch_id FROM acct_inventory_locations WHERE legal_business_id = ?`, [businessId]);
  const branchOf = new Map(locs.map((l) => [Number(l.id), l.branch_id === null ? null : Number(l.branch_id)]));
  const [mix] = await db.query<Row[]>(
    `SELECT h.purchase_no,
            CAST((SELECT COALESCE(SUM(l.line_amount), 0) FROM acct_purchase_lines l WHERE l.legal_business_id = h.legal_business_id AND l.purchase_id = h.id) AS CHAR) AS total,
            CAST((SELECT COALESCE(SUM(r.agreed_value), 0) FROM acct_supplier_returns r WHERE r.legal_business_id = h.legal_business_id AND r.purchase_id = h.id AND r.status = 'POSTED' AND r.return_date <= ?) AS CHAR) AS returned,
            CAST((SELECT COALESCE(SUM(p.amount), 0) FROM acct_purchase_payments p WHERE p.legal_business_id = h.legal_business_id AND p.purchase_id = h.id AND p.status = 'VERIFIED' AND p.payment_date <= ? AND p.payment_source IN ('BUSINESS_BANK','BUSINESS_CASH')) AS CHAR) AS by_group,
            CAST((SELECT COALESCE(SUM(p.amount), 0) FROM acct_purchase_payments p WHERE p.legal_business_id = h.legal_business_id AND p.purchase_id = h.id AND p.status = 'VERIFIED' AND p.payment_date <= ? AND p.payment_source IN ('INVESTOR_BANK','INVESTOR_CASH')) AS CHAR) AS by_investor,
            CAST((SELECT COALESCE(SUM(p.amount), 0) FROM acct_purchase_payments p WHERE p.legal_business_id = h.legal_business_id AND p.purchase_id = h.id AND p.status = 'VERIFIED' AND p.payment_date <= ? AND p.payment_source = 'OWNER_PERSONAL') AS CHAR) AS by_owner
       FROM acct_purchase_headers h
      WHERE h.legal_business_id = ? AND h.status = 'POSTED'`,
    [to, to, to, to, businessId]);
  const bills = new Map(mix.map((b) => {
    const total = parsePaise(String(b.total)) - parsePaise(String(b.returned));
    return [String(b.purchase_no), { total: total > 0n ? total : 0n, group: parsePaise(String(b.by_group)), investor: parsePaise(String(b.by_investor)), owner: parsePaise(String(b.by_owner)) }];
  }));
  const events: FundingEvent[] = [];
  for (const [locId, branch] of branchOf) {
    const { ins, outs } = await placeMoves(db, businessId, locId, to);
    if (branch === null) {
      // A warehouse: trace its pieces sent to branches back to their bills.
      const trails = billTrails(ins, outs.map((o) => ({ ...o, to: o.toId === null ? null : String(o.toId) })), new Set(bills.keys()));
      for (const t of trails) {
        const bill = bills.get(t.billRef);
        if (!bill) continue;
        for (const s of t.steps) {
          if (s.kind !== "SENT" || s.to === null) continue;
          const toBranch = branchOf.get(Number(s.to)) ?? null;
          if (toBranch === null) continue;
          events.push({ kind: "IN", date: s.date, seq: 0, branch: toBranch, funding: splitByPayer(s.costPaise, bill) });
        }
      }
    } else {
      // A branch shop: what it sent back to a warehouse, or on to another branch.
      for (const o of outs) {
        if (o.kind !== "SENT" || o.toId === null || !branchOf.has(o.toId)) continue;
        const toBranch = branchOf.get(o.toId) ?? null;
        if (toBranch === null) events.push({ kind: "BACK", date: o.date, seq: o.seq, branch, cost: o.costPaise });
        else if (toBranch !== branch) events.push({ kind: "MOVE", date: o.date, seq: o.seq, from: branch, to: toBranch, cost: o.costPaise });
      }
    }
  }
  const got = fundingByBranch(events);
  return got;
}
