import { Fragment } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { scopeSql } from "@/lib/scope";
import { inr } from "@/lib/reports/money";
import { cell, field, muted, bigButton } from "@/lib/ui/styles";
import { EmptyState, Field, Notice, Section, StatTile } from "@/components/ui";
import { loadStockValue } from "@/lib/stock-value-data";
import { groupTotals, qtyText, type GroupLine } from "@/lib/stock-groups";

type Row = RowDataPacket & Record<string, string | number | null>;
const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };

function Cells({ l, strong }: { l: GroupLine; strong?: boolean }) {
  return (
    <>
      <td style={{ ...right, fontWeight: strong ? 700 : 400 }}>{qtyText(l.qtyMilli)}</td>
      <td style={right}>{l.items}</td>
      <td style={{ ...right, fontWeight: strong ? 700 : 400 }}>{inr(l.costPaise)}</td>
      <td style={right}>{inr(l.sellPaise)}{l.noPrice > 0 ? <span style={muted}> ({l.noPrice} no price)</span> : null}</td>
    </>
  );
}

/**
 * Stock on hand > Totals by product group (owner, 11 Dec 2026): pieces and value of each main group (3 piece sets,
 * sarees ...) with its sub-groups under it, for every place this login may see or one place.
 */
export default async function StockByGroup({ place }: { place?: string }) {
  const user = await requireAccess("stock");
  const businessId = user.legal_business_id;
  const scope = scopeSql(user, "l.division_id", "l.branch_id");
  const [locations] = await db.execute<Row[]>(
    `SELECT l.id, l.location_name, b.branch_name FROM acct_inventory_locations l
       LEFT JOIN acct_branches b ON b.id = l.branch_id AND b.legal_business_id = l.legal_business_id
      WHERE l.legal_business_id = ? AND l.status = 'ACTIVE'${scope.sql} ORDER BY b.branch_name, l.location_name`,
    [businessId, ...scope.params]
  );
  const placeId = locations.some((l) => String(l.id) === place) ? Number(place) : null;
  const items = await loadStockValue(user, { placeId });
  const ids = [...new Set(items.map((i) => i.variantId))];
  const catOf = new Map<number, number | null>();
  if (ids.length) {
    const [v] = await db.execute<Row[]>(
      `SELECT v.id, p.category_id FROM acct_product_variants v JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id
        WHERE v.legal_business_id = ? AND v.id IN (${ids.map(() => "?").join(",")})`,
      [businessId, ...ids]
    );
    for (const r of v) catOf.set(Number(r.id), r.category_id === null ? null : Number(r.category_id));
  }
  const [cats] = await db.execute<Row[]>(`SELECT id, category_name, parent_category_id FROM acct_product_categories WHERE legal_business_id = ?`, [businessId]);
  const report = groupTotals(
    items.map((i) => ({ variantId: i.variantId, categoryId: catOf.get(i.variantId) ?? null, qtyMilli: i.qtyMilli, costPaise: i.costPaise, sellUnitPaise: i.sellUnitPaise })),
    cats.map((c) => ({ id: Number(c.id), name: String(c.category_name), parentId: c.parent_category_id === null ? null : Number(c.parent_category_id) }))
  );
  const placeName = placeId === null ? "All places you can see" : (() => { const l = locations.find((x) => Number(x.id) === placeId)!; return `${l.location_name}${l.branch_name ? ` (${l.branch_name})` : ""}`; })();

  return (
    <div style={{ padding: "0 16px" }}>
      <form method="get" action="/accounting/stock" className="no-print" style={{ display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap", marginTop: 12 }}>
        <input type="hidden" name="view" value="groups" />
        <Field label="Place">
          <select name="place" defaultValue={placeId === null ? "" : String(placeId)} style={field}>
            <option value="">All places you can see</option>
            {locations.map((l) => <option key={String(l.id)} value={String(l.id)}>{String(l.location_name)}{l.branch_name ? ` (${l.branch_name})` : ""}</option>)}
          </select>
        </Field>
        <button type="submit" className="btn-link btn-link-primary" style={bigButton}>Show</button>
      </form>

      <h2 style={{ marginTop: 16 }}>Stock by product group: {placeName}</h2>
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", margin: "12px 0" }}>
        <StatTile label="Pieces in stock" value={qtyText(report.total.qtyMilli)} note={`${report.total.items} different items`} />
        <StatTile label="Value at cost" value={inr(report.total.costPaise)} />
        <StatTile label="Value at selling price" value={inr(report.total.sellPaise)} />
      </div>
      {report.minusItems > 0 && <Notice tone="warn">{report.minusItems} item line(s) show below zero (sold before the supplier bill was entered) and are left out. Count them on Count stock.</Notice>}

      {report.groups.length === 0 ? (
        <EmptyState>No stock here yet.</EmptyState>
      ) : (
        <Section>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 600 }} data-no-filters>
              <thead><tr><th style={cell}>Product group</th><th style={right}>Pieces</th><th style={right}>Items</th><th style={right}>Value at cost</th><th style={right}>At selling price</th></tr></thead>
              <tbody>
                {report.groups.map((g) => (
                  <Fragment key={g.key}>
                    <tr style={{ background: "#f8fafc" }}>
                      <td style={{ ...cell, fontWeight: 700 }}>{g.name}</td>
                      <Cells l={g} strong />
                    </tr>
                    {g.subs.map((s) => (
                      <tr key={`${g.key}-${s.key}`}>
                        <td style={{ ...cell, paddingLeft: 32 }}>{s.name}</td>
                        <Cells l={s} />
                      </tr>
                    ))}
                  </Fragment>
                ))}
                <tr>
                  <td style={{ ...cell, fontWeight: 700 }}>Total</td>
                  <Cells l={report.total} strong />
                </tr>
              </tbody>
            </table>
          </div>
          <p style={muted}>Pieces of every size and colour added together. Sub-groups add up to their main group. Set groups on <Link href="/accounting/product-categories">Product groups</Link> and on each product.</p>
        </Section>
      )}
    </div>
  );
}
