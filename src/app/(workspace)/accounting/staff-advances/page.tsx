import { randomUUID } from "node:crypto";
import { todayInIndia } from "@/lib/format";
import { paymentAccounts } from "@/lib/payment-accounts";
import CashCounter from "@/components/accounting/CashCounter";
import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { isMissingTable } from "@/lib/db-errors";
import { requireAccess } from "@/lib/auth";
import { giveStaffAdvanceAction } from "@/lib/staff-advance-actions";
import SubmitButton from "@/components/SubmitButton";
import { cellTop as cell, box, fieldFull as field } from "@/lib/ui/styles";

type Props = { searchParams: Promise<{ saved?: string; error?: string; employee?: string; amount?: string; request?: string }> };
type Row = RowDataPacket & Record<string, string | number | null>;

const paise = (v: unknown) => BigInt(Math.round(Number(v ?? 0) * 100));
const rupees = (p: bigint) => `₹${(p / 100n).toLocaleString("en-IN")}.${String(p % 100n).padStart(2, "0")}`;
const pretty = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const right: React.CSSProperties = { ...cell, textAlign: "right" };
const formGrid: React.CSSProperties = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", alignItems: "end" };

async function Content({ searchParams }: Props) {
  const user = await requireAccess("salary");
  const businessId = user.legal_business_id;
  const query = await searchParams;
  const today = todayInIndia();

  const [people] = await db.execute<Row[]>(
    `SELECT e.id, e.full_name, e.status,
            COALESCE((SELECT SUM(a.amount) FROM acct_staff_advances a WHERE a.employee_id = e.id AND a.legal_business_id = e.legal_business_id), 0) AS given,
            COALESCE((SELECT SUM(r.amount) FROM acct_staff_advance_recoveries r WHERE r.employee_id = e.id), 0) AS taken
       FROM acct_employees e WHERE e.legal_business_id = ? ORDER BY e.status, e.full_name`,
    [businessId]
  );
  const [history] = await db.execute<Row[]>(
    `SELECT a.advance_no, e.full_name, DATE_FORMAT(a.given_on, '%Y-%m-%d') AS d, a.amount, a.note, a.instalment,
            COALESCE((SELECT SUM(r.amount) FROM acct_staff_advance_recoveries r WHERE r.advance_id = a.id), 0) AS taken
       FROM acct_staff_advances a JOIN acct_employees e ON e.id = a.employee_id
      WHERE a.legal_business_id = ? ORDER BY a.given_on DESC, a.id DESC LIMIT 100`,
    [businessId]
  );
  // Cash drawers, business banks and investors' banks (the advance then counts as money the investor put in).
  const payFrom = await paymentAccounts(businessId, { investorBanks: true });
  const [banks] = await db.execute<Row[]>(
    `SELECT id, bank_name, account_number_last4 FROM acct_bank_accounts
      WHERE legal_business_id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE' AND verification_status = 'VERIFIED' AND can_send = 1 ORDER BY bank_name`, [businessId]);

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.59, review D4 on D3-01): opened from an approved request, the form shows the
   * person and the amount read from the database (was: taken from the web address, though the save always checked
   * them against the request). A request that is not approved, already given or not found shows a message and no
   * request form; the plain advance form stays available.
   */
  // Change (14 Dec 2026, tracker 1.59 part 3, review 3.3): a link that has a request parameter at all is a request
  // link, even when the number is broken (old or edited links). Before: a broken number counted as "no request", so
  // the person and amount from the link filled the separate-advance form. Now: it shows the warning, and nothing from
  // the link is used anywhere. Only the page opened with no request parameter is a plain advance.
  const requestLink = query.request !== undefined;
  const requestParam = requestLink && /^[1-9]\d{0,9}$/.test(query.request ?? "") ? Number(query.request) : null;
  let request: Row | null = null;
  let requestProblem = requestLink && requestParam === null ? "That request link is not valid." : "";
  if (requestParam !== null) {
    try {
      const [rq] = await db.execute<Row[]>(
        `SELECT r.id, r.employee_id, r.amount, r.advance_id, r.status, r.kind, e.full_name
           FROM acct_staff_requests r JOIN acct_employees e ON e.id = r.employee_id AND e.legal_business_id = r.legal_business_id
          WHERE r.legal_business_id = ? AND r.id = ?`, [businessId, requestParam]);
      const r = rq[0];
      if (!r || r.kind !== "ADVANCE") requestProblem = "That advance request was not found.";
      else if (r.status !== "APPROVED") requestProblem = "That request is not approved yet.";
      else if (r.advance_id !== null) requestProblem = "That request was already given.";
      else request = r;
    } catch (e) {
      if (!isMissingTable(e)) throw e;
      requestProblem = "Staff requests are not set up yet (database step 111).";
    }
  }

  const owing = people.filter((p) => paise(p.given) - paise(p.taken) > 0n);
  // Date, paid from, how, instalment, note, notes counted and the button: the same for both advance forms.
  const commonFields = (
    <>
          <label>Date<input type="date" name="given_on" defaultValue={today} max={today} required style={field} /></label>
          <label>Paid from
            <select name="account" required defaultValue="" style={field}>
              <option value="" disabled>Choose…</option>
              {payFrom.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
            </select>
          </label>
          <label>How
            <select name="how" required defaultValue="CASH" style={field}>
              <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="CHEQUE">Cheque</option>
            </select>
          </label>
          <label>Take off each month (₹, optional)<input name="instalment" inputMode="decimal" placeholder="empty = all at once" style={field} /></label>
          <label>Note (optional)<input name="note" maxLength={300} style={field} /></label>
          <CashCounter direction="OUT" person="staff member" banks={banks.map((b) => ({ id: Number(b.id), label: `${String(b.bank_name)}${b.account_number_last4 ? ` ••${b.account_number_last4}` : ""}` }))} amountField="amount" cashWhen={{ field: "account", prefix: "CASH:" }} name="cash_notes" />
          <div><SubmitButton label="Give advance" question="Give this advance? Money leaves the chosen cash drawer or bank now." /></div>
    </>
  );
  // The plain advance form: person and amount typed here (never filled from a request).
  const plainForm = (
    <form action={giveStaffAdvanceAction} style={formGrid}>
      <input type="hidden" name="mode" value="PLAIN" />
      {/* Review D16b (16 Dec 2026): one-time reference; a double tap gives the advance once. */}
      <input type="hidden" name="submit_token" value={randomUUID()} />
      <label>Person
        <select name="employee_id" required defaultValue={!requestLink && /^\d{1,10}$/.test(query.employee ?? "") ? String(query.employee) : ""} style={field}>
          <option value="" disabled>Choose…</option>
          {people.filter((p) => p.status === "ACTIVE").map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.full_name)}</option>)}
        </select>
      </label>
      <label>Amount (₹)<input name="amount" inputMode="decimal" required defaultValue={!requestLink && /^\d{1,9}(\.\d{1,2})?$/.test(query.amount ?? "") ? String(query.amount) : undefined} style={field} /></label>
          {commonFields}
    </form>
  );

  const totalOwed = owing.reduce((t, p) => t + paise(p.given) - paise(p.taken), 0n);

  return (
    <main style={{ padding: 16, maxWidth: 900 }}>
      <p><Link href="/accounting/salaries">← Salaries</Link></p>
      <h1>Staff advances</h1>
      <p style={{ color: "#64748b" }}>Money given to staff before payday. It is not an expense: it is taken off their next salary on the Salaries page, all at once or a little each month.</p>
      {query.saved && <p style={{ color: "#166534", fontSize: 17 }}>{query.saved.slice(0, 300)}</p>}
      {query.error && <p style={{ color: "#b91c1c", fontSize: 17 }}>{query.error.slice(0, 300)}</p>}

      <section style={box}>
        <h2>Who owes the business</h2>
        {owing.length === 0 ? <p>No one has an advance outstanding.</p> : (
          <>
            <p style={{ fontSize: 18 }}>Total outstanding <strong>{rupees(totalOwed)}</strong></p>
            {owing.map((p) => (
              <p key={String(p.id)} style={{ margin: "6px 0" }}>{String(p.full_name)}{p.status !== "ACTIVE" ? " (left)" : ""}: <strong>{rupees(paise(p.given) - paise(p.taken))}</strong></p>
            ))}
          </>
        )}
      </section>

      <section style={box}>
        {/*
          Author: Ravi Shanker Vidapalapati
          Change (14 Dec 2026, tracker 1.59 part 2, review 3.2): opened from a request, only the request is used.
          Before: the link also carried the person and amount, and when the request could not be used the plain form
          was filled with them, so a separate advance could be given by mistake. Now: the link carries only the request
          number; a usable request shows its own form (person and amount from the database); an unusable one shows why,
          nothing is filled in, and a separate advance is a deliberate choice ("Give a separate advance").
        */}
        {request ? (
          <>
            <h2>Give the advance for request #{String(request.id)}</h2>
            <form action={giveStaffAdvanceAction} style={formGrid}>
              <input type="hidden" name="mode" value="REQUEST" />
              {/* Review D16b (16 Dec 2026): one-time reference; a double tap gives the advance once. */}
              <input type="hidden" name="submit_token" value={randomUUID()} />
              <input type="hidden" name="request_id" value={String(request.id)} />
              <input type="hidden" name="employee_id" value={String(request.employee_id)} />
              <input type="hidden" name="amount" value={String(Number(request.amount))} />
              <p style={{ margin: 0 }}>Person<br /><strong>{String(request.full_name)}</strong></p>
              <p style={{ margin: 0 }}>Approved amount<br /><strong>{rupees(paise(request.amount))}</strong></p>
          {commonFields}
            </form>
          </>
        ) : null}
        {requestLink && !request && <p style={{ color: "#b91c1c" }}>{requestProblem} Nothing is filled in. If you need to give a different advance, choose &ldquo;Give a separate advance&rdquo; below.</p>}
        {!requestLink ? (
          <>
            <h2>Give an advance</h2>
            {plainForm}
          </>
        ) : (
          <details style={{ marginTop: 16 }}>
            <summary style={{ cursor: "pointer", fontWeight: 700 }}>Give a separate advance (not for a request)</summary>
            {plainForm}
          </details>
        )}
      </section>

      <section style={box}>
        <h2>History</h2>
        {history.length === 0 ? <p>Nothing yet.</p> : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520 }}>
              <thead><tr><th style={cell}>Advance</th><th style={cell}>Person</th><th style={right}>Given</th><th style={right}>Taken off</th><th style={right}>Left</th></tr></thead>
              <tbody>
                {history.map((h) => (
                  <tr key={String(h.advance_no)}>
                    <td style={cell}>{String(h.advance_no)}<br /><span style={{ color: "#64748b", fontSize: 13 }}>{pretty(String(h.d))}{h.note ? ` · ${h.note}` : ""}{h.instalment ? ` · ${rupees(paise(h.instalment))} a month` : ""}</span></td>
                    <td style={cell}>{String(h.full_name)}</td>
                    <td style={right}>{rupees(paise(h.amount))}</td>
                    <td style={right}>{rupees(paise(h.taken))}</td>
                    <td style={right}>{rupees(paise(h.amount) - paise(h.taken))}</td>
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
