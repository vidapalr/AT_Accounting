import { Suspense } from "react";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { setLowStockLevelAction } from "@/lib/stock-count-actions";
import { cell, box, field } from "@/lib/ui/styles";
import { capRows } from "@/lib/list-cap";
import { LOW_PAGE_SIZE, loadLowStock } from "@/lib/low-stock-data";
import { whatsappParts } from "@/lib/share-text";
import { todayInIndia } from "@/lib/reports/money";
import { loadFestivalPlans } from "@/lib/festival-data";
import { addFestivalAction, removeFestivalAction } from "@/lib/festival-actions";
import ConfirmButton from "@/components/ConfirmButton";

const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

type Props = { searchParams: Promise<{ q?: string; page?: string; saved?: string; error?: string }> };
type Row = RowDataPacket & Record<string, string | number | null>;

const n = (v: string | number | null) => String(Number(v ?? 0));
const name = (r: Row) => [r.product_name, r.size_label, r.color_name].filter(Boolean).join(" · ");

async function LowStockContent({ searchParams }: Props) {
  const user = await requireAccess("stock");
  const businessId = user.legal_business_id;
  const query = await searchParams;
  const search = (query.q ?? "").trim().slice(0, 60);

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.55, review 11): the reorder list in pages of 300 (Next / Previous), a download of
   * the full list, and WhatsApp in whole-item parts. Before: the first 300 only, the rest out of reach, and the
   * WhatsApp text cut at 1,500 characters (items could be lost mid-line). Now: every item can be seen, downloaded
   * and shared.
   */
  const pageNo = /^[1-9]\d{0,4}$/.test(query.page ?? "") ? Number(query.page) : 1;
  const lowAll = await loadLowStock(user, (pageNo - 1) * LOW_PAGE_SIZE, LOW_PAGE_SIZE + 1);
  const { rows: low, more: lowMore } = capRows(lowAll, LOW_PAGE_SIZE);
  const firstNo = (pageNo - 1) * LOW_PAGE_SIZE + 1;

  const like = `%${search}%`;
  const [setup] = await db.execute<Row[]>(
    `SELECT v.id, v.sku, v.size_label, v.color_name, v.low_stock_level, p.product_name
       FROM acct_product_variants v
       JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id
      WHERE v.legal_business_id = ? AND v.status = 'ACTIVE'
        ${search ? "AND (p.product_name LIKE ? OR v.sku LIKE ? OR v.barcode = ?)" : ""}
      ORDER BY (v.low_stock_level IS NULL), p.product_name, v.sku LIMIT 40`,
    search ? [businessId, like, like, search] : [businessId]
  );

  // 4.5 (23 Dec 2026, Ravi Shanker Vidapalapati): festival suggestions and the owner's festival list.
  const today = todayInIndia();
  const { festivals, plans } = await loadFestivalPlans(user, today);
  const isOwner = user.role === "GROUP_OWNER";

  const back = `/accounting/low-stock${search ? `?q=${encodeURIComponent(search)}` : ""}`;
  const shareParts = whatsappParts(`Items to reorder${pageNo > 1 || lowMore ? `, ${firstNo} to ${firstNo + low.length - 1}` : ""}`,
    low.map((r) => `${name(r)} (${r.sku}) at ${r.location_name}: ${n(r.qty)} left`));
  const pageLink = (to: number) => `/accounting/low-stock?page=${to}${search ? `&q=${encodeURIComponent(search)}` : ""}`;

  return (
    <main style={{ padding: 24, maxWidth: 1000 }}>
      <h1>Running low</h1>
      <p style={{ color: "#64748b" }}>
        Items at or below the minimum you set. Set a minimum for each item you always want in stock.
      </p>
      {query.saved && <p style={{ color: "#166534" }}>{query.saved.slice(0, 300)}</p>}
      {query.error && <p style={{ color: "#b91c1c" }}>{query.error.slice(0, 300)}</p>}

      <section style={box}>
        <h2>Reorder list{low.length > 0 ? ` (${firstNo} to ${firstNo + low.length - 1}${lowMore ? ", more on the next page" : ""})` : ""}</h2>
        <p style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "0 0 10px" }}>
          {pageNo > 1 && <a className="btn-link" href={pageLink(pageNo - 1)}>← Previous {LOW_PAGE_SIZE}</a>}
          {lowMore && <a className="btn-link" href={pageLink(pageNo + 1)}>Next {LOW_PAGE_SIZE} →</a>}
          {(low.length > 0 || pageNo > 1) && <a className="btn-link" href="/api/low-stock">Download the full list (Excel)</a>}
        </p>
        <table style={{ borderCollapse: "collapse", width: "100%" }}>
          <thead><tr><th style={cell}>Item</th><th style={cell}>Place</th><th style={cell}>Left</th><th style={cell}>Minimum</th></tr></thead>
          <tbody>
            {low.map((r) => (
              <tr key={`${r.id}-${r.location_id}`}>
                <td style={cell}>{name(r)} <span style={{ color: "#64748b" }}>({r.sku})</span></td>
                <td style={cell}>{r.location_name}</td>
                <td style={{ ...cell, color: Number(r.qty) <= 0 ? "#b91c1c" : "#92400e" }}>{n(r.qty)}</td>
                <td style={cell}>{n(r.low_stock_level)}</td>
              </tr>
            ))}
            {/* Author: Ravi Shanker Vidapalapati (14 Dec 2026, tracker 1.59, review D4 on 11): an empty later page is not "nothing is running low". */}
            {low.length === 0 && pageNo === 1 && <tr><td style={cell} colSpan={4}>Nothing is running low. Set minimums below to start.</td></tr>}
            {low.length === 0 && pageNo > 1 && <tr><td style={cell} colSpan={4}>No more items on this page (some were restocked). <a href={pageLink(1)}>Go back to the first page</a>.</td></tr>}
          </tbody>
        </table>
        {shareParts.length > 0 && (
          <p style={{ marginTop: 12, display: "flex", gap: 10, flexWrap: "wrap" }}>
            {shareParts.map((text, i) => (
              <a key={i} className="btn-link" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
                {/* Tracker 1.59: says it is this page's items; the full list is the Excel download. */}
                {`Send items ${firstNo} to ${firstNo + low.length - 1} on WhatsApp${shareParts.length > 1 ? ` (part ${i + 1} of ${shareParts.length})` : ""}`}
              </a>
            ))}
          </p>
        )}
      </section>


      {/* 4.5 (23 Dec 2026, Ravi Shanker Vidapalapati): festival-aware reorder suggestions with their assumptions. */}
      <section style={box} id="festivals">
        <h2>Festivals coming up</h2>
        {festivals === null ? (
          <p style={{ color: "#b91c1c" }}>Festival dates need the database file 154. Run it, then reload.</p>
        ) : plans.length === 0 ? (
          <p style={{ color: "#64748b" }}>No festival in the next 45 days{festivals.length === 0 ? ". Add festival dates below to get suggestions before each one" : ""}.</p>
        ) : plans.map((p) => (
          <div key={p.festival.id} style={{ marginBottom: 16 }}>
            <h3 style={{ margin: "8px 0" }}>{p.festival.name}: {shortDate(p.festival.startsOn)} to {shortDate(p.festival.endsOn)}{p.daysUntil > 0 ? ` (in ${p.daysUntil} days)` : " (on now)"}</h3>
            <p style={{ color: "#64748b", margin: "4px 0" }}>
              Compared with last year {shortDate(p.lastYear.startsOn)} to {shortDate(p.lastYear.endsOn)}
              {p.lastYear.fromList ? " (from your list)" : " (same dates a year back: add last year's dates if the festival moved)"}.
              Suggestion = enough until the festival at today&apos;s pace, plus the festival days at last year&apos;s festival lift, less what is in stock.
            </p>
            {p.suggestions.length === 0 ? (
              <p>Nothing extra to order: nothing sold in last year&apos;s window, or stock already covers it.</p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 640 }}>
                  <thead><tr><th style={cell}>Item</th><th style={cell}>In stock</th><th style={cell}>Needed</th><th style={cell}>Order</th><th style={cell}>Why</th></tr></thead>
                  <tbody>
                    {p.suggestions.map((s) => (
                      <tr key={s.variantId}>
                        <td style={cell}>{s.name}</td>
                        <td style={cell}>{s.onHand}</td>
                        <td style={cell}>{s.needed}</td>
                        <td style={{ ...cell, fontWeight: 700 }}>{s.suggest}</td>
                        <td style={{ ...cell, color: "#64748b", fontSize: 14 }}>{s.basis}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ))}

        {festivals !== null && (
          <>
            <h3>Festival and season dates</h3>
            <p style={{ color: "#64748b", margin: "4px 0" }}>Enter each year&apos;s dates (festivals move). Keep last year&apos;s too: they are what this year is compared with.</p>
            {festivals.length > 0 && (
              <table style={{ borderCollapse: "collapse", width: "100%", marginBottom: 12 }}>
                <thead><tr><th style={cell}>Festival</th><th style={cell}>From</th><th style={cell}>To</th>{isOwner && <th style={cell}></th>}</tr></thead>
                <tbody>
                  {festivals.map((f) => (
                    <tr key={f.id}>
                      <td style={cell}>{f.name}</td><td style={cell}>{shortDate(f.startsOn)}</td><td style={cell}>{shortDate(f.endsOn)}</td>
                      {isOwner && (
                        <td style={cell}>
                          <form action={removeFestivalAction}>
                            <input type="hidden" name="id" value={f.id} />
                            <ConfirmButton label="Remove" question={`Remove ${f.name} (${shortDate(f.startsOn)}) from the list?`} />
                          </form>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {isOwner && (
              <form action={addFestivalAction} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
                <label>Festival<input name="name" required maxLength={80} placeholder="e.g. Diwali" style={{ ...field, display: "block", width: 200 }} /></label>
                <label>From<input name="starts_on" type="date" required style={{ ...field, display: "block" }} /></label>
                <label>To<input name="ends_on" type="date" required style={{ ...field, display: "block" }} /></label>
                <button type="submit" className="btn-link" style={{ cursor: "pointer", fontSize: 16, padding: "10px 20px" }}>Add festival</button>
              </form>
            )}
          </>
        )}
      </section>

      <section style={box}>
        <h2>Set the minimum for an item</h2>
        <form method="get" style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <input name="q" defaultValue={search} placeholder="Find an item" style={{ ...field, width: 240 }} />
          <button type="submit" className="btn-link" style={{ cursor: "pointer", fontSize: 16, padding: "10px 20px" }}>Search</button>
        </form>
        <table style={{ borderCollapse: "collapse", width: "100%" }}>
          <thead><tr><th style={cell}>Item</th><th style={cell}>Keep at least</th><th style={cell}></th></tr></thead>
          <tbody>
            {setup.map((r) => (
              <tr key={String(r.id)}>
                <td style={cell}>{name(r)} <span style={{ color: "#64748b" }}>({r.sku})</span></td>
                <td colSpan={2} style={cell}>
                  <form action={setLowStockLevelAction} style={{ display: "flex", gap: 8 }}>
                    <input type="hidden" name="variant_id" value={String(r.id)} />
                    <input type="hidden" name="back" value={back} />
                    <input name="level" inputMode="decimal" defaultValue={r.low_stock_level === null ? "" : n(r.low_stock_level)} placeholder="e.g. 5" style={{ ...field, width: 100 }} aria-label={`Minimum for ${r.sku}`} />
                    <button type="submit" className="btn-link" style={{ cursor: "pointer", fontSize: 16, padding: "10px 20px" }}>Save</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}

export default function LowStockPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <LowStockContent {...props} />
    </Suspense>
  );
}
