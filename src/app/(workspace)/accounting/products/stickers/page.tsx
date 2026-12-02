import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getActiveDivisionId } from "@/lib/division-context";
import { publicBase } from "@/lib/agent-site";
import { MAX_STICKERS, stickersFor } from "@/lib/sticker-data";
import { stickerSteps, toText } from "@/lib/escpos";
import { PageHeader } from "@/components/ui";
import ThermalPrintButton from "@/components/print/ThermalPrintButton";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

/**
 * Price stickers for the 58 mm printer: from a purchase (one per piece received) or for one SKU. Each sticker has
 * the item, size / colour, price, SKU and a QR code: scan it on the billing screen to add the item.
 */
export default function StickersPage(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}

async function Content({ searchParams }: Props) {
  const user = await requireAccess("products");
  const businessId = user.legal_business_id;
  const divisionId = await getActiveDivisionId(user);
  const q = await searchParams;
  const purchaseId = Number(q.purchase);
  const wanted = new Map<number, number>();
  let from = "";
  if (Number.isSafeInteger(purchaseId) && purchaseId > 0) {
    const [lines] = await db.execute<RowDataPacket[]>(
      `SELECT l.variant_id, SUM(l.quantity) AS qty, MAX(h.purchase_no) AS purchase_no FROM acct_purchase_lines l
         JOIN acct_purchase_headers h ON h.id = l.purchase_id AND h.legal_business_id = l.legal_business_id
        WHERE l.legal_business_id = ? AND l.purchase_id = ? AND h.division_id = ? GROUP BY l.variant_id`,
      [businessId, purchaseId, divisionId]
    ).catch(() => [[] as RowDataPacket[]]);
    for (const l of lines) wanted.set(Number(l.variant_id), Math.ceil(Number(l.qty)));
    from = lines[0]?.purchase_no ? `purchase ${String(lines[0].purchase_no)}` : "";
  }
  const variant = Number(q.variant);
  if (Number.isSafeInteger(variant) && variant > 0) wanted.set(variant, Number(q.count) || 1);
  // Counts changed on this page (c_<variant id>).
  for (const [k, v] of Object.entries(q)) {
    const m = k.match(/^c_(\d+)$/);
    if (m && wanted.has(Number(m[1]))) wanted.set(Number(m[1]), Math.max(0, Math.min(MAX_STICKERS, Math.floor(Number(v) || 0))));
  }

  const { stickers, items } = await stickersFor(businessId, divisionId, wanted, await publicBase());
  const pages = stickers.map(stickerSteps);

  return (
    <main style={{ padding: 24, maxWidth: 900 }}>
      <PageHeader
        title="Price stickers"
        back={{ href: purchaseId > 0 ? `/accounting/purchases/${purchaseId}` : "/accounting/products", label: "Back" }}
        intro={<>One sticker per piece{from ? ` from ${from}` : ""}. Each has the price and a QR code: scan it on the billing screen to add the item, or with a phone camera to see the item.</>}
      />
      {items.length === 0 ? (
        <p>No items to print. Open this page from a purchase (Print price stickers) or from a SKU on the Products page.</p>
      ) : (
        <>
          <form method="get" style={{ marginBottom: 16 }}>
            {purchaseId > 0 && <input type="hidden" name="purchase" value={purchaseId} />}
            {variant > 0 && <input type="hidden" name="variant" value={variant} />}
            <table style={{ borderCollapse: "collapse", width: "100%" }}>
              <thead><tr>{["Item", "SKU", "Price", "Stickers"].map((h) => <th key={h} style={{ textAlign: "left", padding: 8, borderBottom: "1px solid #e2e8f0" }}>{h}</th>)}</tr></thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.variantId}>
                    <td style={{ padding: 8 }}>{it.name}{it.detail ? ` · ${it.detail}` : ""}</td>
                    <td style={{ padding: 8 }}>{it.sku}</td>
                    <td style={{ padding: 8 }}>{it.price !== null ? `₹${it.price.toLocaleString("en-IN")}` : <span style={{ color: "#b91c1c" }}>No price yet</span>}</td>
                    <td style={{ padding: 8 }}><input name={`c_${it.variantId}`} defaultValue={it.count} inputMode="numeric" style={{ width: 70, padding: 6 }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button type="submit" className="btn-link" style={{ marginTop: 8 }}>Use these numbers</button>
          </form>
          <ThermalPrintButton pages={pages} label={`Print ${stickers.length} sticker${stickers.length === 1 ? "" : "s"} on the small printer`} title="Price stickers" />
          {items.some((i) => i.price === null) && <p style={{ color: "#b91c1c" }}>Some items have no selling price: set it on <Link href="/accounting/products/selling-prices">Selling prices</Link> first, or the sticker prints without a price.</p>}
          <h2 style={{ marginTop: 24 }}>How one sticker looks</h2>
          <pre style={{ background: "#f8fafc", padding: 12, width: "max-content", border: "1px solid #e2e8f0" }}>{toText(stickerSteps(stickers[0] ?? items[0]))}</pre>
        </>
      )}
    </main>
  );
}
