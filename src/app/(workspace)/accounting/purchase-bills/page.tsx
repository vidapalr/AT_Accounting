/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, owner 17:02): "All purchases": every supplier bill in one list, like the invoices list, and
 * an "Items bought" view of every item on those bills. Search by bill, supplier or item; dates; received or draft.
 * Paged with the full count and totals of everything matching (nothing cut silently). The figures come from
 * src/lib/purchase-list.ts, worked out like "Pay supplier bills". Same access as the purchases page (requireBuyer):
 * a branch login sees only bills received into its own shops.
 */
import Link from "next/link";
import { Suspense } from "react";

import { db } from "@/lib/db";
import { requireBuyer } from "@/lib/buying-access";
import { listBills, listItems, readFilter, type ListFilter } from "@/lib/purchase-list";
import { dmy, inrPaise } from "@/lib/format";
import { Badge, EmptyState, PageHeader, Tabs } from "@/components/ui";
import { cell } from "@/lib/ui/styles";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

const BASE = "/accounting/purchase-bills";
const right = { ...cell, textAlign: "right" as const, whiteSpace: "nowrap" as const };
const field = { padding: "10px 12px", fontSize: 16, borderRadius: 8, border: "1px solid #cbd5e1" };

function link(tab: string, f: ListFilter, page: number): string {
  const p = new URLSearchParams({ tab });
  if (f.q) p.set("q", f.q);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (f.status !== "all") p.set("status", f.status);
  if (page > 1) p.set("page", String(page));
  return `${BASE}?${p.toString()}`;
}

function Pager({ tab, f, page, pages, count }: { tab: string; f: ListFilter; page: number; pages: number; count: number }) {
  if (count === 0) return null;
  const first = (page - 1) * 100 + 1;
  const last = Math.min(count, page * 100);
  return (
    <p style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap", color: "#475569" }}>
      <span>Showing {first} to {last} of {count}</span>
      {page > 1 && <Link className="btn-link" href={link(tab, f, page - 1)}>← Previous</Link>}
      {page < pages && <Link className="btn-link" href={link(tab, f, page + 1)}>Next →</Link>}
    </p>
  );
}

const statusBadge = (s: string) =>
  s === "POSTED" ? <Badge tone="ok">Received</Badge> : s === "DRAFT" ? <Badge tone="wait">Draft</Badge> : <Badge>{s.charAt(0) + s.slice(1).toLowerCase()}</Badge>;

async function PurchaseBills({ searchParams }: Props) {
  const query = await searchParams;
  const buyer = await requireBuyer();
  const tab = query.tab === "items" ? "items" : "bills";
  const f = readFilter(query);
  const scope = { businessId: buyer.user.legal_business_id, divisionId: buyer.divisionId, shopsOnly: buyer.shopsOnly, shopIds: buyer.shopIds };
  const filtered = Boolean(f.q || f.from || f.to || f.status !== "all");

  const bills = tab === "bills" ? await listBills(db, scope, f) : null;
  const items = tab === "items" ? await listItems(db, scope, f) : null;
  // The tabs keep the search and dates; Tabs adds tab=… itself.
  const keep = new URLSearchParams(link(tab, f, 1).split("?")[1]);
  keep.delete("tab");
  const tabBase = keep.size ? `${BASE}?${keep.toString()}` : BASE;

  return (
    <main style={{ padding: 24, maxWidth: 1300 }}>
      <PageHeader
        title="All purchases"
        intro="Every supplier bill, like the invoices list. Open a bill to see it; the Items bought tab lists each item on the bills."
        actions={<>
          <Link className="btn-link btn-link-primary" href="/accounting/purchases">+ Buy stock</Link>
          <Link className="btn-link" href="/accounting/purchase-management">Pay supplier bills</Link>
        </>}
      />

      <Tabs base={tabBase} current={tab} tabs={[{ key: "bills", label: "Bills" }, { key: "items", label: "Items bought" }]} />

      <form method="GET" action={BASE} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", margin: "16px 0" }}>
        <input type="hidden" name="tab" value={tab} />
        <label style={{ display: "grid", gap: 4, flex: "1 1 240px" }}>
          <span>Search</span>
          <input type="search" name="q" defaultValue={f.q} maxLength={60} style={field}
            placeholder={tab === "items" ? "Item, SKU, barcode, supplier or bill" : "Supplier, bill number or our number"} />
        </label>
        <label style={{ display: "grid", gap: 4 }}><span>From</span><input type="date" name="from" defaultValue={f.from ?? ""} style={field} /></label>
        <label style={{ display: "grid", gap: 4 }}><span>To</span><input type="date" name="to" defaultValue={f.to ?? ""} style={field} /></label>
        <label style={{ display: "grid", gap: 4 }}>
          <span>Show</span>
          <select name="status" defaultValue={f.status} style={field}>
            <option value="all">All</option>
            <option value="received">Received</option>
            <option value="draft">Drafts</option>
          </select>
        </label>
        <button type="submit" style={{ padding: "11px 18px", fontSize: 16 }}>Show</button>
        {filtered && <Link className="btn-link" href={`${BASE}?tab=${tab}`}>Clear</Link>}
      </form>

      {bills && (bills.count === 0 ? (
        <EmptyState action={<Link className="btn-link btn-link-primary" href="/accounting/purchases">Buy stock</Link>}>
          {filtered ? "No bills match. Change the search or dates." : "No supplier bills yet."}
        </EmptyState>
      ) : (
        <>
          <p style={{ color: "#334155" }}>
            {bills.count} bills · total {inrPaise(bills.totals.amount)} · paid {inrPaise(bills.totals.paid ?? 0n)} · still owed {inrPaise(bills.totals.owed ?? 0n)}
          </p>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={cell}>Date</th><th style={cell}>Our number</th><th style={cell}>Supplier</th><th style={cell}>Supplier bill no.</th><th style={cell}>Place</th>
                  <th style={right}>Items</th><th style={right}>Bill total</th><th style={right}>Paid</th><th style={right}>Still owed</th><th style={cell}>Status</th>
                </tr>
              </thead>
              <tbody>
                {bills.rows.map((b) => (
                  <tr key={b.id}>
                    <td style={{ ...cell, whiteSpace: "nowrap" }}>{dmy(b.date)}</td>
                    <td style={cell}><Link href={`/accounting/purchases/${b.id}`}>{b.purchaseNo}</Link></td>
                    <td style={cell}><Link href={`/accounting/supplier-statement?supplier=${b.supplierId}`}>{b.supplier}</Link></td>
                    <td style={cell}>{b.supplierBillNo ?? "—"}</td>
                    <td style={cell}>{b.place}</td>
                    <td style={right}>{b.items}</td>
                    <td style={right} title={b.credit > 0n ? `Less returns ${inrPaise(b.credit)}` : undefined}>{inrPaise(b.total)}</td>
                    <td style={right}>{inrPaise(b.paid)}</td>
                    <td style={right}>{b.owed == null ? "—" : b.owed > 0n ? <strong>{inrPaise(b.owed)}</strong> : "Nil"}</td>
                    <td style={cell}>{statusBadge(b.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager tab={tab} f={f} page={bills.page} pages={bills.pages} count={bills.count} />
        </>
      ))}

      {items && (items.count === 0 ? (
        <EmptyState>{filtered ? "No items match. Change the search or dates." : "No items bought yet."}</EmptyState>
      ) : (
        <>
          <p style={{ color: "#334155" }}>{items.count} item lines · quantity {items.totals.quantity} · amount {inrPaise(items.totals.amount)}</p>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={cell}>Date</th><th style={cell}>Item</th><th style={cell}>SKU</th><th style={right}>Quantity</th><th style={right}>Cost each</th><th style={right}>Amount</th>
                  <th style={cell}>Supplier</th><th style={cell}>Bill</th><th style={cell}>Status</th>
                </tr>
              </thead>
              <tbody>
                {items.rows.map((r, i) => (
                  <tr key={`${r.purchaseId}-${i}`}>
                    <td style={{ ...cell, whiteSpace: "nowrap" }}>{dmy(r.date)}</td>
                    <td style={cell}>{r.item || "—"}</td>
                    <td style={cell}>{r.sku}</td>
                    <td style={right}>{r.quantity}</td>
                    <td style={right}>₹{Number(r.unitCost).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                    <td style={right}>{inrPaise(r.amount)}</td>
                    <td style={cell}><Link href={`/accounting/supplier-statement?supplier=${r.supplierId}`}>{r.supplier}</Link></td>
                    <td style={cell}><Link href={`/accounting/purchases/${r.purchaseId}`}>{r.purchaseNo}</Link></td>
                    <td style={cell}>{statusBadge(r.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager tab={tab} f={f} page={items.page} pages={items.pages} count={items.count} />
        </>
      ))}
    </main>
  );
}

export default function PurchaseBillsPage(props: Props) {
  return <Suspense fallback={<p style={{ padding: 24 }}>Loading purchases…</p>}><PurchaseBills {...props} /></Suspense>;
}
