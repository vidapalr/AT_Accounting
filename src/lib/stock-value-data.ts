import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { scopeSql, type ScopedUser } from "@/lib/scope";
import { parsePaise, parseQtyMilli } from "@/lib/returns-math";
import type { PlaceItem } from "@/lib/stock-value-core";

type Row = RowDataPacket & Record<string, string | number | null>;

export type StockValueFilter = { divisionId?: number | null; placeId?: number | null };

const qty = (v: unknown) => { const s = String(v ?? "0"); return s.startsWith("-") ? -parseQtyMilli(s.slice(1)) : parseQtyMilli(s); };
const money = (v: unknown) => { const s = String(v ?? "0"); return s.startsWith("-") ? -parsePaise(s.slice(1)) : parsePaise(s); };

/**
 * Stock on hand with its book value per item and place, for the places this login may see, plus the latest buying
 * price and the selling price of each item. Book value = cost of what came in minus cost of what went out
 * (the weighted average the books use). Transfers still on the road are not counted (as on Stock on hand).
 */
export async function loadStockValue(user: ScopedUser & { legal_business_id: number }, f: StockValueFilter = {}): Promise<PlaceItem[]> {
  const businessId = user.legal_business_id;
  const scope = scopeSql(user, "l.division_id", "l.branch_id");
  const extra: string[] = [];
  const params: Array<string | number> = [businessId];
  if (f.divisionId) { extra.push("l.division_id = ?"); params.push(f.divisionId); }
  if (f.placeId) { extra.push("l.id = ?"); params.push(f.placeId); }
  const [rows] = await db.execute<Row[]>(
    `SELECT m.variant_id, v.sku, p.product_name, v.size_label, v.color_name, l.id AS place_id,
            CONCAT(l.location_name, COALESCE(CONCAT(' (', b.branch_name, ')'), '')) AS place_name,
            CAST(SUM(m.quantity_change) AS CHAR) AS qty,
            CAST(SUM(CASE WHEN m.quantity_change > 0 THEN COALESCE(m.total_cost, 0) ELSE -COALESCE(m.total_cost, 0) END) AS CHAR) AS cost
       FROM acct_stock_movements m
       JOIN acct_inventory_locations l ON l.id = m.location_id AND l.legal_business_id = m.legal_business_id
       LEFT JOIN acct_branches b ON b.id = l.branch_id AND b.legal_business_id = l.legal_business_id
       JOIN acct_product_variants v ON v.id = m.variant_id AND v.legal_business_id = m.legal_business_id
       JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id
      WHERE m.legal_business_id = ?${extra.length ? ` AND ${extra.join(" AND ")}` : ""}${scope.sql}
      GROUP BY m.variant_id, v.sku, p.product_name, v.size_label, v.color_name, l.id, l.location_name, b.branch_name
     HAVING SUM(m.quantity_change) <> 0 OR SUM(CASE WHEN m.quantity_change > 0 THEN COALESCE(m.total_cost, 0) ELSE -COALESCE(m.total_cost, 0) END) <> 0`,
    [...params, ...scope.params]
  );
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.map((r) => Number(r.variant_id)))];
  const marks = ids.map(() => "?").join(",");
  // Latest buying price: the unit cost on the newest goods received for the item.
  const [latest] = await db.execute<Row[]>(
    `SELECT m.variant_id, CAST(m.unit_cost AS CHAR) AS unit_cost FROM acct_stock_movements m
       JOIN (SELECT variant_id, MAX(id) AS id FROM acct_stock_movements
              WHERE legal_business_id = ? AND movement_type = 'PURCHASE_RECEIPT' AND quantity_change > 0 AND unit_cost IS NOT NULL
                AND variant_id IN (${marks}) GROUP BY variant_id) x ON x.id = m.id`,
    [businessId, ...ids]
  );
  const [sell] = await db.execute<Row[]>(
    `SELECT v.id, CAST(COALESCE(sp.suggested_price, sp.max_price, v.shop_price) AS CHAR) AS price
       FROM acct_product_variants v
       LEFT JOIN acct_selling_prices sp ON sp.variant_id = v.id AND sp.legal_business_id = v.legal_business_id
      WHERE v.legal_business_id = ? AND v.id IN (${marks})`,
    [businessId, ...ids]
  );
  // unit_cost has 4 decimals: round to the paisa.
  const unit = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? BigInt(Math.round(n * 100)) : null;
  };
  const latestBy = new Map(latest.map((r) => [Number(r.variant_id), unit(r.unit_cost)]));
  const sellBy = new Map(sell.map((r) => [Number(r.id), r.price === null ? null : unit(r.price)]));
  return rows.map((r) => ({
    variantId: Number(r.variant_id), sku: String(r.sku),
    name: [r.product_name, r.size_label, r.color_name].filter(Boolean).join(" · "),
    placeId: Number(r.place_id), placeName: String(r.place_name),
    qtyMilli: qty(r.qty), costPaise: money(r.cost),
    latestUnitPaise: latestBy.get(Number(r.variant_id)) ?? null,
    sellUnitPaise: sellBy.get(Number(r.variant_id)) ?? null,
  }));
}
