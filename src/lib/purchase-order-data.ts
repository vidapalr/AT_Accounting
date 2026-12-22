import "server-only";
import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { buyingPlaces, type Buyer } from "@/lib/buying-access";

type BuyerUser = Buyer["user"];

type Row = RowDataPacket & Record<string, string | number | null>;

/**
 * Suppliers, delivery places and items for the order form.
 * Author: Ravi Shanker Vidapalapati
 * Change (22 Dec 2026, tracker 1.79): Before: only the central warehouse could be the delivery place. Now: the
 * places this person may buy into (buyingPlaces: the warehouse and every shop for the owner; only their own shops for a
 * branch login), shops marked "(shop)", so an order can be delivered straight to a branch.
 */
export async function loadOrderChoices(user: BuyerUser, divisionId: number) {
  const businessId = user.legal_business_id;
  const [suppliers] = await db.execute<Row[]>(
    `SELECT id, supplier_code, supplier_name FROM acct_suppliers WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY supplier_name`,
    [businessId]
  );
  const locations = await buyingPlaces(user, divisionId, false);
  const [skus] = await db.execute<Row[]>(
    `SELECT v.id, v.sku, p.product_name, v.size_label, v.color_name, v.unit_of_measure
       FROM acct_product_variants v
       JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id AND p.division_id = v.division_id
      WHERE v.legal_business_id = ? AND v.division_id = ? AND v.status = 'ACTIVE' AND p.status = 'ACTIVE'
      ORDER BY p.product_name, v.sku`,
    [businessId, divisionId]
  );
  return {
    suppliers: suppliers.map((s) => ({ id: Number(s.id), supplier_code: String(s.supplier_code), supplier_name: String(s.supplier_name) })),
    locations: locations.map((l) => ({ id: Number(l.id), location_code: String(l.location_code), location_name: l.location_type === "RETAIL" ? `${String(l.location_name)} (shop)` : String(l.location_name) })),
    skus: skus.map((s) => ({
      id: Number(s.id), sku: String(s.sku), product_name: String(s.product_name),
      size_label: s.size_label as string | null, color_name: s.color_name as string | null, unit_of_measure: String(s.unit_of_measure),
    })),
  };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.79): may this person have an order delivered here? The warehouse or a shop (RETAIL)
 * of this company and division, active, and one of the places this person may buy into. Read inside the save (the
 * place row locked), so a place closed at that moment is refused.
 */
export async function deliveryPlaceAllowed(conn: import("mysql2/promise").PoolConnection, user: BuyerUser, divisionId: number, locationId: number): Promise<boolean> {
  const [loc] = await conn.execute<Row[]>(
    `SELECT id FROM acct_inventory_locations WHERE legal_business_id = ? AND division_id = ? AND id = ? AND location_type IN ('CENTRAL_WAREHOUSE','RETAIL') AND status = 'ACTIVE' FOR UPDATE`,
    [user.legal_business_id, divisionId, locationId]);
  if (loc.length !== 1) return false;
  return (await buyingPlaces(user, divisionId, false)).some((l) => Number(l.id) === locationId);
}
