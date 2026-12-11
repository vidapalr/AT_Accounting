import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { inr } from "@/lib/reports/money";
import { cell, field, muted, bigButton, box } from "@/lib/ui/styles";
import { EmptyState, Field, Notice, Section } from "@/components/ui";
import type { Movement, Places } from "@/lib/capital-by-place";
import { inPlace, placeLabel, placed } from "@/lib/capital-by-place";
import { passbook, transfers } from "@/lib/person-statement";
import { loadLinkedSuppliers, loadPersonAccounts, loadSupplierSide, personLinksReady } from "@/lib/person-data";
import { linkSupplierToPersonAction } from "@/lib/person-actions";
import { getAccountPositions } from "@/lib/reports/report-data";

type Row = RowDataPacket & Record<string, string | number | null>;
const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const m0 = (p: bigint) => (p === 0n ? "" : inr(p));

export type StatementQuery = { person?: string; place?: string; from?: string; to: string };

/**
 * Money in each place > Statement: one person's passbook (date, what, place, paid to, money in, paid back,
 * profit, balance), their supplier account when the same person is also a supplier (kept separate), and the
 * bank transfers that paid several things at once.
 */
export default async function PersonStatement({ businessId, all, places, ownerName, q }: {
  businessId: number; all: Movement[]; places: Places; ownerName: string; q: StatementQuery;
}) {
  const [parties] = await db.execute<Row[]>(`SELECT id, full_name FROM acct_funding_parties WHERE legal_business_id = ? ORDER BY full_name`, [businessId]);
  const person = q.person === "owner" || (q.person && parties.some((p) => `p${p.id}` === q.person)) ? q.person : "owner";
  const partyId = person === "owner" ? null : Number(person.slice(1));
  const name = partyId === null ? `${ownerName} (owner)` : String(parties.find((p) => Number(p.id) === partyId)?.full_name ?? "");
  const mine = all.map((m) => placed(m, places)).filter((m) => (partyId === null ? m.who.kind === "OWNER" : m.who.kind === "INVESTOR" && m.who.partyId === partyId));
  const placeKeys = [...new Map(mine.map((m) => [m.branchId !== null ? `B${m.branchId}` : m.divisionId !== null ? `D${m.divisionId}` : "G", placeLabel(m, places)])).entries()];
  const book = passbook(mine.filter((m) => inPlace(m, q.place)), (m) => placeLabel(m, places), { from: q.from, to: q.to });

  const ready = await personLinksReady();
  const linked = partyId === null ? [] : await loadLinkedSuppliers(businessId, partyId);
  const sides = await Promise.all(linked.map((s) => loadSupplierSide(businessId, s)));
  const accounts = partyId === null ? [] : await loadPersonAccounts(businessId, partyId);
  const [free] = partyId === null || !ready ? [[] as Row[]] : await db.execute<Row[]>(
    `SELECT id, supplier_name FROM acct_suppliers WHERE legal_business_id = ? AND funding_party_id IS NULL AND status = 'ACTIVE' ORDER BY supplier_name`, [businessId]);
  const moves = transfers([
    ...book.lines.map((l) => ({ transferNo: l.transferNo, date: l.date, paidTo: l.paidTo, what: l.what, ref: l.ref, amount: l.back + l.profit })),
    ...sides.flatMap((s) => s.rows.filter((r) => r.kind === "PAYMENT").map((r) => ({ transferNo: r.transferNo, date: r.date, paidTo: r.paidTo, what: `Supplier bill payment (${s.supplier.name})`, ref: r.ref, amount: r.amount }))),
  ]);
  // Where the balance comes from (one line per kind of entry), and the investor's own bank accounts as the
  // dashboard shows them, so the two can be checked against each other.
  const kinds = new Map<string, { putIn: bigint; back: bigint; profit: bigint; count: number }>();
  for (const l of book.lines) {
    const k = kinds.get(l.what) ?? { putIn: 0n, back: 0n, profit: 0n, count: 0 };
    k.putIn += l.putIn; k.back += l.back; k.profit += l.profit; k.count += 1;
    kinds.set(l.what, k);
  }
  const accountIds = new Set(accounts.map((a) => a.id));
  const theirBanks = partyId === null ? [] : (await getAccountPositions(db, businessId, q.to)).investorBanks.filter((b) => accountIds.has(b.id));

  // Payments saved as drafts (for example from Pay a person) show here until they are confirmed against the bank.
  const waiting: Row[] = [];
  if (partyId !== null && ready) {
    const [ft] = await db.execute<Row[]>(
      `SELECT t.transaction_no AS ref, t.transaction_type AS kind, t.amount, t.transfer_no, DATE_FORMAT(t.transaction_date, '%Y-%m-%d') AS d
         FROM acct_funding_transactions t JOIN acct_funding_agreements a ON a.id = t.agreement_id AND a.legal_business_id = t.legal_business_id
        WHERE t.legal_business_id = ? AND a.party_id = ? AND t.status = 'DRAFT' ORDER BY t.transaction_date, t.id`,
      [businessId, partyId]
    );
    waiting.push(...ft);
    if (linked.length) {
      const [pp] = await db.execute<Row[]>(
        `SELECT p.payment_no AS ref, 'SUPPLIER' AS kind, p.amount, p.transfer_no, DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS d
           FROM acct_purchase_payments p JOIN acct_purchase_headers h ON h.id = p.purchase_id AND h.legal_business_id = p.legal_business_id
          WHERE p.legal_business_id = ? AND p.status = 'DRAFT' AND h.supplier_id IN (${linked.map(() => "?").join(",")}) ORDER BY p.payment_date, p.id`,
        [businessId, ...linked.map((l) => l.id)]
      );
      waiting.push(...pp);
    }
  }
  const excel = `/api/person-statement?${new URLSearchParams({ person, ...(q.place ? { place: q.place } : {}), ...(q.from ? { from: q.from } : {}), to: q.to })}`;

  return (
    <>
      <form method="get" action="/accounting/money-by-place" className="no-print" style={{ display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap", marginTop: 12 }}>
        <input type="hidden" name="tab" value="statement" />
        <Field label="Person">
          <select name="person" defaultValue={person} style={field}>
            <option value="owner">{ownerName} (owner)</option>
            {parties.map((p) => <option key={String(p.id)} value={`p${p.id}`}>{String(p.full_name)}</option>)}
          </select>
        </Field>
        <Field label="Place">
          <select name="place" defaultValue={q.place ?? ""} style={field}>
            <option value="">All places</option>
            {placeKeys.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </Field>
        <Field label="From"><input type="date" name="from" defaultValue={q.from ?? ""} max={q.to} style={field} /></Field>
        <Field label="To"><input type="date" name="to" defaultValue={q.to} style={field} /></Field>
        <button type="submit" className="btn-link btn-link-primary" style={bigButton}>Show</button>
        <a className="btn-link" href={excel}>Excel</a>
        {partyId !== null && ready && <Link className="btn-link" href={`/accounting/pay-person?party=${partyId}`}>Pay this person</Link>}
      </form>

      {waiting.length > 0 && (
        <Notice tone="info">
          Waiting to be confirmed against the bank statement (not in the statement yet):{" "}
          {waiting.map((w) => `${w.d} ${w.kind === "SUPPLIER" ? "supplier payment" : w.kind === "PRINCIPAL_REPAID" ? "capital back" : w.kind === "RETURN_PAID" ? "profit" : "money in"} ${inr(BigInt(Math.round(Number(w.amount) * 100)))}${w.transfer_no ? ` (${w.transfer_no})` : ""}`).join("; ")}.{" "}
          Confirm on <Link href="/funding/transactions">Money received and returned</Link> and supplier payments.
        </Notice>
      )}
      <Section title={`${name}: money invested${q.place ? `, ${placeKeys.find(([k]) => k === q.place)?.[1] ?? ""}` : ""}`}>
        {book.lines.length === 0 && book.opening === 0n ? (
          <EmptyState>No money in or out for this person{q.place ? " here" : ""} yet.</EmptyState>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 860 }} data-no-filters>
              <thead>
                <tr>
                  <th style={cell}>Date</th><th style={cell}>What</th><th style={cell}>Place</th><th style={cell}>Ref</th><th style={cell}>Paid to</th>
                  <th style={right}>Money in</th><th style={right}>Paid back</th><th style={right}>Profit paid</th><th style={right}>Balance still in</th>
                </tr>
              </thead>
              <tbody>
                {q.from && (
                  <tr><td style={cell}>{q.from}</td><td style={{ ...cell, fontStyle: "italic" }} colSpan={7}>Brought forward</td><td style={{ ...right, fontWeight: 700 }}>{inr(book.opening)}</td></tr>
                )}
                {book.lines.map((l, i) => (
                  <tr key={`${l.ref}-${i}`}>
                    <td style={cell}>{l.date}</td>
                    <td style={cell}>{l.what}{l.transferNo ? <div style={muted}>Transfer {l.transferNo}</div> : null}</td>
                    <td style={cell}>{l.place}</td>
                    <td style={cell}>{l.ref}</td>
                    <td style={cell}>{l.paidTo ?? ""}</td>
                    <td style={right}>{m0(l.putIn)}</td>
                    <td style={right}>{m0(l.back)}</td>
                    <td style={right}>{m0(l.profit)}</td>
                    <td style={{ ...right, fontWeight: 700 }}>{inr(l.balance)}</td>
                  </tr>
                ))}
                <tr>
                  <td style={{ ...cell, fontWeight: 700 }} colSpan={5}>Total for the dates shown</td>
                  <td style={{ ...right, fontWeight: 700 }}>{inr(book.putIn)}</td>
                  <td style={{ ...right, fontWeight: 700 }}>{inr(book.back)}</td>
                  <td style={{ ...right, fontWeight: 700 }}>{inr(book.profit)}</td>
                  <td style={{ ...right, fontWeight: 700 }}>{inr(book.closing)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        <p style={muted}>Balance still in = money in − paid back. Profit paid does not reduce it.</p>
      </Section>

      {kinds.size > 0 && (
        <Section title="Where the balance comes from">
          <table style={{ width: "100%", borderCollapse: "collapse", maxWidth: 820 }} data-no-filters>
            <thead><tr><th style={cell}>Kind of entry</th><th style={right}>Entries</th><th style={right}>Money in</th><th style={right}>Paid back</th><th style={right}>Profit paid</th></tr></thead>
            <tbody>
              {[...kinds.entries()].map(([k, v]) => (
                <tr key={k}><td style={cell}>{k}</td><td style={right}>{v.count}</td><td style={right}>{m0(v.putIn)}</td><td style={right}>{m0(v.back)}</td><td style={right}>{m0(v.profit)}</td></tr>
              ))}
            </tbody>
          </table>
          {theirBanks.length > 0 && (
            <div style={{ ...box, marginTop: 12 }}>
              <strong>Check against their bank account{theirBanks.length > 1 ? "s" : ""} (as on the Dashboard)</strong>
              {theirBanks.map((b) => (
                <p key={b.id} style={{ margin: "6px 0" }}>
                  {b.label} {b.detail}: paid out {inr(b.paidOut)}, customers paid in {inr(b.received)}, deposits and opening {inr(b.opening + b.deposits)}.
                  Net money of theirs used through this account: <strong>{inr(b.paidOut - b.received - b.opening - b.deposits)}</strong>.
                </p>
              ))}
              <p style={{ ...muted, margin: 0 }}>
                The balance above is that net figure plus money they gave directly, stock they brought in and bills paid from their cash, less capital paid back.
                If a figure looks wrong, the &ldquo;Kind of entry&rdquo; lines show which records to check.
              </p>
            </div>
          )}
        </Section>
      )}

      {partyId !== null && (
        <div id="supplier">
          {sides.map((s) => (
            <Section key={s.supplier.id} title={`${name} as supplier: ${s.supplier.name} (${s.balance > 0n ? `we owe ${inr(s.balance)}` : s.balance < 0n ? `they owe us ${inr(-s.balance)}` : "settled"})`}>
              <p style={muted}>A separate account: supplier bills are closed by paying them; the investment above is closed by paying it back.</p>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }} data-no-filters>
                  <thead><tr><th style={cell}>Date</th><th style={cell}>What</th><th style={cell}>Ref</th><th style={cell}>Paid to</th><th style={right}>Bill</th><th style={right}>Paid or returned</th><th style={right}>We owe</th></tr></thead>
                  <tbody>
                    {s.rows.filter((r) => (!q.from || r.date >= q.from) && r.date <= q.to).map((r, i) => (
                      <tr key={`${r.ref}-${i}`}>
                        <td style={cell}>{r.date}</td>
                        <td style={cell}>{r.kind === "BILL" ? "Supplier bill" : r.kind === "PAYMENT" ? "Paid" : r.kind === "RETURN" ? "Goods returned" : "Refund from them"}{r.transferNo ? <div style={muted}>Transfer {r.transferNo}</div> : null}</td>
                        <td style={cell}>{r.ref}</td>
                        <td style={cell}>{r.paidTo ?? ""}</td>
                        <td style={right}>{r.effect > 0n ? inr(r.effect) : ""}</td>
                        <td style={right}>{r.effect < 0n ? inr(-r.effect) : ""}</td>
                        <td style={{ ...right, fontWeight: 700 }}>{inr(r.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <form action={linkSupplierToPersonAction} className="no-print" style={{ marginTop: 8 }}>
                <input type="hidden" name="party_id" value={partyId} />
                <input type="hidden" name="supplier_id" value={s.supplier.id} />
                <input type="hidden" name="unlink" value="1" />
                <button type="submit" className="btn-link">Unlink this supplier</button>
              </form>
            </Section>
          ))}

          {moves.length > 0 && (
            <Section title="Bank transfers that paid several things">
              <table style={{ width: "100%", borderCollapse: "collapse" }} data-no-filters>
                <thead><tr><th style={cell}>Transfer</th><th style={cell}>Date</th><th style={cell}>Paid to</th><th style={cell}>Parts</th><th style={right}>Total</th></tr></thead>
                <tbody>
                  {moves.map((t) => (
                    <tr key={t.transferNo}>
                      <td style={cell}>{t.transferNo}</td><td style={cell}>{t.date}</td><td style={cell}>{t.paidTo ?? ""}</td>
                      <td style={cell}>{t.parts.map((p) => `${p.what} ${p.ref}: ${inr(p.amount)}`).join("; ")}</td>
                      <td style={{ ...right, fontWeight: 700 }}>{inr(t.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p style={muted}>The total should match the one line on the bank statement.</p>
            </Section>
          )}

          <div style={{ ...box, marginTop: 16 }} className="no-print">
            <strong>Same person as a supplier?</strong>
            {!ready ? (
              <Notice tone="warn">Run database file 130_person_links_paid_to.sql in phpMyAdmin to link suppliers and record where payments went.</Notice>
            ) : (
              <form action={linkSupplierToPersonAction} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", marginTop: 8 }}>
                <input type="hidden" name="party_id" value={partyId} />
                <Field label="Link a supplier">
                  <select name="supplier_id" required defaultValue="" style={field}>
                    <option value="" disabled>Choose the supplier</option>
                    {free.map((f) => <option key={String(f.id)} value={String(f.id)}>{String(f.supplier_name)}</option>)}
                  </select>
                </Field>
                <button type="submit" className="btn-link btn-link-primary">Link</button>
              </form>
            )}
            <p style={{ ...muted, marginBottom: 0 }}>
              Their bank accounts for payments: {accounts.length ? accounts.map((a) => a.label).join(", ") : "none yet"}. Add one on <Link href="/accounting/bank-accounts">Bank accounts</Link> (owner: Investor, choose this person).
            </p>
          </div>
        </div>
      )}
    </>
  );
}
