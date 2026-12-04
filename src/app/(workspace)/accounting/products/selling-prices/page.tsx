import TableSearch from "@/components/TableSearch";
import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { saveSellingPricesAction } from "@/lib/selling-price-actions";
import { loadPriceOverrides } from "@/lib/selling-price-data";
import { cell } from "@/lib/ui/styles";
import { priceSettings } from "@/lib/price-settings";
import { savePriceRulesAction } from "@/lib/price-settings-actions";

type Props = { searchParams: Promise<{ result?: string; why?: string }> };

const MESSAGES: Record<string, { ok: boolean; text: string }> = {
  saved: { ok: true, text: "Prices saved." },
  invalid: { ok: false, text: "A price was not a valid amount. Use numbers like 1499 or 1499.50. Nothing was saved." },
  order: { ok: false, text: "A minimum price is higher than its maximum price. Nothing was saved." },
  failed: { ok: false, text: "Could not save. Nothing was changed." },
  "rules-saved": { ok: true, text: "Saved. Stock bought or moved from now on gets prices from these percentages." },
  "not-ready": { ok: false, text: "Not set up yet. Ask Claude for the database file named 060_selling_prices." },
};

const box: React.CSSProperties = { padding: 8, width: 100, border: "1px solid #cbd5e1", borderRadius: 6 };
const inr = (n: number | null) => (n === null ? "—" : `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);

async function Content({ searchParams }: Props) {
  const user = await requireAccess("products");
  const { result, why } = await searchParams;
  const rounded = /^rounded-(\d+)$/.exec(result ?? "");
  const msg = rounded ? { ok: true, text: `Saved. ${rounded[1]} items got new prices from their cost; bills, stickers and stock moves use them now.` } : result === "markup" ? { ok: false, text: (why ?? "Check the percentages.").slice(0, 200) } : result ? MESSAGES[result] : undefined;
  const businessId = user.legal_business_id;
  const { roundStep, markups } = await priceSettings(businessId);

  let ready = true;
  let rows: RowDataPacket[] = [];
  try {
    await db.execute("SELECT 1 FROM acct_selling_prices LIMIT 1");
    [rows] = await db.execute<RowDataPacket[]>(
      `SELECT v.id, v.sku, v.size_label, v.color_name, p.product_name,
              (SELECT tl.min_selling_price FROM acct_stock_transfer_lines tl JOIN acct_stock_transfers t ON t.id = tl.transfer_id AND t.legal_business_id = tl.legal_business_id
                WHERE tl.variant_id = v.id AND t.legal_business_id = v.legal_business_id AND t.status = 'RECEIVED' ORDER BY t.received_at DESC, t.id DESC LIMIT 1) AS stock_min,
              (SELECT tl.max_selling_price FROM acct_stock_transfer_lines tl JOIN acct_stock_transfers t ON t.id = tl.transfer_id AND t.legal_business_id = tl.legal_business_id
                WHERE tl.variant_id = v.id AND t.legal_business_id = v.legal_business_id AND t.status = 'RECEIVED' ORDER BY t.received_at DESC, t.id DESC LIMIT 1) AS stock_max,
              (SELECT tl.suggested_selling_price FROM acct_stock_transfer_lines tl JOIN acct_stock_transfers t ON t.id = tl.transfer_id AND t.legal_business_id = tl.legal_business_id
                WHERE tl.variant_id = v.id AND t.legal_business_id = v.legal_business_id AND t.status = 'RECEIVED' ORDER BY t.received_at DESC, t.id DESC LIMIT 1) AS stock_sug
         FROM acct_product_variants v
         JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id
        WHERE v.legal_business_id = ? AND v.status = 'ACTIVE' AND p.status = 'ACTIVE'
        ORDER BY p.product_name, v.size_label, v.color_name LIMIT 1000`,
      [businessId]
    );
  } catch {
    ready = false;
  }
  const own = ready ? await loadPriceOverrides(businessId) : new Map();
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

  return (
    <div style={{ maxWidth: 1100, padding: 24 }}>
      <nav style={{ marginBottom: 12 }}><Link href="/accounting/products">← Products</Link></nav>
      <h1>Selling prices</h1>
      <TableSearch includeInputs />
      <p style={{ color: "#475569" }}>
        When stock is moved to a shop, the minimum and maximum prices are worked out from the cost with the percentages below, rounded up.
        Here you can set your own prices for any product size/colour at any time. The usual price is what the bill starts with,
        the minimum is the warning level on a bill, and the maximum is the price shown in the online shop.
        Leave a box empty to keep the price that came with the stock. Clear all three to go back to the automatic prices.
        Quantity prices (4 or more, 10 or more) are on their own page.
      </p>
      <form action={savePriceRulesAction} style={{ display: "grid", gap: 12, padding: 16, border: "1px solid #e2e8f0", borderRadius: 8, margin: "12px 0" }}>
        <strong>How prices are worked out from cost</strong>
        <div style={{ display: "flex", gap: 16, alignItems: "end", flexWrap: "wrap" }}>
          <label>Minimum price: cost +
            <span style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 4 }}><input name="min_pct" inputMode="numeric" required defaultValue={String(markups.minPct)} style={{ ...box, width: 80 }} />%</span>
          </label>
          <label>Maximum price: cost +
            <span style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 4 }}><input name="max_pct" inputMode="numeric" required defaultValue={String(markups.maxPct)} style={{ ...box, width: 80 }} />%</span>
          </label>
          <label>Round up to
            <select name="round_step" defaultValue={String(roundStep)} style={{ display: "block", padding: 8, marginTop: 4 }}>
              <option value="5">Next ₹5 (162 becomes 165)</option>
              <option value="10">Next ₹10 (162 becomes 170)</option>
              <option value="1">Next whole rupee (161.70 becomes 162)</option>
              <option value="0">No rounding</option>
            </select>
          </label>
        </div>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" name="apply_all" value="1" style={{ width: 18, height: 18 }} />
          Change all items now: work out every item&apos;s minimum and maximum again from its cost, and round its usual price
        </label>
        <span style={{ color: "#64748b", fontSize: 13 }}>Without the tick, only stock bought or moved from now on gets the new prices. Cost includes 1% handling.</span>
        <div><button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer" }}>Save</button></div>
      </form>
      {msg && <p role={msg.ok ? "status" : "alert"} style={{ color: msg.ok ? "#166534" : "#b91c1c" }}>{msg.text}</p>}
      {!ready ? (
        <p role="alert">Not set up yet. Ask Claude for the database file named 060_selling_prices.</p>
      ) : (
        <form action={saveSellingPricesAction}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", width: "100%" }}>
              <thead>
                <tr>
                  <th style={cell}>Product</th><th style={cell}>Size / colour</th>
                  <th style={cell}>From stock (min / max / usual)</th>
                  <th style={cell}>Your minimum ₹</th><th style={cell}>Your maximum ₹</th><th style={cell}>Your usual price ₹</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const id = Number(r.id);
                  const o = own.get(id);
                  return (
                    <tr key={id}>
                      <td style={cell}>{String(r.product_name)}</td>
                      <td style={cell}>{[r.size_label, r.color_name].filter(Boolean).join(", ") || String(r.sku)}</td>
                      <td style={cell}>{inr(n(r.stock_min))} / {inr(n(r.stock_max))} / {inr(n(r.stock_sug))}</td>
                      <td style={cell}><input name={`min_${id}`} inputMode="decimal" defaultValue={o?.min == null ? "" : String(o.min)} placeholder="from stock" style={box} /></td>
                      <td style={cell}><input name={`max_${id}`} inputMode="decimal" defaultValue={o?.max == null ? "" : String(o.max)} placeholder="from stock" style={box} /></td>
                      <td style={cell}><input name={`sug_${id}`} inputMode="decimal" defaultValue={o?.suggested == null ? "" : String(o.suggested)} placeholder="from stock" style={box} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p><button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer", fontSize: 16 }}>Save prices</button></p>
        </form>
      )}
    </div>
  );
}

export default function SellingPricesPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
