import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { todayInIndia } from "@/lib/reports/money";
import { loadCustomerBills, loadSupplierBills } from "@/lib/party-link";
import { netSentence, totalDue } from "@/lib/setoff-math";
import { cancelSetoffAction, setOffAction } from "@/lib/party-actions";
import { autoSetoffOn, hasSetoffLifecycle, setoffLimit } from "@/lib/party-setoff";
import SubmitButton from "@/components/SubmitButton";
import { cellTop as cell, box, fieldFull as field } from "@/lib/ui/styles";

type Props = {
  params: Promise<{ supplierId: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
};
type Row = RowDataPacket & Record<string, string | number | null>;

const rupees = (p: bigint) => `₹${(p / 100n).toLocaleString("en-IN")}.${String(p % 100n).padStart(2, "0")}`;
const plain = (p: bigint) => `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;
const pretty = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const right: React.CSSProperties = { ...cell, textAlign: "right" };

async function Content({ params, searchParams }: Props) {
  const user = await requireAccess("both_sides");
  const businessId = user.legal_business_id;
  const supplierId = Number((await params).supplierId);
  const query = await searchParams;
  if (!Number.isSafeInteger(supplierId) || supplierId <= 0) notFound();

  const [rows] = await db.execute<Row[]>(
    `SELECT s.supplier_name, c.id AS customer_id, c.full_name
       FROM acct_suppliers s
       JOIN acct_customers c ON c.legal_business_id = s.legal_business_id AND c.id = s.linked_customer_id
      WHERE s.legal_business_id = ? AND s.id = ? AND c.linked_supplier_id = s.id`,
    [businessId, supplierId]
  );
  const person = rows[0];
  if (!person) notFound();
  const customerId = Number(person.customer_id);

  const [sales, purchases] = await Promise.all([
    loadCustomerBills(db, businessId, customerId),
    loadSupplierBills(db, businessId, supplierId),
  ]);
  const theyOweUs = totalDue(sales);
  const weOweThem = totalDue(purchases);
  // 25 Dec 2026 (review D36-05/03): the most uses the same rule as the save: after the customer's unused credit and
  // returns, after supplier payments and returns, and leaving payments waiting for their check alone.
  const limit = await setoffLimit(db, businessId, customerId, supplierId);
  const most = limit.most;

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (24 Dec 2026, automatic set-offs): every set-off of this person is listed (before: the last 20, so older
   * ones were silently missing), marked Automatic or By hand, with cancelled ones shown as undone and why, and an
   * Undo for the rest (needs file 155).
   */
  const lifecycle = await hasSetoffLifecycle(db);
  const autoOn = lifecycle && (await autoSetoffOn(db, businessId));
  const [past] = await db.execute<Row[]>(
    `SELECT id, setoff_no, DATE_FORMAT(setoff_date, '%Y-%m-%d') AS d, amount, note, status
            ${lifecycle ? ", is_auto, cancel_reason" : ", 0 AS is_auto, NULL AS cancel_reason"}
       FROM acct_party_setoffs WHERE legal_business_id = ? AND supplier_id = ? ORDER BY id DESC`,
    [businessId, supplierId]
  );

  const box2 = (title: string, bills: typeof sales, name: string) => (
    <section style={box}>
      <h2>{title}</h2>
      {bills.length === 0 ? <p>Nothing unpaid.</p> : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 420 }}>
            <thead><tr><th style={cell}>Use</th><th style={cell}>Bill</th><th style={cell}>Date</th><th style={right}>Unpaid</th></tr></thead>
            <tbody>
              {bills.map((b) => (
                <tr key={b.id}>
                  <td style={cell}><input type="checkbox" name={name} value={String(b.id)} defaultChecked style={{ width: 22, height: 22 }} aria-label={`Use ${b.ref}`} /></td>
                  <td style={cell}>{b.ref}</td>
                  <td style={cell}>{pretty(b.date)}</td>
                  <td style={right}>{rupees(b.due)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );

  return (
    <main style={{ padding: 16, maxWidth: 900 }}>
      <p><Link href="/accounting/both-sides">← Both sides</Link></p>
      <h1>{String(person.supplier_name)}</h1>
      {/* 25 Dec 2026 (review D37, D36-05): the real figures; the unpaid bills are listed below. */}
      <p style={{ fontSize: 18 }}>{netSentence(limit.customerNet, limit.supplierNet, rupees)}</p>
      {(limit.customerNet !== theyOweUs || limit.supplierNet !== weOweThem) && (
        <p style={{ color: "#475569" }}>Unpaid bills: they {rupees(theyOweUs)}, we {rupees(weOweThem)}. The figures above take off the customer&apos;s unused credit and returns, and supplier payments and returns.</p>
      )}
      {query.saved && <p style={{ color: "#166534", fontSize: 17 }}>
        {query.saved.endsWith(" undone")
          ? `Set-off ${query.saved.slice(0, 40)}: the bills on both sides are unpaid again and its entry in the books is reversed.${autoOn ? " Automatic set-off is on, so the app may set them off again on its next run." : ""}`
          : `Set-off ${query.saved.slice(0, 40)} recorded. It joins the books when pending entries are posted.`}
      </p>}
      {autoOn && most > 0n && <p style={{ color: "#1d4ed8" }}>Automatic set-off is on: the app sets these bills off by itself within 15 minutes, or you can do it now below.</p>}
      {query.error && <p style={{ color: "#b91c1c", fontSize: 17 }}>{query.error.slice(0, 300)}</p>}

      {most <= 0n ? (
        /*
         * Author: Ravi Shanker Vidapalapati
         * Change (25 Dec 2026, review D38, D36-03 residual): the reason is shown before anyone presses Set off.
         * Before: always "one side has nothing unpaid", even when what we owe was taken up by payments waiting to be
         * checked. Now: that case names the waiting amount; credit or returns already covering it are named too.
         */
        <p style={box}>
          {limit.waiting > 0n && limit.customerNet > 0n
            ? <>Nothing can be set off now: what we owe them is taken up by supplier payments of {rupees(limit.waiting)} waiting to be checked. Check or cancel those payments first.</>
            : limit.billsAllow > 0n
              ? <>Nothing to set off: the customer&rsquo;s unused credit or returns, or payments and returns with the supplier, already cover what is unpaid.</>
              : <>Nothing to set off: one side has nothing unpaid.</>}
        </p>
      ) : (
        <form action={setOffAction}>
          <input type="hidden" name="supplier_id" value={String(supplierId)} />
          {box2("What they owe us (our invoices to them)", sales, "sale_id")}
          {box2("What we owe them (their bills to us)", purchases, "purchase_id")}
          <section style={box}>
            <h2>Cancel one against the other</h2>
            <p style={{ color: "#64748b" }}>
              No cash or bank is involved. The amount is taken off the oldest ticked bills on both sides.
              The most you can cancel with everything ticked is {rupees(most)}.
              {limit.billsAllow > most && " (Less than the bills show: the customer's unused credit or returns, or payments and returns with the supplier, already cover part.)"}
              {limit.waiting > 0n && ` ${rupees(limit.waiting)} of supplier payments waiting for their check is left alone.`}
            </p>
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", alignItems: "end" }}>
              <label>Amount (₹)<input name="amount" inputMode="decimal" defaultValue={plain(most)} required style={field} /></label>
              <label>Date<input type="date" name="setoff_date" defaultValue={todayInIndia()} required style={field} /></label>
              <label>Note (optional)<input name="note" maxLength={250} style={field} /></label>
              <SubmitButton label="Set off" question={`Cancel this amount on both sides for ${person.supplier_name}?${lifecycle ? " It can be undone later from the list of set-offs." : ""}`} />
            </div>
          </section>
        </form>
      )}

      {past.length > 0 && (
        <section style={box}>
          <h2>Set-offs</h2>
          {past.map((o) => {
            const undone = String(o.status) === "CANCELLED";
            return (
              <div key={String(o.setoff_no)} style={{ margin: "8px 0", paddingBottom: 8, borderBottom: "1px solid #e2e8f0" }}>
                <span style={undone ? { color: "#64748b", textDecoration: "line-through" } : undefined}>
                  {String(o.setoff_no)} · {pretty(String(o.d))} · <strong>{rupees(BigInt(Math.round(Number(o.amount) * 100)))}</strong>
                </span>
                {" · "}{Number(o.is_auto) === 1 ? "Automatic" : "By hand"}{o.note && Number(o.is_auto) !== 1 ? ` · ${o.note}` : ""}
                {undone && <span style={{ color: "#64748b" }}> · Undone: {String(o.cancel_reason ?? "")}</span>}
                {!undone && lifecycle && (
                  <form action={cancelSetoffAction} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", marginTop: 6 }}>
                    <input type="hidden" name="supplier_id" value={String(supplierId)} />
                    <input type="hidden" name="setoff_id" value={String(o.id)} />
                    <label style={{ flex: "1 1 220px" }}>Why undo it<input name="reason" required maxLength={250} style={field} placeholder="e.g. wrong bill" /></label>
                    <SubmitButton label="Undo" question={`Undo set-off ${o.setoff_no}? The bills on both sides become unpaid again and the entry in the books is reversed.`} />
                  </form>
                )}
              </div>
            );
          })}
        </section>
      )}
    </main>
  );
}

export default function Page(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
