
"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { nextCode, nextBarcode, nextReadableSku, supplierShortCode } from "@/lib/codes";
import { skuBase } from "@/lib/readable-codes";
import { requireAccess, requireGroupWideChange } from "@/lib/auth";
import { getActiveDivisionId } from "@/lib/division-context";
import { insertProduct, insertVariant } from "@/lib/product-master-core";

const PAGE = "/accounting/products";

function field(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function id(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}


function go(result: string): never {
  redirect(`${PAGE}?result=${encodeURIComponent(result)}`);
}

export async function createProductAction(
  form: FormData
): Promise<void> {
  const user = await requireAccess("products");
  const DIVISION_ID = await getActiveDivisionId(user);
  const businessId = user.legal_business_id;

  const categoryId = id(field(form, "category_id"));
  const code = await nextCode(db, { table: "acct_products", column: "product_code", prefix: "PRD-", width: 4, where: "legal_business_id = ?", params: [businessId] });
  const name = field(form, "product_name");
  const brand = field(form, "brand_name");
  const fabric = field(form, "fabric");
  const design = field(form, "design_name");
  const description = field(form, "description");

  if (
    categoryId === null ||
    !/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code) ||
    name.length < 2 ||
    name.length > 180 ||
    brand.length > 120 ||
    fabric.length > 100 ||
    design.length > 120 ||
    description.length > 500
  ) {
    go("invalid-product");
  }

  const conn = await db.getConnection();
  let outcome = "failed";

  try {
    await conn.beginTransaction();

    const [business] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_legal_businesses
       WHERE id = ? FOR UPDATE`,
      [businessId]
    );

    const [categories] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_product_categories
       WHERE id = ?
         AND legal_business_id = ?
         AND division_id = ?
         AND status = 'ACTIVE'`,
      [categoryId, businessId, DIVISION_ID]
    );

    if (business.length !== 1 || categories.length !== 1) {
      outcome = "invalid-category";
    } else {
      const [duplicates] = await conn.execute<RowDataPacket[]>(
        `SELECT id FROM acct_products
         WHERE legal_business_id = ?
           AND division_id = ?
           AND product_code = ?`,
        [businessId, DIVISION_ID, code]
      );

      if (duplicates.length > 0) {
        outcome = "duplicate-product";
      } else {
        await insertProduct(conn, {
          businessId, divisionId: DIVISION_ID, userId: user.id, categoryId: categoryId!, name,
          brand, fabric, design, description,
        });
        await conn.commit();
        outcome = "product-created";
      }
    }

    if (outcome !== "product-created") {
      await conn.rollback();
    }
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error("Create product failed", error);
  } finally {
    conn.release();
  }

  if (outcome === "product-created") {
    revalidatePath(PAGE);
  }

  go(outcome);
}

export async function createProductVariantAction(
  form: FormData
): Promise<void> {
  const user = await requireAccess("products");
  const DIVISION_ID = await getActiveDivisionId(user);
  const businessId = user.legal_business_id;

  const productId = id(field(form, "product_id"));
  const size = field(form, "size_label");
  const color = field(form, "color_name");
  // Readable SKU (owner, 4 Dec 2026): KURTA-M-RED (no supplier when the item is added here).
  const [prod] = productId === null ? [[] as RowDataPacket[]] : await db.execute<RowDataPacket[]>(`SELECT product_name FROM acct_products WHERE legal_business_id = ? AND id = ?`, [businessId, productId]);
  const sku = await nextReadableSku(db, businessId, { name: String(prod[0]?.product_name ?? "Item"), size, colour: color });
  const barcode = await nextBarcode(db);
  const designCode = field(form, "design_code") || (await nextCode(db, { table: "acct_product_variants", column: "design_code", prefix: "DSN-", width: 4, where: "legal_business_id = ?", params: [businessId] }));
  const unit = field(form, "unit_of_measure");

  if (
    productId === null ||
    !/^[A-Z0-9][A-Z0-9_-]{1,59}$/.test(sku) ||
    barcode.length > 80 ||
    size.length > 40 ||
    color.length > 80 ||
    designCode.length > 80 ||
    !["PCS", "SET", "METER"].includes(unit)
  ) {
    go("invalid-variant");
  }

  const conn = await db.getConnection();
  let outcome = "failed";

  try {
    await conn.beginTransaction();

    const [business] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_legal_businesses
       WHERE id = ? FOR UPDATE`,
      [businessId]
    );

    const [products] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_products
       WHERE id = ?
         AND legal_business_id = ?
         AND division_id = ?
         AND status = 'ACTIVE'`,
      [productId, businessId, DIVISION_ID]
    );

    if (business.length !== 1 || products.length !== 1) {
      outcome = "invalid-product";
    } else {
      const [duplicates] = await conn.execute<RowDataPacket[]>(
        `SELECT id
         FROM acct_product_variants
         WHERE legal_business_id = ?
           AND (
             sku = ?
             OR (barcode IS NOT NULL AND barcode = ?)
           )
         LIMIT 1`,
        [businessId, sku, barcode]
      );

      if (duplicates.length > 0) {
        outcome = "duplicate-sku";
      } else {
        await insertVariant(conn, {
          businessId, divisionId: DIVISION_ID, userId: user.id, productId: productId!,
          size, color, unit: unit as "PCS" | "SET" | "METER", designCode,
        });
        await conn.commit();
        outcome = "variant-created";
      }
    }

    if (outcome !== "variant-created") {
      await conn.rollback();
    }
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error("Create product variant failed", error);
  } finally {
    conn.release();
  }

  if (outcome === "variant-created") {
    revalidatePath(PAGE);
  }

  go(outcome);
}

/**
 * Correct a product's details (a spelling mistake in the name, the fabric, the design or the brand). The code and
 * every size / colour, barcode and stock stay the same; bills already made keep the name they were printed with.
 */
export async function updateProductAction(form: FormData): Promise<void> {
  const user = await requireAccess("products");
  const divisionId = await getActiveDivisionId(user);
  const businessId = user.legal_business_id;
  const productId = id(field(form, "product_id"));
  const name = field(form, "product_name").replace(/\s+/g, " ");
  const brand = field(form, "brand_name");
  const fabric = field(form, "fabric");
  const design = field(form, "design_name");
  if (productId === null || name.length < 2 || name.length > 180 || brand.length > 120 || fabric.length > 100 || design.length > 120) go("invalid-edit");

  let outcome = "failed";
  try {
    const [before] = await db.execute<RowDataPacket[]>(
      `SELECT product_name, brand_name, fabric, design_name FROM acct_products WHERE id = ? AND legal_business_id = ? AND division_id = ?`,
      [productId, businessId, divisionId]
    );
    if (!before[0]) {
      outcome = "invalid-edit";
    } else {
      await db.execute(
        `UPDATE acct_products SET product_name = ?, brand_name = ?, fabric = ?, design_name = ? WHERE id = ? AND legal_business_id = ? AND division_id = ?`,
        [name, brand || null, fabric || null, design || null, productId, businessId, divisionId]
      );
      await db.execute(
        `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'PRODUCT_EDITED', 'PRODUCT', ?, ?)`,
        [businessId, user.id, productId, JSON.stringify({ before: before[0], after: { product_name: name, brand_name: brand || null, fabric: fabric || null, design_name: design || null } })]
      );
      outcome = "product-edited";
    }
  } catch (error) {
    console.error("Edit product failed", error);
  }
  if (outcome === "product-edited") {
    revalidatePath(PAGE);
    revalidatePath("/shop");
  }
  go(outcome);
}

/**
 * Correct one size / colour (SKU) of a product: its size, colour, design code, unit or whether it is still sold.
 * The SKU code and barcode stay (they are on labels and bills). The unit can only change while the item has
 * never moved in stock, and a size / colour the product already has cannot be made twice.
 */
export async function updateProductVariantAction(form: FormData): Promise<void> {
  const user = await requireAccess("products");
  const divisionId = await getActiveDivisionId(user);
  const businessId = user.legal_business_id;
  const variantId = id(field(form, "variant_id"));
  const size = field(form, "size_label").replace(/\s+/g, " ");
  const color = field(form, "color_name").replace(/\s+/g, " ");
  const design = field(form, "design_code");
  const unit = field(form, "unit_of_measure");
  const status = field(form, "status") === "INACTIVE" ? "INACTIVE" : "ACTIVE";
  if (variantId === null || size.length > 40 || color.length > 80 || design.length > 80 || !["PCS", "SET", "METER"].includes(unit)) go("invalid-sku-edit");

  let outcome = "failed";
  try {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT id, product_id, size_label, color_name, design_code, unit_of_measure, status FROM acct_product_variants
        WHERE id = ? AND legal_business_id = ? AND division_id = ?`,
      [variantId, businessId, divisionId]
    );
    const before = rows[0];
    if (!before) {
      outcome = "invalid-sku-edit";
    } else {
      const [same] = await db.execute<RowDataPacket[]>(
        `SELECT id FROM acct_product_variants WHERE legal_business_id = ? AND product_id = ? AND id <> ?
           AND COALESCE(LOWER(size_label), '') = LOWER(?) AND COALESCE(LOWER(color_name), '') = LOWER(?) LIMIT 1`,
        [businessId, before.product_id, variantId, size, color]
      );
      const [moved] = unit !== before.unit_of_measure
        ? await db.execute<RowDataPacket[]>(`SELECT id FROM acct_stock_movements WHERE legal_business_id = ? AND variant_id = ? LIMIT 1`, [businessId, variantId])
        : [[]];
      if (same.length) outcome = "duplicate-size-colour";
      else if ((moved as RowDataPacket[]).length) outcome = "unit-locked";
      else {
        await db.execute(
          `UPDATE acct_product_variants SET size_label = ?, color_name = ?, design_code = ?, unit_of_measure = ?, status = ?
            WHERE id = ? AND legal_business_id = ? AND division_id = ?`,
          [size || null, color || null, design || null, unit, status, variantId, businessId, divisionId]
        );
        await db.execute(
          `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'SKU_EDITED', 'VARIANT', ?, ?)`,
          [businessId, user.id, variantId, JSON.stringify({ before, after: { size_label: size || null, color_name: color || null, design_code: design || null, unit_of_measure: unit, status } })]
        );
        outcome = "sku-edited";
      }
    }
  } catch (error) {
    console.error("Edit SKU failed", error);
  }
  if (outcome === "sku-edited") {
    revalidatePath(PAGE);
    revalidatePath("/shop");
  }
  go(outcome);
}

/**
 * Gives every item the readable SKU once (owner, 4 Dec 2026): name, size, colour and the short code of the supplier
 * it was last bought from (KURTA-M-RED-SR). Barcodes stay the same, so stickers already printed still scan.
 * Items whose SKU is already in the new style are left alone.
 */
export async function renameAllSkusAction(): Promise<void> {
  const user = await requireGroupWideChange("products", "/accounting/products");
  const businessId = user.legal_business_id;
  const conn = await db.getConnection();
  let renamed = 0;
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [items] = await conn.execute<RowDataPacket[]>(
      `SELECT v.id, v.sku, v.size_label, v.color_name, p.product_name
         FROM acct_product_variants v JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id
        WHERE v.legal_business_id = ? ORDER BY v.id`, [businessId]);
    const [bought] = await conn.execute<RowDataPacket[]>(
      `SELECT l.variant_id, h.supplier_id FROM acct_purchase_lines l
         JOIN acct_purchase_headers h ON h.id = l.purchase_id AND h.legal_business_id = l.legal_business_id
        WHERE l.legal_business_id = ? ORDER BY h.invoice_date DESC, h.id DESC`, [businessId]);
    const supplierOf = new Map<number, number>();
    for (const b of bought) if (!supplierOf.has(Number(b.variant_id))) supplierOf.set(Number(b.variant_id), Number(b.supplier_id));
    const shortOf = new Map<number, string>();
    for (const it of items) {
      const supplierId = supplierOf.get(Number(it.id)) ?? null;
      if (supplierId !== null && !shortOf.has(supplierId)) shortOf.set(supplierId, await supplierShortCode(conn, businessId, supplierId));
      const parts = { name: String(it.product_name), size: it.size_label as string | null, colour: it.color_name as string | null, supplier: supplierId === null ? "" : shortOf.get(supplierId) };
      const base = skuBase(parts);
      const current = String(it.sku).toUpperCase();
      if (current === base || new RegExp(`^${base}-[0-9]+$`).test(current)) continue;
      const sku = await nextReadableSku(conn, businessId, parts, Number(it.id));
      await conn.execute(`UPDATE acct_product_variants SET sku = ? WHERE legal_business_id = ? AND id = ?`, [sku, businessId, Number(it.id)]);
      renamed += 1;
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'SKUS_MADE_READABLE', 'BUSINESS', ?, ?)`,
      [businessId, user.id, businessId, JSON.stringify({ renamed })]);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  redirect(`${PAGE}?result=skus-renamed-${renamed}`);
}
