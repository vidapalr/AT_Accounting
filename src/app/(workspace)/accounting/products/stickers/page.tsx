import { Suspense } from "react";
import { scopeOf, scopeSql } from "@/lib/scope";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getActiveDivisionId } from "@/lib/division-context";
import { MAX_STICKERS, stickerPlaces, stickersFor, stockForStickers } from "@/lib/sticker-data";
import TableSearch from "@/components/TableSearch";
import { stickerSteps, toText } from "@/lib/escpos";
import { Notice, PageHeader } from "@/components/ui";
import { priceSettings } from "@/lib/price-settings";
import { saveStickerPriceAction } from "@/lib/price-settings-actions";
import { SUGGESTED_CODE_WORD } from "@/lib/price-code";
import StickerPrintPanel from "@/components/print/StickerPrintPanel";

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
  // Items ticked in "Choose from stock on hand" (p_<id> = 1, n_<id> = how many).
  for (const [k, v] of Object.entries(q)) {
    const m = k.match(/^p_(\d+)$/);
    if (m && v === "1") wanted.set(Number(m[1]), Math.max(0, Math.min(MAX_STICKERS, Math.floor(Number(q[`n_${m[1]}`]) || 1))));
  }
  // Counts changed on this page (c_<variant id>).
  for (const [k, v] of Object.entries(q)) {
    const m = k.match(/^c_(\d+)$/);
    if (m && wanted.has(Number(m[1]))) wanted.set(Number(m[1]), Math.max(0, Math.min(MAX_STICKERS, Math.floor(Number(v) || 0))));
  }

  const { items } = await stickersFor(businessId, divisionId, wanted);
  const pricing = await priceSettings(businessId);
  // A branch login: only its own places.
  const places = await stickerPlaces(businessId, divisionId, scopeSql(user, "division_id", "branch_id"));
  const placeId = places.some((pl) => String(pl.id) === q.location) ? Number(q.location) : null;
  const picking = q.pick === "1" || wanted.size === 0;
  const inStock = picking ? await stockForStickers(businessId, divisionId, placeId, scopeOf(user).all ? null : places.map((pl) => pl.id)) : [];
  const word = pricing.codeWord ?? SUGGESTED_CODE_WORD;
  const back = `/accounting/products/stickers?${new URLSearchParams(Object.entries(q).filter(([k, v]) => v !== undefined && k !== "saved" && k !== "error") as [string, string][]).toString()}`;

  return (
    <main style={{ padding: 24, maxWidth: 900 }}>
      <PageHeader
        title="Price stickers"
        back={{ href: purchaseId > 0 ? `/accounting/purchases/${purchaseId}` : "/accounting/stock", label: "Back" }}
        intro={<>One sticker per piece{from ? ` from ${from}` : ""}. Each has a barcode and the price (or its secret code): scan it on the billing screen to add the item, or on the stock count screen to count it.</>}
      />
      {q.saved && <Notice tone="ok">{String(q.saved).slice(0, 300)}</Notice>}
      {q.error && <Notice tone="error">{String(q.error).slice(0, 300)}</Notice>}
      {q.result === "group-only" && <Notice tone="error">How stickers show prices is the same in every branch, so only the owner or a login for the whole group can change it.</Notice>}
      <details open={pricing.stickerShows === "CODE"} style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 12, margin: "12px 0" }}>
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>What the sticker shows: {pricing.stickerShows === "CODE" ? `secret code (${pricing.codeWord})` : "the price"}</summary>
        <form action={saveStickerPriceAction} style={{ display: "grid", gap: 10, marginTop: 10 }}>
          <input type="hidden" name="back" value={back} />
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="radio" name="shows" value="PRICE" defaultChecked={pricing.stickerShows === "PRICE"} /> The price (MRP: Rs.165)</label>
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="radio" name="shows" value="CODE" defaultChecked={pricing.stickerShows === "CODE"} /> A secret code only staff can read (Rs.165 prints as letters)</label>
          <label>Code word: 10 letters, no letter twice. Its letters stand for 1, 2, 3 … 9, 0
            <input name="code_word" defaultValue={word} maxLength={10} style={{ display: "block", padding: 8, marginTop: 4, textTransform: "uppercase", letterSpacing: 2 }} />
          </label>
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {word.split("").map((ch, i) => <span key={ch} style={{ border: "1px solid #cbd5e1", borderRadius: 4, padding: "4px 8px", fontFamily: "monospace" }}>{ch} = {(i + 1) % 10}</span>)}
          </div>
          <p style={{ color: "#475569", margin: 0 }}>Scanning the sticker still brings the real price onto the bill. Choose your own word and keep it among staff.</p>
          <div><button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer" }}>Save</button></div>
        </form>
      </details>
      {picking ? (
        <section style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 12, margin: "12px 0" }}>
          <h2 style={{ marginTop: 0 }}>Choose from stock on hand</h2>
          <form method="get" style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap", marginBottom: 12 }}>
            <input type="hidden" name="pick" value="1" />
            <label>Place
              <select name="location" defaultValue={placeId ? String(placeId) : ""} style={{ display: "block", padding: 8, marginTop: 4 }}>
                <option value="">All places</option>
                {places.map((pl) => <option key={pl.id} value={String(pl.id)}>{pl.name}</option>)}
              </select>
            </label>
            <button type="submit" className="btn-link" style={{ cursor: "pointer" }}>Show</button>
          </form>
          {inStock.length === 0 ? <p>Nothing in stock at this place.</p> : (
            <form method="get">
              {placeId ? <input type="hidden" name="location" value={String(placeId)} /> : null}
              <TableSearch />
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr>{["", "Item", "SKU", "In stock", "Stickers"].map((h) => <th key={h} style={{ textAlign: "left", padding: 6, borderBottom: "1px solid #e2e8f0" }}>{h}</th>)}</tr></thead>
                <tbody>
                  {inStock.map((it) => (
                    <tr key={it.variantId}>
                      <td style={{ padding: 6 }}><input type="checkbox" name={`p_${it.variantId}`} value="1" defaultChecked={wanted.has(it.variantId)} aria-label={`Choose ${it.name}`} style={{ width: 20, height: 20 }} /></td>
                      <td style={{ padding: 6 }}>{it.name}{it.detail ? <span style={{ color: "#64748b" }}> · {it.detail}</span> : null}</td>
                      <td style={{ padding: 6 }}>{it.sku}</td>
                      <td style={{ padding: 6 }}>{it.qty}</td>
                      <td style={{ padding: 6 }}><input name={`n_${it.variantId}`} type="number" min={1} max={MAX_STICKERS} defaultValue={String(wanted.get(it.variantId) ?? Math.min(it.qty, MAX_STICKERS))} style={{ width: 80, padding: 6 }} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p style={{ color: "#64748b", fontSize: 13 }}>Tick the items, change how many stickers if needed (it starts at the pieces in stock), then press Make stickers. Up to {MAX_STICKERS} stickers at a time.</p>
              <button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer", fontSize: 16, padding: "10px 18px" }}>Make stickers</button>
            </form>
          )}
        </section>
      ) : (
        <p><Link href="/accounting/products/stickers?pick=1">+ Choose more items from stock on hand</Link></p>
      )}
      {items.length === 0 ? (
        picking ? null : <p>No items to print.</p>
      ) : (
        <>
          <StickerPrintPanel items={items} />
          {items.some((i) => i.price === null) && <p style={{ color: "#b91c1c" }}>Some items have no selling price: set it on <Link href="/accounting/products/selling-prices">Selling prices</Link> first, or the sticker prints without a price.</p>}
          <h2 style={{ marginTop: 24 }}>How one sticker looks</h2>
          <pre style={{ background: "#f8fafc", padding: 12, width: "max-content", border: "1px solid #e2e8f0" }}>{toText(stickerSteps(items[0]))}</pre>
        </>
      )}
    </main>
  );
}
