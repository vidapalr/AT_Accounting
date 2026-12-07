import "server-only";
import type { PoolConnection, ResultSetHeader } from "mysql2/promise";

import { nextBarcode, nextCode, nextReadableSku, supplierShortCode } from "@/lib/codes";
import type { RowDataPacket } from "mysql2/promise";

const optional = (v: string | undefined) => (v && v.trim() ? v.trim() : null);

/**
 * Adds a product (its code is given automatically). Inside the caller's transaction, with the
 * business row locked so two people never get the same code. Used by the Products screen and by
 * New item on a purchase.
 */
export async function insertProduct(conn: PoolConnection, p: {
  businessId: number; divisionId: number; userId: number; categoryId: number; name: string;
  brand?: string; fabric?: string; design?: string; description?: string;
}): Promise<{ id: number; code: string }> {
  const code = await nextCode(conn, { table: "acct_products", column: "product_code", prefix: "PRD-", width: 4, where: "legal_business_id = ?", params: [p.businessId] });
  const [created] = await conn.execute<ResultSetHeader>(
    `INSERT INTO acct_products (legal_business_id, division_id, category_id, product_code, product_name, brand_name, fabric, design_name, description, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
    [p.businessId, p.divisionId, p.categoryId, code, p.name, optional(p.brand), optional(p.fabric), optional(p.design), optional(p.description), p.userId]
  );
  await conn.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, 'PRODUCT_CREATED', 'PRODUCT', ?, ?)`,
    [p.businessId, p.userId, created.insertId, JSON.stringify({ division_id: p.divisionId, category_id: p.categoryId, product_code: code, product_name: p.name })]
  );
  return { id: created.insertId, code };
}

/**
 * Adds a size / colour of a product (readable SKU, barcode and design code given automatically).
 * Inside the caller's transaction, with the business row locked.
 */
export async function insertVariant(conn: PoolConnection, v: {
  businessId: number; divisionId: number; userId: number; productId: number;
  size?: string; color?: string; unit: "PCS" | "SET" | "METER"; designCode?: string; supplierId?: number | null;
}): Promise<{ id: number; sku: string; barcode: string }> {
  // Readable SKU (owner, 4 Dec 2026): item name, size, colour and the supplier's short code, e.g. KURTA-M-RED-SR.
  const [prod] = await conn.execute<RowDataPacket[]>(`SELECT product_name FROM acct_products WHERE legal_business_id = ? AND id = ?`, [v.businessId, v.productId]);
  const sku = await nextReadableSku(conn, v.businessId, {
    name: String(prod[0]?.product_name ?? "Item"), size: v.size, colour: v.color, supplier: await supplierShortCode(conn, v.businessId, v.supplierId ?? null),
  });
  const barcode = await nextBarcode(conn);
  const designCode = optional(v.designCode) ?? (await nextCode(conn, { table: "acct_product_variants", column: "design_code", prefix: "DSN-", width: 4, where: "legal_business_id = ?", params: [v.businessId] }));
  const [created] = await conn.execute<ResultSetHeader>(
    `INSERT INTO acct_product_variants (legal_business_id, division_id, product_id, sku, barcode, size_label, color_name, design_code, unit_of_measure, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
    [v.businessId, v.divisionId, v.productId, sku, barcode, optional(v.size), optional(v.color), designCode, v.unit, v.userId]
  );
  // Medicine divisions: a new item has batch and expiry switched on (file 124; it can be switched off per item).
  await conn.execute(
    `UPDATE acct_product_variants v JOIN acct_divisions d ON d.id = v.division_id
        SET v.track_batches = 1 WHERE v.id = ? AND d.trade_type = 'MEDICINE'`,
    [created.insertId]
  ).catch(() => { /* file 124 not run */ });
  await conn.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, 'PRODUCT_VARIANT_CREATED', 'PRODUCT_VARIANT', ?, ?)`,
    [v.businessId, v.userId, created.insertId, JSON.stringify({ product_id: v.productId, sku, size: optional(v.size), color: optional(v.color), unit: v.unit })]
  );
  return { id: created.insertId, sku, barcode };
}
