import { Suspense } from "react";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { divisionTrade, getActiveDivisionId } from "@/lib/division-context";
import { asTrade, tradeParts } from "@/lib/trade-types";
import { loadPriceOverrides } from "@/lib/selling-price-data";
import { buyingPlaces } from "@/lib/buying-access";
import { getBrand } from "@/lib/brand";
import { EmptyState, Notice, PageHeader, ResultNotice, Section } from "@/components/ui";
import { cell } from "@/lib/ui/styles";
import { dmy } from "@/lib/format";
import { inrShort, toPaise } from "@/lib/reports/money";
import PurchaseDraftForm from "../purchases/PurchaseDraftForm";
import styles from "../purchases/purchases.module.css";

type Props = { searchParams: Promise<{ result?: string; no?: string }> };
type Row = RowDataPacket & Record<string, string | number | null>;

async function Content({ searchParams }: Props) {
  const user = await requireAccess("purchases");
  const q = await searchParams;
  const businessId = user.legal_business_id;
  const divisionId = await getActiveDivisionId(user);
  const brand = await getBrand();
  const tradeType = asTrade(await divisionTrade(businessId, divisionId));
  const trade = tradeParts(tradeType);

  const places = (await buyingPlaces(user, divisionId, false)).map((l) => ({
    id: Number(l.id), location_code: l.location_code,
    location_name: l.location_type === "RETAIL" ? `${l.location_name} (shop)` : l.location_name,
  }));
  const [skus] = await db.execute<Row[]>(
    `SELECT v.id, v.sku, p.product_name, v.size_label, v.color_name, v.unit_of_measure
       FROM acct_product_variants v
       JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id AND p.division_id = v.division_id
      WHERE v.legal_business_id = ? AND v.division_id = ? AND v.status = 'ACTIVE' AND p.status = 'ACTIVE'
      ORDER BY p.product_name, v.sku`,
    [businessId, divisionId]
  );
  const [categories] = await db.execute<Row[]>(
    `SELECT id, category_name FROM acct_product_categories WHERE legal_business_id = ? AND division_id = ? AND status = 'ACTIVE' ORDER BY category_name`,
    [businessId, divisionId]
  );
  // Investors whose agreement covers some place of this division (the save checks it covers the chosen place).
  const [agreements] = await db.execute<Row[]>(
    `SELECT a.id, a.agreement_no, a.profit_share_percentage, p.full_name, b.branch_name, d.name AS division_name
       FROM acct_funding_agreements a
       JOIN acct_funding_parties p ON p.id = a.party_id AND p.legal_business_id = a.legal_business_id
       LEFT JOIN acct_branches b ON b.id = a.branch_id
       LEFT JOIN acct_divisions d ON d.id = a.division_id
      WHERE a.legal_business_id = ? AND a.status = 'ACTIVE' AND (a.division_id IS NULL OR a.division_id = ?)
      ORDER BY p.full_name, a.agreement_no`,
    [businessId, divisionId]
  );
  const owners = [
    { value: "OWNER", label: `${brand.groupName} (the owner)` },
    ...agreements.map((a) => ({
      value: `AGR:${a.id}`,
      label: `${a.full_name}: ${a.branch_name ?? a.division_name ?? "whole group"} (${a.agreement_no}${a.profit_share_percentage ? `, ${Number(a.profit_share_percentage)}%` : ""})`,
    })),
  ];
  const prices: Record<number, string> = {};
  for (const [variantId, p] of await loadPriceOverrides(businessId)) if (p.suggested != null) prices[variantId] = p.suggested.toFixed(2);

  let entries: Row[] = [];
  let ready = true;
  try {
    [entries] = await db.execute<Row[]>(
      `SELECT o.entry_no, DATE_FORMAT(o.entry_date, '%Y-%m-%d') AS d, o.line_count, CAST(o.total_cost AS CHAR) AS total,
              l.location_name, COALESCE(f.full_name, 'Owner') AS whose
         FROM acct_opening_stock o
         JOIN acct_inventory_locations l ON l.id = o.location_id
         LEFT JOIN acct_funding_parties f ON f.id = o.funding_party_id
        WHERE o.legal_business_id = ? AND o.division_id = ? AND o.status = 'POSTED'
        ORDER BY o.id DESC LIMIT 100`,
      [businessId, divisionId]
    );
  } catch (e) {
    if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e;
    ready = false;
  }

  return (
    <main className={styles.page}>
      <PageHeader
        title="Opening stock"
        intro="Stock already on the shelf with no supplier bill (a shop starting on the app, or stock you brought in yourself). Pick the place, type each item with how many and roughly what one cost. It goes into that place's stock straight away. In the books its value is money you (or the investor you choose) put in; no supplier is owed."
      />
      <ResultNotice result={q.result} messages={{
        saved: { tone: "ok", text: `Added to stock${q.no ? ` (${q.no})` : ""}. It can be sold now.` },
        invalid: { tone: "error", text: "Check the date (not in the future) and the item lines: each needs an item, how many and a cost (0 if not known)." },
        place: { tone: "error", text: "Choose a shop or main store of this division." },
        owner: { tone: "error", text: "That investor has no active agreement for this place on that date. Choose the owner or another investor." },
        batch: { tone: "error", text: "Medicines (items with batch and expiry) need the batch number and expiry date from the pack on every line." },
        items: { tone: "error", text: "One of the items is not active, or a count of pieces has decimals." },
        number: { tone: "error", text: "The entry number could not be made. Check the branch and division letters on Branches." },
        "no-table": { tone: "error", text: "Run database file 122_opening_stock.sql in phpMyAdmin first. Nothing was saved." },
        busy: { tone: "error", text: "Someone saved opening stock at the same moment. Press Add to stock again." },
        failed: { tone: "error", text: "It could not be saved. Nothing was changed." },
      }} />
      {!ready && <Notice tone="warn">Run database file <strong>122_opening_stock.sql</strong> in phpMyAdmin before entering opening stock.</Notice>}
      {places.length === 0 && <Notice tone="warn">This division has no shop or main store yet. Open Branches and press Finish set-up.</Notice>}

      <section id="purchase-entry" className={styles.card}>
        <h2>Add stock on the shelf</h2>
        <PurchaseDraftForm
          opening={{ owners }}
          words={tradeType === "CLOTHING" ? undefined : { sizeWord: trade.sizeWord, sizeHint: trade.sizeHint, colourWord: trade.colourWord, colourHint: trade.colourHint }}
          grid={trade.sizeColourGrid}
          batches={trade.batchExpiry}
          suppliers={[]}
          locations={places}
          skus={skus.map((s) => ({ id: Number(s.id), sku: String(s.sku), product_name: String(s.product_name), size_label: s.size_label as string | null, color_name: s.color_name as string | null, unit_of_measure: String(s.unit_of_measure) }))}
          categories={categories.map((c) => ({ id: Number(c.id), name: String(c.category_name) }))}
          prices={prices}
        />
      </section>

      <Section title="Opening stock entered">
        {entries.length === 0 ? <EmptyState>None yet.</EmptyState> : (
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead><tr>{["Number", "Date", "Place", "Whose", "Items", "Value"].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
            <tbody>
              {entries.map((e) => (
                <tr key={String(e.entry_no)}>
                  <td style={cell}>{e.entry_no}</td><td style={cell}>{dmy(String(e.d))}</td><td style={cell}>{e.location_name}</td>
                  <td style={cell}>{e.whose}</td><td style={cell}>{e.line_count}</td><td style={{ ...cell, textAlign: "right" }}>{inrShort(toPaise(e.total))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </main>
  );
}

export default function Page(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
