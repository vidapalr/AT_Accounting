import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { recordOwnerMoneyAction, setOwnerMoneyPlaceAction } from "@/lib/owner-money-actions";
import { loadPlaces } from "@/lib/capital-by-place-data";
import Link from "next/link";
import SubmitButton from "@/components/SubmitButton";
import { cellTop as cell, box, fieldFull as field } from "@/lib/ui/styles";

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };
type Row = RowDataPacket & Record<string, string | number | null>;

const paise = (v: unknown) => BigInt(Math.round(Number(v ?? 0) * 100));
const rupees = (p: bigint) => `₹${(p / 100n).toLocaleString("en-IN")}.${String(p % 100n).padStart(2, "0")}`;
const pretty = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const right: React.CSSProperties = { ...cell, textAlign: "right" };

async function Content({ searchParams }: Props) {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;
  const query = await searchParams;
  const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

  const ownerSql = (place: string) =>
    `SELECT o.id, ${place} o.entry_no, o.direction, DATE_FORMAT(o.entry_date, '%Y-%m-%d') AS d, o.amount, o.reference, o.note, o.payment_method,
            COALESCE(CONCAT(b.bank_name, ' ', COALESCE(b.account_label, '')), c.cash_name) AS account_name
       FROM acct_owner_money o
       LEFT JOIN acct_bank_accounts b ON b.id = o.bank_account_id
       LEFT JOIN acct_cash_accounts c ON c.id = o.cash_account_id
      WHERE o.legal_business_id = ? ORDER BY o.entry_date DESC, o.id DESC LIMIT 100`;
  // Place of each entry (migration 129); before it is run every entry is the group's and the choice is hidden.
  let placeReady = true;
  let rows: Row[];
  try {
    [rows] = await db.execute<Row[]>(ownerSql("o.division_id, o.branch_id, o.cash_account_id AS drawer,"), [businessId]);
  } catch (e) {
    if ((e as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw e;
    placeReady = false;
    [rows] = await db.execute<Row[]>(ownerSql(""), [businessId]);
  }
  const places = await loadPlaces(businessId);
  const placeValue = (r: Row) => (r.branch_id ? `B:${r.branch_id}` : r.division_id ? `D:${r.division_id}` : "G");
  const placeOptions = [
    { value: "G", label: "Group (whole business)" },
    ...places.divisions.map((d) => ({ value: `D:${d.id}`, label: `Division: ${d.name}` })),
    ...places.branches.map((b) => ({ value: `B:${b.id}`, label: `Branch: ${b.name}${b.divisionId ? ` (${places.divisions.find((d) => d.id === b.divisionId)?.name ?? ""})` : ""}` })),
  ];
  const placeLabel = (r: Row) => placeOptions.find((o) => o.value === placeValue(r))?.label ?? "Group (whole business)";
  const [cash] = await db.execute<Row[]>(`SELECT id, cash_name FROM acct_cash_accounts WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY cash_name`, [businessId]);
  const [banks] = await db.execute<Row[]>(
    `SELECT id, bank_name, account_number_last4 FROM acct_bank_accounts
      WHERE legal_business_id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE' ORDER BY bank_name`, [businessId]);

  let ownerAccounts: Row[] = [];
  try {
    [ownerAccounts] = await db.execute<Row[]>(`SELECT id, account_name FROM acct_owner_accounts WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY account_name`, [businessId]);
  } catch { /* before migration 076 */ }

  const inTotal = rows.filter((r) => r.direction === "IN").reduce((t, r) => t + paise(r.amount), 0n);
  const outTotal = rows.filter((r) => r.direction === "OUT").reduce((t, r) => t + paise(r.amount), 0n);

  return (
    <main style={{ padding: 16, maxWidth: 900 }}>
      <h1>Owner money in and out</h1>
      <p style={{ color: "#64748b" }}>
        Use this when you put your own money into a business bank or cash account, or take money back out. It is your capital in the business, not a sale and not a profit. The entry goes to the books by itself.
        To record that you paid a business bill from your own pocket, use the Expenses page instead.
      </p>
      {query.saved && <p style={{ color: "#166534", fontSize: 17 }}>{query.saved.slice(0, 300)}</p>}
      {query.error && <p style={{ color: "#b91c1c", fontSize: 17 }}>{query.error.slice(0, 300)}</p>}

      <section style={box}>
        <p style={{ fontSize: 18, margin: 0 }}>
          Put in so far <strong>{rupees(inTotal)}</strong> · Taken out <strong>{rupees(outTotal)}</strong> · Net in the business <strong>{rupees(inTotal - outTotal)}</strong>
        </p>
      </section>

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Record money</h2>
        <form action={recordOwnerMoneyAction} style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", alignItems: "end" }}>
          <input type="hidden" name="submit_token" value={randomUUID()} />{/* 1.70: one-time reference, a new one each time the page is shown */}
          <label>What happened
            <select name="direction" defaultValue="IN" style={field}>
              <option value="IN">I put money in</option>
              <option value="OUT">I took money out</option>
            </select>
          </label>
          <label>Amount (₹)<input name="amount" inputMode="decimal" required style={field} /></label>
          <label>Date<input type="date" name="entry_date" defaultValue={today} max={today} required style={field} /></label>
          <label>Bank or cash account
            <select name="account" required defaultValue="" style={field}>
              <option value="" disabled>Choose…</option>
              {banks.map((b) => <option key={`b${b.id}`} value={`BANK:${b.id}`}>Bank: {String(b.bank_name)}{b.account_number_last4 ? ` ••${b.account_number_last4}` : ""}</option>)}
              {cash.map((c) => <option key={`c${c.id}`} value={`CASH:${c.id}`}>Cash: {String(c.cash_name)}</option>)}
            </select>
          </label>
          <label>How
            <select name="how" required defaultValue="BANK_TRANSFER" style={field}>
              <option value="BANK_TRANSFER">Bank transfer</option><option value="UPI">UPI</option><option value="CHEQUE">Cheque</option><option value="CASH">Cash</option>
            </select>
          </label>
          {ownerAccounts.length > 0 && (
            <label>Your own account (optional)
              <select name="owner_account" defaultValue="" style={field}>
                <option value="">Not tracked</option>
                {ownerAccounts.map((o) => <option key={`oa${o.id}`} value={String(o.id)}>{String(o.account_name)}</option>)}
              </select>
            </label>
          )}
          {placeReady && (
            <label>For which place
              <select name="place" defaultValue="G" style={field}>
                {placeOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <span style={{ color: "#64748b", fontSize: 13 }}>A shop&rsquo;s cash drawer uses that shop by itself.</span>
            </label>
          )}
          <label>Bank reference (optional)<input name="reference" maxLength={80} style={field} /></label>
          <label>Note (optional)<input name="note" maxLength={300} style={field} /></label>
          {/* Review D16-01 (16 Dec 2026): money taken out matching an income tax payment already booked from the business. */}
          <label style={{ display: "block" }}><input type="checkbox" name="separate_payment" value="1" /> Not the income tax already entered under Tax paid (a separate withdrawal)</label>
          <div><SubmitButton label="Save" question="Save this? It goes into the books and changes the account balance." /></div>
        </form>
      </section>

      <section style={box} id="history">
        <h2 style={{ marginTop: 0 }}>History</h2>
        <p style={{ color: "#64748b", marginTop: 0 }}>To see your money place by place, with investors, open <Link href="/accounting/money-by-place">Money in each place</Link>.{placeReady ? " Entries made before places were asked show as Group: change the place here if needed." : ""}</p>
        {rows.length === 0 ? <p>Nothing yet.</p> : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520 }}>
              <thead><tr><th style={cell}>Entry</th><th style={cell}>Account</th>{placeReady && <th style={cell}>Place</th>}<th style={right}>In</th><th style={right}>Out</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={String(r.entry_no)}>
                    <td style={cell}>{String(r.entry_no)}<br /><span style={{ color: "#64748b", fontSize: 13 }}>{pretty(String(r.d))}{r.reference ? ` · ${r.reference}` : ""}{r.note ? ` · ${r.note}` : ""}</span></td>
                    <td style={cell}>{String(r.account_name ?? "")}</td>
                    {placeReady && (
                      <td style={cell}>
                        {r.drawer && r.branch_id ? placeLabel(r) : (
                          <form action={setOwnerMoneyPlaceAction} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            <input type="hidden" name="entry_id" value={String(r.id)} />
                            <select name="place" defaultValue={placeValue(r)} aria-label={`Place of ${r.entry_no}`} style={{ ...field, width: "auto", maxWidth: 220 }}>
                              {placeOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                            </select>
                            <button type="submit" className="btn-link">Change</button>
                          </form>
                        )}
                      </td>
                    )}
                    <td style={right}>{r.direction === "IN" ? rupees(paise(r.amount)) : ""}</td>
                    <td style={right}>{r.direction === "OUT" ? rupees(paise(r.amount)) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

export default function Page(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
