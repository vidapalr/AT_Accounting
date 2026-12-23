import { Suspense } from "react";
import { cumulative } from "@/lib/running-total";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import OtherSideNote from "@/components/accounting/OtherSideNote";
import PrintButton from "@/components/PrintButton";
import PrintHeader from "@/components/PrintHeader";
import { todayInIndia } from "@/lib/reports/money";
import { normalizePhone } from "@/lib/customer-phone";
import { loadBillTrails, loadSupplierAgeing, loadSupplierBalances, loadSupplierEvents } from "@/lib/supplier-ledger";
import { ageDues, buildStatement } from "@/lib/supplier-statement";
import { canAccess } from "@/lib/access";
import { loadCustomerEntries, loadOtherSide } from "@/lib/party-link";
import { getBrand } from "@/lib/brand";
import { cell, box } from "@/lib/ui/styles";

type Props = { searchParams: Promise<{ supplier?: string }> };
type Row = RowDataPacket & Record<string, string | number | null>;

const rupees = (p: bigint) => {
  const neg = p < 0n;
  const abs = neg ? -p : p;
  const whole = (abs / 100n).toLocaleString("en-IN");
  return `${neg ? "-" : ""}₹${whole}.${String(abs % 100n).padStart(2, "0")}`;
};
const pieces = (milli: bigint) => { const whole = milli / 1000n; const part = milli % 1000n; return part === 0n ? String(whole) : `${whole}.${String(part).padStart(3, "0").replace(/0+$/, "")}`; };
const prettyDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

const right: React.CSSProperties = { ...cell, textAlign: "right" };

const LABEL = {
  BILL: "Purchase bill",
  PAYMENT: "Payment made",
  RETURN: "Goods returned (debit note)",
  REFUND: "Refund received",
} as const;

function balanceWords(balance: bigint): string {
  if (balance > 0n) return `You owe ${rupees(balance)}`;
  if (balance < 0n) return `Supplier owes you ${rupees(-balance)}`;
  return "Square";
}

async function StatementContent({ searchParams }: Props) {
  const user = await requireAccess("supplier_returns");
  const brand = await getBrand();
  const businessId = user.legal_business_id;
  const query = await searchParams;
  const today = todayInIndia();

  if (query.supplier !== undefined) {
    if (!/^[1-9]\d*$/.test(query.supplier)) notFound();
    const supplierId = Number(query.supplier);
    const [suppliers] = await db.execute<Row[]>(
      `SELECT id, supplier_name, gstin, mobile, whatsapp_number, credit_days
       FROM acct_suppliers WHERE id = ? AND legal_business_id = ?`,
      [supplierId, businessId]
    );
    const supplier = suppliers[0];
    if (!supplier) notFound();

    const [events, trails] = await Promise.all([loadSupplierEvents(db, businessId, supplierId), loadBillTrails(db, businessId, supplierId)]);
    const { rows: supplierRows, balance: supplierBalance } = buildStatement(events);
    // Same person is also a customer: show both sides in one statement, with one running net.
    const other = canAccess(user, "both_sides") ? await loadOtherSide(db, businessId, { supplierId }) : null;
    const customerEntries = other ? await loadCustomerEntries(db, businessId, other.customerId) : [];
    type Line = { date: string; what: string; ref: string; effect: bigint; side: "S" | "C"; order: number; paidFrom?: string };
    const lines: Line[] = [
      ...supplierRows.map((r, i) => ({ date: r.date, what: LABEL[r.kind], ref: r.ref, effect: r.effect, side: "S" as const, order: i, paidFrom: r.paidFrom })),
      ...customerEntries.map((e, i) => ({
        date: e.date,
        what: e.kind === "INVOICE" ? "Sale bill (they owe us)" : "Payment received from them",
        ref: e.ref,
        effect: e.kind === "INVOICE" ? -e.amount : e.amount,
        side: "C" as const,
        order: 100000 + i,
      })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
    const runs = cumulative(lines.map((l) => l.effect));
    const rows = lines.map((l, i) => ({ ...l, balance: runs[i] }));
    const running = runs.length ? runs[runs.length - 1] : 0n;
    const balance = other ? running : supplierBalance;
    const bills = events.filter((e) => e.kind === "BILL").map((e) => ({ date: e.date, amount: e.amount }));
    const reductions = events.reduce(
      (s, e) => (e.kind === "PAYMENT" || e.kind === "RETURN" ? s + e.amount : e.kind === "REFUND" ? s - e.amount : s),
      0n
    );
    const ageing = ageDues(bills, reductions, today);

    const phone = normalizePhone(String(supplier.whatsapp_number ?? "")) ?? normalizePhone(String(supplier.mobile ?? ""));
    const message =
      `Hello ${supplier.supplier_name}, this is ${brand.shopName}. As on ${prettyDate(today)}, ` +
      (balance > 0n
        ? `our account shows ${rupees(balance)} payable to you.`
        : balance < 0n
          ? `our account shows ${rupees(-balance)} due from you (credit for returned goods).`
          : `our account with you is square.`) +
      ` Please confirm if this matches your books.`;
    const waLink = phone ? `https://wa.me/91${phone}?text=${encodeURIComponent(message)}` : null;

    return (
      <main style={{ padding: 24, maxWidth: 1000 }}>
        <PrintHeader title={`Account statement: ${supplier.supplier_name}`} subtitle={`As on ${prettyDate(today)}`} />
        <h1 className="no-print">{supplier.supplier_name}</h1>
        <OtherSideNote businessId={businessId} role={user.role} supplierId={supplierId} />
        <p style={{ fontSize: 20 }}>
          <strong>{balanceWords(supplierBalance)}</strong>{other ? <span style={{ color: "#475569", fontSize: 16 }}> as supplier. After what they owe us as a customer: <strong>{balanceWords(balance)}</strong></span> : null}
          {supplier.gstin ? <span style={{ color: "#64748b", fontSize: 14 }}> · GSTIN {supplier.gstin}</span> : null}
        </p>

        {ageing.totalDue > 0n && (
          <section style={box}>
            <h2>How old is what you owe?</h2>
            <div style={{ overflowX: "auto" }}>
              <table style={{ borderCollapse: "collapse", minWidth: 480 }}>
                <thead><tr>{["Up to 30 days", "31 to 60 days", "61 to 90 days", "Over 90 days", "Total"].map((h) => <th key={h} style={right}>{h}</th>)}</tr></thead>
                <tbody>
                  <tr>
                    <td style={right}>{rupees(ageing.upTo30)}</td>
                    <td style={right}>{rupees(ageing.from31to60)}</td>
                    <td style={right}>{rupees(ageing.from61to90)}</td>
                    <td style={right}>{rupees(ageing.over90)}</td>
                    <td style={right}><strong>{rupees(ageing.totalDue)}</strong></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p style={{ color: "#64748b", fontSize: 13 }}>Payments and returns are counted against the oldest bills first.</p>
          </section>
        )}

        <section style={box}>
          <h2>Every entry{other ? " (supplier and customer together)" : ""}</h2>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
              <thead>
                <tr>
                  <th style={cell}>Date</th><th style={cell}>What</th><th style={cell}>Reference</th>
                  {/* Tracker 1.80 (20 Dec 2026): which account paid; for your eyes, not on the printed statement. */}
                  <th style={cell} className="no-print">Paid from</th>
                  <th style={right}>You owe more</th><th style={right}>You owe less</th><th style={right}>{other ? "Net balance" : "Balance"}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td style={cell}>{prettyDate(r.date)}</td>
                    <td style={cell}>{r.what}</td>
                    <td style={cell}>{r.ref}</td>
                    <td style={cell} className="no-print">{r.paidFrom ?? ""}</td>
                    <td style={right}>{r.effect > 0n ? rupees(r.effect) : ""}</td>
                    <td style={right}>{r.effect < 0n ? rupees(-r.effect) : ""}</td>
                    <td style={right}>{balanceWords(r.balance)}</td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td style={cell} colSpan={7}>Nothing recorded with this supplier yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        {/* Tracker 1.80 (20 Dec 2026), Ravi Shanker Vidapalapati: where each bill's pieces went from where they were
            received (oldest pieces first, item by item). For your eyes, not on the printed statement. */}
        <section style={box} className="no-print">
          <h2>Where this stock went</h2>
          {/* Review D25-F04 (21 Dec 2026): pieces that left before any receipt covered them are shown, never put on a bill. */}
          {trails.flatMap((p) => p.unmatched.map((u, i) => (
            <p key={`${p.place}-u-${i}`} role="alert" style={{ background: "#fdf3e1", border: "1px solid #f0d9a8", borderRadius: 8, padding: "8px 12px" }}>
              {pieces(u.qtyMilli)} of {u.item} left {p.place} on {prettyDate(u.date)} ({u.kind === "SENT" ? `sent to ${u.to}` : u.kind === "SOLD" ? "sold" : u.kind === "RETURNED" ? "returned" : u.kind === "CORRECTED" ? "bill corrected" : "stock count"}, {u.ref || "no reference"}) before any receipt of them was recorded. They are not counted on any bill below; check the receipt dates.
            </p>
          )))}
          {trails.every((p) => p.trails.length === 0) ? <p style={{ color: "#64748b" }}>No received stock from this supplier yet.</p> : trails.map((p) => p.trails.map((t) => (
            <div key={`${p.place}-${t.billRef}`} style={{ marginBottom: 14 }}>
              <h3 style={{ margin: "8px 0" }}>{t.billRef}: {pieces(t.receivedQtyMilli)} received at {p.place} ({rupees(t.receivedCostPaise)})</h3>
              <table style={{ width: "100%", borderCollapse: "collapse" }} data-no-filters>
                <thead><tr><th style={cell}>Date</th><th style={cell}>Went to</th><th style={cell}>Reference</th><th style={right}>Pieces</th><th style={right}>Cost</th></tr></thead>
                <tbody>
                  {t.steps.map((s, i) => (
                    <tr key={i}>
                      <td style={cell}>{prettyDate(s.date)}</td>
                      <td style={cell}>{s.kind === "SENT" ? `Sent to ${s.to}` : s.kind === "SOLD" ? `Sold at ${p.place}` : s.kind === "RETURNED" ? "Returned to the supplier" : s.kind === "CORRECTED" ? "Quantity corrected on the bill" : "Stock count change"}</td>
                      <td style={cell}>{s.ref}</td>
                      <td style={right}>{pieces(s.qtyMilli)}</td>
                      <td style={right}>{rupees(s.costPaise)}</td>
                    </tr>
                  ))}
                  <tr><td style={cell} colSpan={3}><strong>Still at {p.place}</strong></td><td style={right}><strong>{pieces(t.leftQtyMilli)}</strong></td><td style={right}><strong>{rupees(t.leftCostPaise)}</strong></td></tr>
                </tbody>
              </table>
            </div>
          )))}
          <p style={{ color: "#64748b", fontSize: 13 }}>Pieces are matched oldest first, item by item, at the place they were received. Pieces a branch later sends on show on that branch&rsquo;s own records.</p>
        </section>

        <nav className="no-print" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <PrintButton label="Print statement" />
          {waLink && <a className="btn-link btn-link-primary" href={waLink} target="_blank" rel="noreferrer">Send on WhatsApp</a>}
          <Link className="btn-link" href="/accounting/supplier-returns">Return goods</Link>
          <Link className="btn-link btn-link-primary" href={`/accounting/pay-supplier?supplier=${supplierId}`}>Pay this supplier</Link>
          <Link className="btn-link" href="/accounting/purchase-management">Pay supplier bills</Link>
          <Link className="btn-link" href="/accounting/supplier-statement">All suppliers</Link>
        </nav>
        {!phone && <p className="no-print" style={{ color: "#64748b" }}>Add a mobile number on the Suppliers page to send this on WhatsApp.</p>}
      </main>
    );
  }

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (23 Dec 2026, tracker 4.10): the list also shows how old what we owe is, with the oldest at the top. Before:
   * only bills, paid, returned and balance; the age was on each supplier's own page only.
   */
  const [balances, ageing] = await Promise.all([loadSupplierBalances(db, businessId), loadSupplierAgeing(db, businessId, today)]);
  const [suppliers] = await db.execute<Row[]>(
    `SELECT id, supplier_name FROM acct_suppliers WHERE legal_business_id = ? ORDER BY supplier_name`,
    [businessId]
  );
  const list = suppliers
    .map((s) => ({ id: Number(s.id), name: String(s.supplier_name), b: balances.get(Number(s.id)) }))
    .filter((s) => s.b !== undefined)
    .map((s) => ({ ...s, a: ageing.get(s.id) }))
    .sort((x, y) => Number((y.a?.over90 ?? 0n) - (x.a?.over90 ?? 0n)) || Number((y.a?.from61to90 ?? 0n) - (x.a?.from61to90 ?? 0n)) || x.name.localeCompare(y.name));
  const age = (pick: (a: NonNullable<(typeof list)[number]["a"]>) => bigint) => list.reduce((t, s) => t + (s.a ? pick(s.a) : 0n), 0n);
  const totalOwe = list.reduce((sum, s) => (s.b!.balance > 0n ? sum + s.b!.balance : sum), 0n);
  const totalOwed = list.reduce((sum, s) => (s.b!.balance < 0n ? sum - s.b!.balance : sum), 0n);

  return (
    <main style={{ padding: 24, maxWidth: 1000 }}>
      <h1>Supplier statement</h1>
      <p style={{ fontSize: 18 }}>
        You owe suppliers <strong>{rupees(totalOwe)}</strong>
        {totalOwed > 0n && <> · Suppliers owe you <strong>{rupees(totalOwed)}</strong></>}
      </p>
      <section style={box}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 900 }}>
            <thead>
              <tr>
                <th style={cell}>Supplier</th><th style={right}>Bills</th><th style={right}>Paid</th>
                <th style={right}>Returned</th><th style={right}>Balance</th>
                <th style={right}>Up to 30 days</th><th style={right}>31–60</th><th style={right}>61–90</th><th style={right}>Over 90</th><th style={cell}></th>
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id}>
                  <td style={cell}><strong>{s.name}</strong></td>
                  <td style={right}>{rupees(s.b!.billed)}</td>
                  <td style={right}>{rupees(s.b!.paid)}</td>
                  <td style={right}>{rupees(s.b!.returned)}</td>
                  <td style={right}>{balanceWords(s.b!.balance)}</td>
                  <td style={right}>{s.a && s.a.upTo30 > 0n ? rupees(s.a.upTo30) : "—"}</td>
                  <td style={right}>{s.a && s.a.from31to60 > 0n ? rupees(s.a.from31to60) : "—"}</td>
                  <td style={right}>{s.a && s.a.from61to90 > 0n ? rupees(s.a.from61to90) : "—"}</td>
                  <td style={{ ...right, color: s.a && s.a.over90 > 0n ? "#b91c1c" : undefined }}>{s.a && s.a.over90 > 0n ? rupees(s.a.over90) : "—"}</td>
                  <td style={cell}><Link className="btn-link btn-link-small" href={`/accounting/supplier-statement?supplier=${s.id}`}>Open</Link></td>
                </tr>
              ))}
              {list.length === 0 && <tr><td style={cell} colSpan={10}>No supplier bills yet.</td></tr>}
            </tbody>
            {list.length > 0 && (
              <tfoot>
                <tr style={{ fontWeight: 700 }}>
                  <td style={cell} colSpan={5}>Owed, by age (payments and returns against the oldest bills first)</td>
                  <td style={right}>{rupees(age((a) => a.upTo30))}</td><td style={right}>{rupees(age((a) => a.from31to60))}</td>
                  <td style={right}>{rupees(age((a) => a.from61to90))}</td><td style={right}>{rupees(age((a) => a.over90))}</td><td style={cell}></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
      <nav style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <Link className="btn-link btn-link-primary" href="/accounting/supplier-returns">Return goods to a supplier</Link>
        <Link className="btn-link btn-link-primary" href="/accounting/pay-supplier">Pay a supplier</Link>
        <Link className="btn-link" href="/accounting/purchase-management">Supplier bills and payments</Link>
      </nav>
    </main>
  );
}

export default function SupplierStatementPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <StatementContent {...props} />
    </Suspense>
  );
}
