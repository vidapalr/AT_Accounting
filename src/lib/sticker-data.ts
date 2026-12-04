import "server-only";

import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { latestPrices, withShopBusiness } from "@/lib/shop";
import { nextBarcode } from "@/lib/codes";
import type { StickerData } from "@/lib/escpos";
import { priceSettings } from "@/lib/price-settings";
import { priceToCode } from "@/lib/price-code";

type Row = RowDataPacket & Record<string, string | number | null>;

/** The most stickers one press prints (a roll is long, but a mistake should not waste it). */
export const MAX_STICKERS = 200;

/**
 * Price stickers for items: one per piece. `wanted` is variant id -> how many. The barcode on the sticker is the
 * item's own barcode number (EAN-13); an item without one is given its next number now (codes are automatic).
 */
export async function stickersFor(businessId: number, divisionId: number, wanted: Map<number, number>): Promise<{ stickers: StickerData[]; items: Array<StickerData & { count: number; variantId: number }> }> {
  const ids = [...wanted.keys()].filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 100);
  if (ids.length === 0) return { stickers: [], items: [] };
  const [rows] = await db.query<Row[]>(
    `SELECT v.id, v.sku, v.barcode, v.size_label, v.color_name, p.product_name
       FROM acct_product_variants v JOIN acct_products p ON p.id = v.product_id
      WHERE v.legal_business_id = ? AND v.division_id = ? AND v.id IN (?)`,
    [businessId, divisionId, ids]
  );
  const prices = await withShopBusiness(businessId, () => latestPrices(ids));
  const brand = await getBrand(businessId);
  const pricing = await priceSettings(businessId);
  const codeFor = (price: number | null) => (pricing.stickerShows === "CODE" && pricing.codeWord && price !== null ? priceToCode(price, pricing.codeWord) : null);
  for (const r of rows) {
    if (r.barcode) continue;
    // One at a time, re-checked, so two people printing at once never get the same number.
    for (let tries = 0; tries < 3 && !r.barcode; tries++) {
      const code = await nextBarcode(db);
      const [done] = await db.execute<ResultSetHeader>(
        `UPDATE acct_product_variants SET barcode = ? WHERE id = ? AND legal_business_id = ? AND barcode IS NULL
            AND NOT EXISTS (SELECT 1 FROM (SELECT id FROM acct_product_variants WHERE barcode = ?) x)`,
        [code, r.id, businessId, code]
      );
      if (done.affectedRows === 1) r.barcode = code;
    }
  }
  const items = rows.map((r) => {
    const code = String(r.barcode || r.sku);
    return {
      variantId: Number(r.id), count: Math.max(0, Math.min(MAX_STICKERS, Math.floor(wanted.get(Number(r.id)) ?? 1))),
      shop: brand.shopName, name: String(r.product_name), detail: [r.size_label, r.color_name].filter(Boolean).join(" / "),
      price: prices.get(Number(r.id)) ?? null, priceCode: codeFor(prices.get(Number(r.id)) ?? null), sku: String(r.sku), code,
    };
  });
  const stickers: StickerData[] = [];
  for (const it of items) for (let i = 0; i < it.count && stickers.length < MAX_STICKERS; i++) stickers.push(it);
  return { stickers, items };
}
