import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { latestPrices, shopBusinessId } from "@/lib/shop";
import PublicPage from "@/components/public/PublicPage";

type Props = { params: Promise<{ code: string }> };

/**
 * What a price sticker's QR code opens on a phone: the item in the online shop when it is there, otherwise
 * its name, size, colour and price. (The billing screen reads the same code to add the item to a bill.)
 */
export default function StickerItemPage(props: Props) {
  return <Suspense fallback={null}><Content {...props} /></Suspense>;
}

async function Content({ params }: Props) {
  await connection();
  const code = decodeURIComponent((await params).code).trim().slice(0, 80);
  const businessId = await shopBusinessId();
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT v.id, v.sku, v.size_label, v.color_name, v.status, p.id AS product_id, p.product_name, p.show_in_shop, p.status AS product_status
       FROM acct_product_variants v JOIN acct_products p ON p.id = v.product_id
      WHERE v.legal_business_id = ? AND (v.barcode = ? OR v.sku = ?) LIMIT 1`,
    [businessId, code, code]
  ).catch(() => [[] as RowDataPacket[]]);
  const v = rows[0];
  if (v && Number(v.show_in_shop) === 1 && v.status === "ACTIVE" && v.product_status === "ACTIVE") redirect(`/shop/${v.product_id}`);
  const brand = await getBrand();
  if (!v) {
    return <PublicPage brand={brand} title="Item not found"><p>No item has the code {code}. Please ask at the counter.</p></PublicPage>;
  }
  const price = (await latestPrices([Number(v.id)])).get(Number(v.id)) ?? null;
  return (
    <PublicPage brand={brand} title={String(v.product_name)}>
      {[v.size_label, v.color_name].some(Boolean) ? <p>{[v.size_label, v.color_name].filter(Boolean).join(" / ")}</p> : null}
      {price !== null ? <p style={{ fontSize: 28, fontWeight: 700 }}>₹{price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</p> : null}
      <p style={{ color: "#64748b" }}>Item code {String(v.sku)}. Ask at the counter or call us to buy it.</p>
    </PublicPage>
  );
}
