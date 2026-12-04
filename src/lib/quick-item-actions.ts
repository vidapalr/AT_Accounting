"use server";

import { revalidatePath } from "next/cache";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getActiveDivisionId } from "@/lib/division-context";
import type { PoolConnection } from "mysql2/promise";

import { insertProduct, insertVariant } from "@/lib/product-master-core";
import { cellsToBuy, parseList } from "@/lib/size-grid";

/** supplierId: the supplier chosen on the purchase, for the end of the readable SKU (KURTA-M-RED-SR). */
export type QuickItemInput = { productName: string; categoryId: number; size: string; color: string; unit: "PCS" | "SET" | "METER"; supplierId?: number | null };
export type QuickItemResult =
  | { ok: true; item: { id: number; sku: string; product_name: string; size_label: string | null; color_name: string | null; unit_of_measure: string }; reused: boolean }
  | { ok: false; message: string };

/**
 * New item typed on a purchase line: finds the product by name in that group (or adds it), then the
 * size / colour (or adds it), with codes and barcode given automatically. Returns the item to put on the line.
 */
export async function quickCreateItemAction(input: QuickItemInput): Promise<QuickItemResult> {
  const user = await requireAccess("purchases");
  const divisionId = await getActiveDivisionId(user);
  const businessId = user.legal_business_id;
  const name = String(input.productName ?? "").trim().replace(/\s+/g, " ");
  const size = String(input.size ?? "").trim().slice(0, 40);
  const color = String(input.color ?? "").trim().slice(0, 80);
  const unit = ["PCS", "SET", "METER"].includes(input.unit) ? input.unit : "PCS";
  const categoryId = Number(input.categoryId);
  if (name.length < 2 || name.length > 180) return { ok: false, message: "Type the item name (at least 2 letters)." };
  if (!Number.isSafeInteger(categoryId) || categoryId <= 0) return { ok: false, message: "Choose the product group." };

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [cats] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_product_categories WHERE id = ? AND legal_business_id = ? AND division_id = ? AND status = 'ACTIVE'`,
      [categoryId, businessId, divisionId]
    );
    if (cats.length !== 1) { await conn.rollback(); return { ok: false, message: "That product group is not available." }; }

    const [found] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_products WHERE legal_business_id = ? AND division_id = ? AND category_id = ? AND status = 'ACTIVE'
         AND LOWER(product_name) = LOWER(?) ORDER BY id LIMIT 1`,
      [businessId, divisionId, categoryId, name]
    );
    const productId = found[0] ? Number(found[0].id) : (await insertProduct(conn, { businessId, divisionId, userId: user.id, categoryId, name })).id;

    const { item, reused } = await findOrMakeVariant(conn, { businessId, divisionId, userId: user.id, productId, size, color, unit, supplierId: Number(input.supplierId) || null });
    await conn.commit();
    revalidatePath("/accounting/products");
    return { ok: true, reused, item: { id: item.id, sku: item.sku, product_name: name, size_label: item.size, color_name: item.color, unit_of_measure: item.unit } };
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error("Quick item failed", error);
    return { ok: false, message: "Could not add the item. Nothing was saved." };
  } finally {
    conn.release();
  }
}

type VariantCtx = { businessId: number; divisionId: number; userId: number; productId: number; size: string; color: string; unit: string; supplierId?: number | null };

/** The size / colour of a product, reused when it exists (same letters, any case), otherwise added with its codes. */
async function findOrMakeVariant(conn: PoolConnection, c: VariantCtx) {
  const [same] = await conn.execute<RowDataPacket[]>(
    `SELECT id, sku, size_label, color_name, unit_of_measure FROM acct_product_variants
      WHERE legal_business_id = ? AND product_id = ? AND status = 'ACTIVE'
        AND COALESCE(LOWER(size_label), '') = LOWER(?) AND COALESCE(LOWER(color_name), '') = LOWER(?) LIMIT 1`,
    [c.businessId, c.productId, c.size, c.color]
  );
  if (same[0]) {
    return { reused: true, item: { id: Number(same[0].id), sku: String(same[0].sku), size: same[0].size_label as string | null, color: same[0].color_name as string | null, unit: String(same[0].unit_of_measure) } };
  }
  const v = await insertVariant(conn, { businessId: c.businessId, divisionId: c.divisionId, userId: c.userId, productId: c.productId, size: c.size, color: c.color, unit: c.unit as "PCS" | "SET" | "METER", supplierId: c.supplierId ?? null });
  return { reused: false, item: { id: v.id, sku: v.sku, size: c.size || null, color: c.color || null, unit: c.unit } };
}

export type GridInput = { productName: string; categoryId: number; unit: "PCS" | "SET" | "METER"; sizes: string; colours: string; typed: Record<string, string>; supplierId?: number | null };
export type GridResult =
  | { ok: true; lines: Array<{ qty: number; item: { id: number; sku: string; product_name: string; size_label: string | null; color_name: string | null; unit_of_measure: string } }>; made: number }
  | { ok: false; message: string };

/**
 * Size-colour grid on a purchase (tracker 3.15): one item, its sizes across and colours down, how many of each.
 * Finds or adds the product and every size / colour that has a quantity (codes and barcodes automatic), in one
 * go, and gives back the lines to put on the purchase. Nothing is bought here: the purchase is saved as usual.
 */
export async function gridItemsAction(input: GridInput): Promise<GridResult> {
  const user = await requireAccess("purchases");
  const divisionId = await getActiveDivisionId(user);
  const businessId = user.legal_business_id;
  const name = String(input.productName ?? "").trim().replace(/\s+/g, " ");
  const unit = ["PCS", "SET", "METER"].includes(input.unit) ? input.unit : "PCS";
  const categoryId = Number(input.categoryId);
  if (name.length < 2 || name.length > 180) return { ok: false, message: "Type the item name (at least 2 letters)." };
  if (!Number.isSafeInteger(categoryId) || categoryId <= 0) return { ok: false, message: "Choose the product group." };
  const sizes = parseList(input.sizes);
  const colours = parseList(input.colours);
  const picked = cellsToBuy(sizes, colours, input.typed ?? {});
  if (!picked.ok) return picked;

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [cats] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_product_categories WHERE id = ? AND legal_business_id = ? AND division_id = ? AND status = 'ACTIVE'`,
      [categoryId, businessId, divisionId]
    );
    if (cats.length !== 1) { await conn.rollback(); return { ok: false, message: "That product group is not available." }; }
    const [found] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_products WHERE legal_business_id = ? AND division_id = ? AND category_id = ? AND status = 'ACTIVE'
         AND LOWER(product_name) = LOWER(?) ORDER BY id LIMIT 1`,
      [businessId, divisionId, categoryId, name]
    );
    const productId = found[0] ? Number(found[0].id) : (await insertProduct(conn, { businessId, divisionId, userId: user.id, categoryId, name })).id;
    const lines: Extract<GridResult, { ok: true }>["lines"] = [];
    let made = 0;
    for (const cell of picked.cells) {
      const { item, reused } = await findOrMakeVariant(conn, { businessId, divisionId, userId: user.id, productId, size: cell.size.slice(0, 40), color: cell.colour.slice(0, 80), unit, supplierId: Number(input.supplierId) || null });
      if (!reused) made += 1;
      lines.push({ qty: cell.qty, item: { id: item.id, sku: item.sku, product_name: name, size_label: item.size, color_name: item.color, unit_of_measure: item.unit } });
    }
    await conn.commit();
    revalidatePath("/accounting/products");
    return { ok: true, lines, made };
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error("Grid items failed", error);
    return { ok: false, message: "Could not add the items. Nothing was saved." };
  } finally {
    conn.release();
  }
}
