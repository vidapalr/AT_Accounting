import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getBrand } from "@/lib/brand";
import { businessSetting } from "@/lib/business-settings";
import { todayInIndia } from "@/lib/format";
import { scopeSql } from "@/lib/scope";
import { loadStockValue } from "@/lib/stock-value-data";
import { valueRows } from "@/lib/stock-value-core";
import { PageHeader } from "@/components/ui";
import StockValueList, { type WireRow } from "@/components/stock/StockValueList";

type Props = { searchParams: Promise<{ view?: string; division?: string; place?: string }> };
type Row = RowDataPacket & Record<string, string | number | null>;

/**
 * Stock > Stock value (owner, 9 Dec 2026): every item with its quantity and value, for the whole company (every
 * shop and the warehouse as one line per item) or place by place. Values: at cost, at today's buying price, at
 * selling price, and cost + a % (labelled as not the stock value). Copies ask which values; the bank copy is at cost.
 */
async function Content({ searchParams }: Props) {
  const user = await requireAccess("reports");
  const businessId = user.legal_business_id;
  const q = await searchParams;
  const mode = q.view === "place" ? "place" : "company";
  const idOf = (v?: string) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null; };
  const divisionId = idOf(q.division);
  const placeId = idOf(q.place);

  const scope = scopeSql(user, "l.division_id", "l.branch_id");
  const [places] = await db.execute<Row[]>(
    `SELECT l.id, l.location_name, d.name AS division FROM acct_inventory_locations l JOIN acct_divisions d ON d.id = l.division_id
      WHERE l.legal_business_id = ? AND l.status = 'ACTIVE'${scope.sql} ORDER BY d.name, l.location_name`,
    [businessId, ...scope.params]
  );
  const divisions = [...new Map(places.map((p) => [String(p.division), p])).keys()];
  const [divRows] = await db.execute<Row[]>(`SELECT id, name FROM acct_divisions WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY name`, [businessId]);
  const divs = divRows.filter((d) => divisions.includes(String(d.name)));
  const placeOk = placeId !== null && places.some((p) => Number(p.id) === placeId);

  const rows = valueRows(await loadStockValue(user, { divisionId, placeId: placeOk ? placeId : null }), mode);
  const wire: WireRow[] = rows.map((r) => ({
    key: r.key, variantId: r.variantId, sku: r.sku, name: r.name, place: r.place, qty: String(r.qtyMilli), cost: String(r.costPaise),
    unitCost: r.unitCostPaise === null ? null : String(r.unitCostPaise), latest: r.latestPaise === null ? null : String(r.latestPaise),
    selling: r.sellingPaise === null ? null : String(r.sellingPaise), minus: r.minus,
  }));
  const where = placeOk ? String(places.find((p) => Number(p.id) === placeId)?.location_name)
    : divisionId ? String(divs.find((d) => Number(d.id) === divisionId)?.name ?? "One division") : "Whole company";
  const brand = await getBrand(businessId);
  const bankEmail = await businessSetting(businessId, "bank_manager_email").catch(() => "");
  const link = (v: Partial<Record<"view" | "division" | "place", string | null>>) => {
    const p = new URLSearchParams();
    const next = { view: mode, division: divisionId ? String(divisionId) : null, place: placeOk ? String(placeId) : null, ...v };
    for (const [k, val] of Object.entries(next)) if (val && !(k === "view" && val === "company")) p.set(k, val);
    return `/accounting/stock-value${p.size ? `?${p}` : ""}`;
  };

  return (
    <main style={{ maxWidth: 1200 }}>
      <PageHeader
        title="Stock value"
        intro="Every item in stock with its value. Whole company adds every shop and the warehouse into one line per item; By place shows each shop separately. Stock at cost is what the books hold, and it is the value banks use."
      />
      <form method="get" action="/accounting/stock-value" className="no-print" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
        <div style={{ display: "flex", gap: 6 }}>
          <Link className={`btn-link${mode === "company" ? " btn-link-primary" : ""}`} href={link({ view: "company" })}>Whole company</Link>
          <Link className={`btn-link${mode === "place" ? " btn-link-primary" : ""}`} href={link({ view: "place" })}>By place</Link>
        </div>
        <input type="hidden" name="view" value={mode} />
        <label>Division<br />
          <select name="division" defaultValue={divisionId ? String(divisionId) : ""} style={{ padding: 8 }}>
            <option value="">All divisions</option>
            {divs.map((d) => <option key={String(d.id)} value={String(d.id)}>{d.name}</option>)}
          </select>
        </label>
        <label>Place<br />
          <select name="place" defaultValue={placeOk ? String(placeId) : ""} style={{ padding: 8 }}>
            <option value="">All places</option>
            {places.map((p) => <option key={String(p.id)} value={String(p.id)}>{p.location_name} ({p.division})</option>)}
          </select>
        </label>
        <button type="submit" className="btn-link">Show</button>
      </form>
      <StockValueList rows={wire} mode={mode} divisionId={divisionId} placeId={placeOk ? placeId : null} where={where}
        company={brand.groupName} asOn={todayInIndia()} bankEmail={bankEmail} />
    </main>
  );
}

export default function Page(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
