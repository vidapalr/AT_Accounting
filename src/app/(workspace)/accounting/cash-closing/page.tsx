import { Suspense } from "react";
import { scopeSql } from "@/lib/scope";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canRedoCashClosing } from "@/lib/access";
import { closeCashDayAction } from "@/lib/cash-closing-actions";
import { dayBefore, loadCashMovements, previousClosing } from "@/lib/cash-closing";
import { drawerVsBooks, expectedCash, paiseText } from "@/lib/cash-math";
import { getAccountPositions } from "@/lib/reports/report-data";
import NoteCounter from "@/components/accounting/NoteCounter";
import { NOTE_KINDS, cleanNotes, expectedNotes, notesValue } from "@/lib/cash-notes";
import { cell, box, field } from "@/lib/ui/styles";
import { todayInIndia as today } from "@/lib/format";

type Row = RowDataPacket & Record<string, string | number | null>;
type Props = { searchParams: Promise<{ account?: string; date?: string; saved?: string; error?: string }> };

const inr = (p: bigint) => `${p < 0n ? "-" : ""}₹${((p < 0n ? -p : p) / 100n).toLocaleString("en-IN")}.${String((p < 0n ? -p : p) % 100n).padStart(2, "0")}`;
const pretty = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

const right: React.CSSProperties = { ...cell, textAlign: "right" };
const bigBtn: React.CSSProperties = { cursor: "pointer", fontSize: 16, padding: "12px 22px" };

function noteLine(json: unknown): string {
  if (!json) return "";
  try {
    const d = JSON.parse(String(json)) as { notes?: Record<string, number>; coins?: number };
    const parts = Object.entries(d.notes ?? {}).sort((a, b) => Number(b[0]) - Number(a[0])).map(([k, n]) => `${n} × ₹${k}`);
    if (d.coins) parts.push(`coins ₹${Math.round(d.coins / 100)}`);
    return parts.join(", ");
  } catch {
    return "";
  }
}

async function CashClosingContent({ searchParams }: Props) {
  const user = await requireAccess("cash_closing");
  const businessId = user.legal_business_id;
  const q = await searchParams;
  const redo = canRedoCashClosing(user.role);

  const drawerScope = scopeSql(user, "division_id", "branch_id");
  const [accounts] = await db.execute<Row[]>(
    `SELECT id, cash_name FROM acct_cash_accounts WHERE legal_business_id = ? AND status = 'ACTIVE'${drawerScope.sql} ORDER BY cash_name`,
    [businessId, ...drawerScope.params]
  );
  const accountId = Number(q.account) || Number(accounts[0]?.id ?? 0);
  const account = accounts.find((a) => Number(a.id) === accountId);
  const date = q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) && q.date <= today() ? q.date : today();

  const [banks] = await db.execute<Row[]>(
    `SELECT id, bank_name, account_label, account_number_last4 FROM acct_bank_accounts WHERE legal_business_id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE' ORDER BY bank_name, account_label`,
    [businessId]
  );
  // Other places cash can go. Owner accounts need migration 076, so a missing table just means none yet.
  let ownerAccounts: Row[] = [];
  try {
    [ownerAccounts] = await db.execute<Row[]>(
      `SELECT id, account_name FROM acct_owner_accounts WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY account_name`,
      [businessId]
    );
  } catch { /* before migration 076 */ }
  let body: React.ReactNode = user.role === "GROUP_OWNER"
    ? <p>There is no cash drawer for this branch yet. Open <Link href="/branches">Branches</Link> and press Finish set-up: it adds a shop cash drawer for every branch that has none.</p>
    : <p>There is no cash drawer for your branch yet. Ask the owner to open Branches and press Finish set-up.</p>;
  if (account) {
    const prev = await previousClosing(db, businessId, accountId, date);
    const lines = await loadCashMovements(db, businessId, accountId, prev ? prev.date : dayBefore(date), date, prev ? prev.since : null);
    const cashIn = lines.filter((l) => l.direction === "IN").reduce((s, l) => s + l.amount, 0n);
    const cashOut = lines.filter((l) => l.direction === "OUT").reduce((s, l) => s + l.amount, 0n);
    const opening = prev ? prev.counted : 0n;
    const expectedBeforeTaken = expectedCash({ opening, cashIn, cashOut, takenOut: 0n });

    const [done] = await db.execute<Row[]>(
      `SELECT k.id AS closing_id, ROUND(opening_amount*100) AS o, ROUND(cash_in*100) AS i, ROUND(cash_out*100) AS ou, ROUND(taken_out*100) AS t,
              ROUND(expected_amount*100) AS e, ROUND(counted_amount*100) AS c, ROUND(difference*100) AS df, note, denominations_json, taken_to, taken_bank_id, u.full_name
         FROM acct_cash_closings k LEFT JOIN acct_app_users u ON u.id = k.closed_by
        WHERE k.legal_business_id = ? AND k.cash_account_id = ? AND k.closing_date = ?`,
      [businessId, accountId, date]
    );
    const closed = done[0];
    // Cash taken away that is already in the books (it can be changed only after that entry is reversed).
    const [takenJournal] = closed && Number(closed.t) > 0
      ? await db.execute<Row[]>(
          `SELECT j.id, j.journal_no FROM acct_journal_entries j
            WHERE j.legal_business_id = ? AND j.source_type = 'CASH_TAKEN' AND j.source_id = ? AND j.status = 'POSTED'
              AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id) LIMIT 1`,
          [businessId, closed.closing_id]
        )
      : [[] as Row[]];
    if (closed) {
      try {
        const [more] = await db.execute<Row[]>(
          `SELECT taken_cash_id, taken_owner_account_id FROM acct_cash_closings WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date = ?`,
          [businessId, accountId, date]
        );
        closed.taken_cash_id = more[0]?.taken_cash_id ?? null;
        closed.taken_owner_account_id = more[0]?.taken_owner_account_id ?? null;
      } catch { /* before migration 076 */ }
    }

    let booksCheck: { books: bigint; takenAway: bigint; booksAfterTaken: bigint; difference: bigint } | null = null;
    if (closed) {
      const positions = await getAccountPositions(db, businessId, date);
      const mine = positions.cash.find((c) => c.id === accountId);
      const [takenRows] = await db.execute<Row[]>(
        `SELECT ROUND(COALESCE(SUM(taken_out), 0) * 100) AS t FROM acct_cash_closings WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date <= ? AND taken_to IS NULL`,
        [businessId, accountId, date]
      );
      if (mine) {
        const takenAway = BigInt(Math.round(Number(takenRows[0]?.t ?? 0)));
        booksCheck = { books: mine.balance, takenAway, ...drawerVsBooks({ books: mine.balance, takenAway, counted: BigInt(closed.c) }) };
      }
    }

    // Notes that should be in the drawer: last closing's notes plus notes received minus change given.
    let noteExpect: Record<string, number> | null = null;
    let untracked = 0;
    try {
      const afterDate = prev ? prev.date : dayBefore(date);
      const [prevRow] = prev
        ? await db.execute<Row[]>(
            `SELECT denominations_json FROM acct_cash_closings WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date = ?`,
            [businessId, accountId, prev.date]
          )
        : [[] as Row[]];
      const opening0 = cleanNotes(prevRow[0]?.denominations_json ? (JSON.parse(String(prevRow[0].denominations_json)) as { notes?: unknown }).notes : {});
      const [moves] = await db.execute<Row[]>(
        `SELECT received_json, change_json FROM acct_cash_note_log
          WHERE legal_business_id = ? AND cash_account_id = ? AND moved_on > ? AND moved_on <= ?`,
        [businessId, accountId, afterDate, date]
      );
      const [cashPays] = await db.execute<Row[]>(
        `SELECT COUNT(*) AS n FROM acct_sales_payments
          WHERE legal_business_id = ? AND cash_account_id = ? AND status = 'RECORDED' AND payment_date > ? AND payment_date <= ?`,
        [businessId, accountId, afterDate, date]
      );
      noteExpect = expectedNotes(opening0, moves.map((m) => ({ received: cleanNotes(m.received_json), change: cleanNotes(m.change_json) })));
      untracked = Math.max(0, Number(cashPays[0]?.n ?? 0) - moves.length);
      if (!prev && moves.length === 0) noteExpect = null;
    } catch {
      noteExpect = null; // migration 072 not run yet
    }

    body = (
      <>
        <section style={box}>
          <h2>{pretty(date)}: what the system expects</h2>
          <table style={{ borderCollapse: "collapse", minWidth: 340 }}>
            <tbody>
              <tr><td style={cell}>{prev ? `Cash counted on ${pretty(prev.date)}` : "Cash at the start"}</td><td style={right}>{inr(opening)}</td></tr>
              <tr><td style={cell}>+ Cash received</td><td style={right}>{inr(cashIn)}</td></tr>
              <tr><td style={cell}>− Cash paid out</td><td style={right}>{inr(cashOut)}</td></tr>
              <tr><td style={cell}><strong>Should be in the drawer</strong>{closed && Number(closed.t) > 0 ? " (before cash taken away)" : ""}</td><td style={right}><strong>{inr(expectedBeforeTaken)}</strong></td></tr>
            </tbody>
          </table>
          {lines.length > 0 && (
            <details style={{ marginTop: 10 }}>
              <summary style={{ cursor: "pointer" }}>Show the {lines.length} entries</summary>
              <table style={{ borderCollapse: "collapse", width: "100%", marginTop: 8 }}>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i}>
                      <td style={cell}>{pretty(l.date)}</td>
                      <td style={cell}>{l.label}</td>
                      <td style={{ ...right, color: l.direction === "IN" ? "#166534" : "#b91c1c" }}>{l.direction === "IN" ? "+" : "−"}{inr(l.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </section>

        {noteExpect && (
          <section style={box}>
            <h2>Notes that should be in the drawer (amounts in ₹)</h2>
            <p style={{ color: "#64748b" }}>
              {prev ? `Notes counted on ${pretty(prev.date)}` : "Notes since the first sale"}, plus notes received, minus change given.
            </p>
            <table style={{ borderCollapse: "collapse", minWidth: 280 }}>
              <tbody>
                {NOTE_KINDS.map((v) => (
                  <tr key={v}>
                    <td style={cell}>₹{v} notes</td>
                    <td style={right}>{noteExpect[String(v)]} {noteExpect[String(v)] < 0 ? "(check entries)" : ""}</td>
                    <td style={right}>{(noteExpect[String(v)] * v).toLocaleString("en-IN")}</td>
                  </tr>
                ))}
                <tr><td style={cell}><strong>Notes total (₹)</strong></td><td style={cell} /><td style={right}><strong>{notesValue(noteExpect).toLocaleString("en-IN")}</strong></td></tr>
              </tbody>
            </table>
            {untracked > 0 && (
              <p style={{ color: "#92400e" }}>
                {untracked} cash payment{untracked === 1 ? " has" : "s have"} no note details, so these counts can be off by those amounts. Coins are not counted here.
              </p>
            )}
          </section>
        )}

        {closed && (
          <section style={{ ...box, borderColor: Number(closed.df) === 0 ? "#86efac" : "#fca5a5" }}>
            <h2>This day is closed{closed.full_name ? ` by ${closed.full_name}` : ""}</h2>
            <p>
              Counted <strong>{inr(BigInt(closed.c))}</strong>, expected {inr(BigInt(closed.e))}
              {Number(closed.t) > 0 ? `, cash taken away ${inr(BigInt(closed.t))}${closed.taken_to === "OWNER" ? (closed.taken_owner_account_id ? ` by the owner (${ownerAccounts.find((o) => Number(o.id) === Number(closed.taken_owner_account_id))?.account_name ?? "owner account"})` : " by the owner") : closed.taken_to === "BANK" ? " to the bank" : closed.taken_to === "CASH" ? ` to ${String(accounts.find((a) => Number(a.id) === Number(closed.taken_cash_id))?.cash_name ?? "another drawer")}` : ""}` : ""}.{" "}
              {Number(closed.df) === 0 ? "It matched exactly." : (
                <strong style={{ color: "#b91c1c" }}>{Number(closed.df) < 0 ? "Short" : "Extra"} by {inr(BigInt(Math.abs(Number(closed.df))))}.</strong>
              )}
              {closed.note ? ` Note: ${closed.note}` : ""}
            </p>
            {noteLine(closed.denominations_json) && <p style={{ color: "#64748b" }}>Notes counted: {noteLine(closed.denominations_json)}</p>}
            {redo && takenJournal[0] && (
              <p style={{ color: "#92400e" }}>
                The cash taken away is in the books as <Link href={`/accounting/journals/${takenJournal[0].id}`}>{String(takenJournal[0].journal_no)}</Link>.
                You can change the count below. To change the amount taken away or where it went (for example a deposit entered twice), tick &ldquo;Reverse the old entry in the books&rdquo; below.
              </p>
            )}
          </section>
        )}

        {closed && (booksCheck ? (
          <section style={{ ...box, borderColor: booksCheck.difference === 0n ? "#86efac" : "#fcd34d" }}>
            <h2>Does the drawer match the books?</h2>
            <table style={{ borderCollapse: "collapse", minWidth: 340 }}>
              <tbody>
                <tr><td style={cell}>Cash in the books on {pretty(date)}</td><td style={right}>{inr(booksCheck.books)}</td></tr>
                <tr><td style={cell}>− Cash taken away earlier that was never entered in the books</td><td style={right}>{inr(booksCheck.takenAway)}</td></tr>
                <tr><td style={cell}><strong>Books say the drawer should hold</strong></td><td style={right}><strong>{inr(booksCheck.booksAfterTaken)}</strong></td></tr>
                <tr><td style={cell}>Counted in the drawer</td><td style={right}>{inr(BigInt(closed.c))}</td></tr>
                <tr><td style={cell}><strong>Difference</strong></td><td style={{ ...right, color: booksCheck.difference === 0n ? "#166534" : "#b91c1c" }}><strong>{booksCheck.difference === 0n ? "Matches" : `${booksCheck.difference < 0n ? "Short" : "Extra"} ${inr(booksCheck.difference < 0n ? -booksCheck.difference : booksCheck.difference)}`}</strong></td></tr>
              </tbody>
            </table>
            {booksCheck.difference !== 0n && (
              <p style={{ color: "#92400e" }}>
                A difference usually means sales or expenses are not in the books yet (see <Link href="/accounting/health">Accounting health</Link>), the opening balance is not posted, or cash taken to the bank was never entered in the bank account.
              </p>
            )}
          </section>
        ) : <p style={{ color: "#64748b" }}>The books figure is not available for this drawer yet.</p>)}

        {(!closed || redo) && (
          <section style={box}>
            <h2>{closed ? "Change this closing" : "Count the cash and close the day"}</h2>
            <form action={closeCashDayAction}>
              <input type="hidden" name="cash_account_id" value={String(accountId)} />
              <input type="hidden" name="closing_date" value={date} />
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "end" }}>
                {!prev && (
                  <label>Cash in the drawer at the start (₹)<br />
                    <input name="opening" inputMode="decimal" defaultValue={closed ? paiseText(BigInt(closed.o)) : "0"} style={{ ...field, width: 170 }} />
                  </label>
                )}
                <NoteCounter expected={noteExpect} />
                <label>Cash taken away (₹)<br />
                  <input name="taken_out" inputMode="decimal" defaultValue={closed && Number(closed.t) > 0 ? paiseText(BigInt(closed.t)) : "0"} style={{ ...field, width: 170 }} />
                </label>
                <label>Where did it go?<br />
                  <select name="taken_to" defaultValue={closed?.taken_to === "OWNER" ? (closed.taken_owner_account_id ? `OWNERACC:${closed.taken_owner_account_id}` : "OWNER") : closed?.taken_to === "CASH" && closed.taken_cash_id ? `CASH:${closed.taken_cash_id}` : closed?.taken_bank_id ? `BANK:${closed.taken_bank_id}` : ""} style={{ ...field, width: 280 }}>
                    <option value="">Nothing taken</option>
                    {banks.map((b) => <option key={String(b.id)} value={`BANK:${b.id}`}>Deposited to {String(b.bank_name)}{b.account_label ? ` ${String(b.account_label)}` : ""}{b.account_number_last4 ? ` ••${b.account_number_last4}` : ""}</option>)}
                    {accounts.filter((a) => Number(a.id) !== accountId).map((a) => <option key={`c${a.id}`} value={`CASH:${a.id}`}>Handed to cash drawer: {String(a.cash_name)}</option>)}
                    {ownerAccounts.map((o) => <option key={`o${o.id}`} value={`OWNERACC:${o.id}`}>Moved to owner account: {String(o.account_name)}</option>)}
                    <option value="OWNER">Taken by the owner (no account)</option>
                  </select>
                </label>
              </div>
              {closed && takenJournal[0] && (
                <p>
                  <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <input type="checkbox" name="undo_books" value="1" />
                    Reverse the old entry in the books ({String(takenJournal[0].journal_no)}) if I change the cash taken away or where it went
                  </label>
                </p>
              )}
              <p>
                <label>Note (needed only if the count does not match)<br />
                  <input name="note" maxLength={300} defaultValue={closed?.note ? String(closed.note) : ""} style={{ ...field, width: "100%", maxWidth: 560 }} />
                </label>
              </p>
              <p style={{ color: "#64748b" }}>
                <strong>Took cash to the bank or gave it to the owner?</strong> Count only what is left in the drawer, put the
                amount taken under &ldquo;Cash taken away&rdquo; and choose where it went. Writing it only in the note keeps it in the
                drawer for tomorrow. It is entered in the books for you.
              </p>
              <button type="submit" className="btn-link btn-link-primary" style={bigBtn}>{closed ? "Save the change" : "Close the day"}</button>
            </form>
          </section>
        )}
      </>
    );
  }

  const [history] = account
    ? await db.execute<Row[]>(
        /*
         * Author: Ravi Shanker Vidapalapati
         * Change (31 Dec 2026, owner 31 Dec 12:19): each closing also shows the cash taken away and where it went.
         * Before: only Expected (already after the cash taken away), Counted and Difference, so a day with ₹31,000
         * taken to deposit showed "Expected ₹1,300, Counted ₹1,300, Matched" and the ₹31,000 was not visible.
         */
        `SELECT DATE_FORMAT(k.closing_date, '%Y-%m-%d') AS d, ROUND(k.expected_amount*100) AS e, ROUND(k.counted_amount*100) AS c,
                ROUND(k.difference*100) AS df, k.note, ROUND(k.taken_out*100) AS t, k.taken_to,
                b.bank_name, b.account_label, ca.cash_name AS to_drawer, oa.account_name AS to_owner
           FROM acct_cash_closings k
           LEFT JOIN acct_bank_accounts b ON b.id = k.taken_bank_id AND b.legal_business_id = k.legal_business_id
           LEFT JOIN acct_cash_accounts ca ON ca.id = k.taken_cash_id AND ca.legal_business_id = k.legal_business_id
           LEFT JOIN acct_owner_accounts oa ON oa.id = k.taken_owner_account_id AND oa.legal_business_id = k.legal_business_id
          WHERE k.legal_business_id = ? AND k.cash_account_id = ?
          ORDER BY k.closing_date DESC LIMIT 30`,
        [businessId, accountId]
      )
    : [[] as Row[]];

  return (
    <main style={{ padding: 24, maxWidth: 1000 }}>
      <h1>Close the day (cash count)</h1>
      <p style={{ color: "#64748b" }}>
        At the end of the day, count the cash in the drawer. The app shows what it should be, so a shortage is noticed the same day.
      </p>
      {q.saved && <p style={{ color: "#166534" }}>{q.saved.slice(0, 300)}</p>}
      {q.error && <p style={{ color: "#b91c1c" }}>{q.error.slice(0, 300)}</p>}

      <form method="get" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
        <label>Cash drawer<br />
          <select name="account" defaultValue={String(accountId)} style={field}>
            {accounts.map((a) => <option key={String(a.id)} value={String(a.id)}>{String(a.cash_name)}</option>)}
          </select>
        </label>
        <label>Day<br /><input type="date" name="date" defaultValue={date} max={today()} style={field} /></label>
        <button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer", fontSize: 16 }}>Show</button>
      </form>

      {body}

      <section style={box}>
        <h2>Earlier closings</h2>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
            <thead><tr><th style={cell}>Day</th><th style={right}>Expected</th><th style={right}>Counted</th><th style={right}>Difference</th><th style={right}>Taken away</th><th style={cell}>Note</th></tr></thead>
            <tbody>
              {history.map((h) => (
                <tr key={String(h.d)}>
                  <td style={cell}><Link href={`/accounting/cash-closing?account=${accountId}&date=${h.d}`}>{pretty(String(h.d))}</Link></td>
                  <td style={right}>{inr(BigInt(h.e))}</td>
                  <td style={right}>{inr(BigInt(h.c))}</td>
                  <td style={{ ...right, color: Number(h.df) === 0 ? "#166534" : "#b91c1c" }}>{Number(h.df) === 0 ? "Matched" : inr(BigInt(h.df))}</td>
                  <td style={right}>{Number(h.t) > 0 ? <>{inr(BigInt(h.t))}<br /><span style={{ color: "#64748b", fontSize: 13 }}>{takenWords(h)}</span></> : "—"}</td>
                  <td style={cell}>{h.note ?? ""}</td>
                </tr>
              ))}
              {history.length === 0 && <tr><td style={cell} colSpan={6}>No day has been closed yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

export default function CashClosingPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <CashClosingContent {...props} />
    </Suspense>
  );
}

/** Where cash taken away at a closing went, in plain words (31 Dec 2026). */
function takenWords(h: Row): string {
  if (h.taken_to === "BANK") return `to the bank${h.bank_name ? ` (${String(h.bank_name)}${h.account_label ? ` ${String(h.account_label)}` : ""})` : ""}`;
  if (h.taken_to === "CASH") return `to drawer ${String(h.to_drawer ?? "")}`.trim();
  if (h.taken_to === "OWNER") return h.to_owner ? `by the owner (${String(h.to_owner)})` : "by the owner";
  return "not entered in the books";
}
