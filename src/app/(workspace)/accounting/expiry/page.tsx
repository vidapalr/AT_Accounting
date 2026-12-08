import { Suspense } from "react";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { getActiveDivisionId } from "@/lib/division-context";
import { scopeOf, scopeSql } from "@/lib/scope";
import { daysToExpiry, expiryBand, expiryShort } from "@/lib/batches-core";
import { batchesForWholeDivisionAction, setBatchTrackingAction, writeOffBatchAction } from "@/lib/batch-actions";
import ConfirmButton from "@/components/ConfirmButton";
import Link from "next/link";
import { Badge, EmptyState, Notice, PageHeader, ResultNotice, Section, StatTile } from "@/components/ui";
import TableSearch from "@/components/TableSearch";
import { cell } from "@/lib/ui/styles";
import { inrShort } from "@/lib/reports/money";

type Props = { searchParams: Promise<{ result?: string; within?: string; note?: string; error?: string }> };
type Row = RowDataPacket & Record<string, string | number | null>;

const BANDS = { EXPIRED: "Expired", "30": "Within 30 days", "60": "31 to 60 days", "90": "61 to 90 days", LATER: "Later", NONE: "No date" } as const;

/**
 * Stock > Expiring soon (tracker 3.17): packs of medicine and other items with batches that expire soon or have
 * expired, per place, with their value; and the switch that gives an item batches. Each person sees only the
 * places they work in.
 */
async function Content({ searchParams }: Props) {
  const user = await requireAccess("stock");
  const q = await searchParams;
  const businessId = user.legal_business_id;
  const divisionId = await getActiveDivisionId(user);
  const within = [30, 60, 90, 180].includes(Number(q.within)) ? Number(q.within) : 90;
  const canWriteOff = canAccess(user, "returns", "EDIT");
  const canReturn = canAccess(user, "supplier_returns", "EDIT");
  const canSwitch = canAccess(user, "products", "EDIT") && scopeOf(user).all;
  const places = scopeSql(user, "l.division_id", "l.branch_id");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

  let rows: Row[] = [];
  let items: Row[] = [];
  let ready = true;
  try {
    [rows] = await db.execute<Row[]>(
      `SELECT b.id, b.batch_no, DATE_FORMAT(b.expiry_date, '%Y-%m-%d') AS expiry, CAST(b.mrp AS CHAR) AS mrp,
              p.product_name, v.sku, v.size_label, l.location_name, l.id AS location_id,
              (SELECT MAX(pm.source_id) FROM acct_stock_movements pm
                WHERE pm.legal_business_id = b.legal_business_id AND pm.batch_id = b.id
                  AND pm.source_type IN ('PURCHASE', 'PURCHASE_EDIT') AND pm.quantity_change > 0) AS purchase_id,
              CAST(SUM(m.quantity_change) AS CHAR) AS qty,
              CAST((SELECT CASE WHEN SUM(x.quantity_change) > 0
                                THEN SUM(CASE WHEN x.quantity_change > 0 THEN x.total_cost ELSE -x.total_cost END) / SUM(x.quantity_change) END
                      FROM acct_stock_movements x WHERE x.legal_business_id = m.legal_business_id AND x.location_id = m.location_id AND x.variant_id = m.variant_id) AS CHAR) AS unit_cost
         FROM acct_stock_movements m
         JOIN acct_stock_batches b ON b.id = m.batch_id AND b.legal_business_id = m.legal_business_id
         JOIN acct_product_variants v ON v.id = m.variant_id
         JOIN acct_products p ON p.id = v.product_id
         JOIN acct_inventory_locations l ON l.id = m.location_id AND l.legal_business_id = m.legal_business_id
        WHERE m.legal_business_id = ? AND l.division_id = ?${places.sql}
          AND b.expiry_date IS NOT NULL AND b.expiry_date <= DATE_ADD(?, INTERVAL ? DAY)
        GROUP BY b.id, l.id, m.variant_id
       HAVING SUM(m.quantity_change) > 0
        ORDER BY b.expiry_date, p.product_name`,
      [businessId, divisionId, ...places.params, today, within]
    );
    if (canSwitch) {
      [items] = await db.execute<Row[]>(
        `SELECT v.id, v.sku, v.size_label, v.track_batches, p.product_name FROM acct_product_variants v
           JOIN acct_products p ON p.id = v.product_id
          WHERE v.legal_business_id = ? AND v.division_id = ? AND v.status = 'ACTIVE'
          ORDER BY v.track_batches DESC, p.product_name, v.sku LIMIT 2000`,
        [businessId, divisionId]
      );
    }
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== "ER_NO_SUCH_TABLE" && code !== "ER_BAD_FIELD_ERROR") throw e;
    ready = false;
  }

  const value = (r: Row) => {
    const qty = Number(r.qty);
    const unit = r.unit_cost === null ? null : Number(r.unit_cost);
    return unit === null ? null : BigInt(Math.round(qty * unit * 100));
  };
  const expired = rows.filter((r) => expiryBand(String(r.expiry), today) === "EXPIRED");
  const soon = rows.filter((r) => expiryBand(String(r.expiry), today) !== "EXPIRED");
  const sum = (list: Row[]) => list.reduce((s, r) => s + (value(r) ?? 0n), 0n);
  const trackedCount = items.filter((i) => Number(i.track_batches) === 1).length;

  return (
    <main style={{ maxWidth: 1180 }}>
      <PageHeader
        title="Expiring soon"
        intro="Medicines and other items with batch and expiry: what expires soon and what has expired, at the places you work in. Expired packs cannot be sold or moved to a shop; return them to the supplier or write them off."
      />
      <ResultNotice result={q.result} messages={{
        on: { tone: "ok", text: "Batch and expiry switched on for that item. Buying it now asks for batch, expiry and MRP." },
        off: { tone: "info", text: "Switched off for that item. Stock already recorded by batch is kept." },
        "all-on": { tone: "ok", text: "Switched on for every item of this division." },
        missing: { tone: "error", text: "That item was not found." },
        "not-allowed": { tone: "error", text: "Only the owner or someone who changes products for the whole group can do this." },
        "no-table": { tone: "error", text: "Run database file 124_batches_expiry_mrp.sql in phpMyAdmin first." },
      }} />
      {q.note && <Notice tone="ok">{q.note.slice(0, 300)}</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 300)}</Notice>}
      {!ready && <Notice tone="warn">Run database file <strong>124_batches_expiry_mrp.sql</strong> in phpMyAdmin to keep stock by batch and expiry.</Notice>}

      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", margin: "12px 0" }}>
        <StatTile label="Expired, still on the shelf" value={inrShort(sum(expired))} note={`${expired.length} batch${expired.length === 1 ? "" : "es"}`} />
        <StatTile label={`Expiring within ${within} days`} value={inrShort(sum(soon))} note={`${soon.length} batch${soon.length === 1 ? "" : "es"}`} />
      </div>

      <Section title="Batches" aside={
        <form style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <label>Show up to
            <select name="within" defaultValue={String(within)} style={{ marginLeft: 6, padding: 6 }}>
              {[30, 60, 90, 180].map((d) => <option key={d} value={d}>{d} days</option>)}
            </select>
          </label>
          <button type="submit" className="btn-link">Show</button>
        </form>
      }>
        {rows.length === 0 ? <EmptyState>Nothing expires within {within} days. Good.</EmptyState> : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", width: "100%" }}>
              <thead><tr>{["Item", "Batch", "Expiry", "Place", "How many", "MRP", "Value at cost", "", ...(canWriteOff || canReturn ? ["What to do"] : [])].map((h) => <th key={h} style={{ ...cell, textAlign: "left" }}>{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => {
                  const band = expiryBand(String(r.expiry), today);
                  const days = daysToExpiry(String(r.expiry), today);
                  return (
                    <tr key={`${r.id}-${r.location_id}`}>
                      <td style={cell}>{r.product_name}{r.size_label ? ` / ${r.size_label}` : ""} <span style={{ color: "#64748b" }}>({r.sku})</span></td>
                      <td style={cell}>{r.batch_no}</td>
                      <td style={cell}>{expiryShort(String(r.expiry))}</td>
                      <td style={cell}>{r.location_name}</td>
                      <td style={{ ...cell, textAlign: "right" }}>{Number(r.qty).toLocaleString("en-IN")}</td>
                      <td style={{ ...cell, textAlign: "right" }}>{r.mrp ? `₹${Number(r.mrp).toLocaleString("en-IN")}` : "—"}</td>
                      <td style={{ ...cell, textAlign: "right" }}>{value(r) === null ? "—" : inrShort(value(r)!)}</td>
                      <td style={cell}>
                        {band === "EXPIRED"
                          ? <Badge tone="bad">Expired</Badge>
                          : <Badge tone={band === "30" ? "wait" : "info"}>{BANDS[band]}{days !== null ? ` (${days} day${days === 1 ? "" : "s"})` : ""}</Badge>}
                      </td>
                      {(canWriteOff || canReturn) && (
                        <td style={cell}><div style={{ display: "grid", gap: 6, minWidth: 150 }}>
                          {canReturn && r.purchase_id !== null && (
                            <Link className="btn-link" href={`/accounting/supplier-returns?purchase=${r.purchase_id}&location=${r.location_id}&batch=${r.id}`}>Return to supplier</Link>
                          )}
                          {canWriteOff && (
                            <form action={writeOffBatchAction} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                              <input type="hidden" name="batch_id" value={String(r.id)} />
                              <input type="hidden" name="location_id" value={String(r.location_id)} />
                              <input name="quantity" inputMode="decimal" placeholder={`All ${Number(r.qty)}`} aria-label="How many to write off" style={{ width: 70, padding: 6 }} />
                              <ConfirmButton label="Write off" question={`Write off batch ${r.batch_no} of ${r.product_name} at ${r.location_name}? The stock goes down and the cost is a loss.`} />
                            </form>
                          )}
                        </div></td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {canSwitch && ready && (
        <Section title="Items with batch and expiry" aside={
          <form action={batchesForWholeDivisionAction}><button type="submit" className="btn-link">Switch on for every item of this division</button></form>
        }>
          <div id="items" />
          <p style={{ color: "#64748b" }}>
            {trackedCount} of {items.length} items have it. Switch it on for medicines, cosmetics, food: anything with a batch and expiry on the pack.
            Clothes and similar items do not need it.
          </p>
          {items.length === 0 ? <EmptyState>No items in this division yet.</EmptyState> : (
            <>
              <TableSearch placeholder="Find an item…" />
              <table style={{ borderCollapse: "collapse", width: "100%" }}>
                <tbody>
                  {items.map((i) => {
                    const on = Number(i.track_batches) === 1;
                    return (
                      <tr key={String(i.id)}>
                        <td style={cell}>{i.product_name}{i.size_label ? ` / ${i.size_label}` : ""} <span style={{ color: "#64748b" }}>({i.sku})</span></td>
                        <td style={cell}>{on ? <Badge tone="ok">Has batch and expiry</Badge> : <span style={{ color: "#64748b" }}>No batches</span>}</td>
                        <td style={cell}>
                          <form action={setBatchTrackingAction}>
                            <input type="hidden" name="variant_id" value={String(i.id)} />
                            <input type="hidden" name="on" value={on ? "0" : "1"} />
                            <button type="submit" className="btn-link">{on ? "Switch off" : "Switch on"}</button>
                          </form>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </Section>
      )}
    </main>
  );
}

export default function Page(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
