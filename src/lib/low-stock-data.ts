/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.55, review 11): the Running low list in one place, for the page (a page of rows
 * at a time) and the Excel download (every row). Before: the page alone read the first 300 rows and there was no
 * way to see the rest. Items with none left come first; only the person's own places.
 */
import "server-only";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { scopeSql, type ScopedUser } from "@/lib/scope";

export type LowRow = RowDataPacket & Record<string, string | number | null>;
export const LOW_PAGE_SIZE = 300;

/**
 * Rows `offset` .. `offset + limit - 1` (limit null = all).
 * Change (14 Dec 2026, tracker 1.59, review D4 on 11): the place id is the last sort key and is returned, so two
 * places with the same name keep a fixed order from page to page (before, such rows could swap between pages).
 */
export async function loadLowStock(user: ScopedUser & { legal_business_id: number }, offset = 0, limit: number | null = null): Promise<LowRow[]> {
  const businessId = user.legal_business_id;
  const placeScope = scopeSql(user, "w.division_id", "w.branch_id");
  const page = limit === null ? "" : ` LIMIT ${Math.max(1, Math.floor(limit))} OFFSET ${Math.max(0, Math.floor(offset))}`;
  const [rows] = await db.execute<LowRow[]>(
    `SELECT v.id, v.sku, v.size_label, v.color_name, v.low_stock_level, p.product_name,
            w.id AS location_id, w.location_name, COALESCE(s.qty, 0) AS qty
       FROM acct_product_variants v
       JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id
       JOIN acct_inventory_locations w ON w.legal_business_id = v.legal_business_id
                                       AND w.division_id = v.division_id AND w.status = 'ACTIVE'
                                       AND w.location_code NOT LIKE 'WITH-CUST-%'
       LEFT JOIN (SELECT variant_id, location_id, SUM(quantity_change) AS qty
                    FROM acct_stock_movements WHERE legal_business_id = ? GROUP BY variant_id, location_id) s
              ON s.variant_id = v.id AND s.location_id = w.id
      WHERE v.legal_business_id = ? AND v.status = 'ACTIVE'
        AND v.low_stock_level IS NOT NULL AND v.low_stock_level > 0
        AND COALESCE(s.qty, 0) <= v.low_stock_level${placeScope.sql}
      ORDER BY (COALESCE(s.qty, 0) <= 0) DESC, p.product_name, v.sku, w.location_name, v.id, w.id${page}`,
    [businessId, businessId, ...placeScope.params]
  );
  return rows;
}

export const lowItemName = (r: LowRow) => [r.product_name, r.size_label, r.color_name].filter(Boolean).join(" · ");
export const lowQty = (v: string | number | null) => String(Number(v ?? 0));
