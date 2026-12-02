import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { latestPrices, withShopBusiness } from "@/lib/shop";
import { shopBaseUrl } from "@/lib/shop-url";
import type { StickerData } from "@/lib/escpos";

type Row = RowDataPacket & Record<string, string | number | null>;

/** The most stickers one press prints (a roll is long, but a mistake should not waste it). */
export const MAX_STICKERS = 200;

/**
 * Price stickers for items: one per piece. `wanted` is variant id -> how many. The QR code holds
 * <shop address>/i/<barcode>: a phone opens the item, the billing scan box adds it to the bill.
 */
export async function stickersFor(businessId: number, divisionId: number, wanted: Map<number, number>, appBase: string): Promise<{ stickers: StickerData[]; items: Array<StickerData & { count: number; variantId: number }> }> {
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
  const base = shopBaseUrl() || appBase;
  const items = rows.map((r) => {
    const code = String(r.barcode || r.sku);
    return {
      variantId: Number(r.id), count: Math.max(0, Math.min(MAX_STICKERS, Math.floor(wanted.get(Number(r.id)) ?? 1))),
      shop: brand.shopName, name: String(r.product_name), detail: [r.size_label, r.color_name].filter(Boolean).join(" / "),
      price: prices.get(Number(r.id)) ?? null, sku: String(r.sku), code, link: `${base}/i/${encodeURIComponent(code)}`,
    };
  });
  const stickers: StickerData[] = [];
  for (const it of items) for (let i = 0; i < it.count && stickers.length < MAX_STICKERS; i++) stickers.push(it);
  return { stickers, items };
}
