import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { inr, todayInIndia } from "@/lib/reports/money";
import { cell, box, field, muted, bigButton, formGrid } from "@/lib/ui/styles";
import { EmptyState, Field, Notice, PageHeader, Section } from "@/components/ui";
import { loadSupplierBills } from "@/lib/party-link";
import { loadLinkedSuppliers, loadPersonAccounts, personLinksReady } from "@/lib/person-data";
import { closeTransferAction, finishTransferAction, payPersonAction, resolvePartAction } from "@/lib/pay-person-actions";
import { partsNeedingCheck, unfinishedTransfers } from "@/lib/pay-person-transfer";
import SubmitButton from "@/components/SubmitButton";

type Row = RowDataPacket & Record<string, string | number | null>;
type Props = { searchParams: Promise<{ party?: string; error?: string; saved?: string }> };
const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };

/**
 * Pay a person (owner, 11 Dec 2026): one bank transfer to someone who is a supplier and an investor (maybe in
 * several branches), split into its parts. Each part becomes its own draft payment with one transfer number,
 * so the supplier account and each investment stay separate and close on their own.
 */
async function Content({ searchParams }: Props) {
  const user = await requireGroupOwner();
  const q = await searchParams;
  const businessId = user.legal_business_id;
  const partyId = Number(q.party);
  const [p] = Number.isSafeInteger(partyId) && partyId > 0
    ? await db.execute<Row[]>(`SELECT id, full_name FROM acct_funding_parties WHERE legal_business_id = ? AND id = ?`, [businessId, partyId])
    : [[] as Row[]];
  // Review D16e (16 Dec 2026): every part waiting to be checked, in the whole company, stays listed here until resolved.
  const waiting = await partsNeedingCheck(db, businessId);
  const waitingList = waiting.length > 0 && (
    <Section title={`Needs checking (${waiting.length})`}>
      <Notice tone="warn">A payment was found for these parts, but it does not match the transfer. Nothing is paid again. Look at the payment, put it right on its own screen if needed, then mark the part as checked with what you found.</Notice>
      {waiting.map((w) => (
        <div key={`${w.transferId}-${w.partNo}`} style={{ ...box, marginBottom: 8 }}>
          <strong>{w.transferNo}, part {w.partNo}</strong> ({w.partyName}, {w.kind === "SUPPLIER" ? "supplier bills" : w.kind === "CAPITAL" ? "capital back" : "profit"} {inr(w.amountPaise)}{w.recordNo ? `, payment ${w.recordNo}` : ""}): {w.reason ?? ""}
          <form action={resolvePartAction} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
            <input type="hidden" name="transfer_id" value={w.transferId} />
            <input type="hidden" name="part_no" value={w.partNo} />
            <input type="hidden" name="party_id" value={partyId > 0 ? partyId : w.partyId} />
            {/* Review D17 (17 Dec 2026): the owner says what he found; no answer is chosen for him. */}
            <select name="found" required defaultValue="" style={{ ...field, flex: "0 1 220px" }}>
              <option value="" disabled>What did you find?</option>
              <option value="PAID">Payment was made</option>
              <option value="NOT_PAID">No money went out</option>
            </select>
            <input name="note" required minLength={10} maxLength={500} placeholder="What you found and what was done" style={{ ...field, flex: "1 1 260px" }} />
            <SubmitButton label="Mark as checked" question="Record what you found? It is checked against the payment in the books and kept in the history." />
          </form>
        </div>
      ))}
    </Section>
  );
  if (!p[0]) {
    return (
      <main style={{ maxWidth: 900 }}>
        <PageHeader title="Pay a person" />
        {q.saved && <Notice tone="ok">{q.saved.slice(0, 400)}</Notice>}
        {q.error && <Notice tone="error">Not done: {q.error.slice(0, 400)}</Notice>}
        {waitingList}
        <EmptyState>Open a person from <Link href="/accounting/money-by-place?tab=statement">Money in each place &gt; Statement</Link> and press &ldquo;Pay this person&rdquo;.</EmptyState>
      </main>
    );
  }
  const name = String(p[0].full_name);
  if (!(await personLinksReady())) {
    return (
      <main style={{ maxWidth: 900 }}>
        <PageHeader title={`Pay ${name}`} />
        <Notice tone="warn">Run database file 130_person_links_paid_to.sql in phpMyAdmin first.</Notice>
      </main>
    );
  }

  const [accounts, suppliers] = await Promise.all([loadPersonAccounts(businessId, partyId), loadLinkedSuppliers(businessId, partyId)]);
  const unfinished = await unfinishedTransfers(db, businessId, partyId);
  const [divisions] = await db.execute<Row[]>(`SELECT id, name FROM acct_divisions WHERE legal_business_id = ?`, [businessId]);
  const divName = (id: number) => String(divisions.find((d) => Number(d.id) === id)?.name ?? `Division ${id}`);
  const supplierDues: { supplierId: number; supplier: string; divisionId: number; due: bigint; bills: number }[] = [];
  for (const s of suppliers) {
    const bills = await loadSupplierBills(db, businessId, s.id);
    for (const d of [...new Set(bills.map((b) => b.divisionId))]) {
      const mine = bills.filter((b) => b.divisionId === d);
      supplierDues.push({ supplierId: s.id, supplier: s.name, divisionId: d, due: mine.reduce((t, b) => t + b.due, 0n), bills: mine.length });
    }
  }
  const [agreements] = await db.execute<Row[]>(
    `SELECT a.id, a.agreement_no, d.name AS division_name, b.branch_name,
            COALESCE((SELECT SUM(CASE WHEN t.transaction_type = 'FUNDING_RECEIVED' AND t.status = 'VERIFIED' THEN ROUND(t.amount * 100)
                                      WHEN t.transaction_type = 'PRINCIPAL_REPAID' AND t.status IN ('VERIFIED','DRAFT') THEN -ROUND(t.amount * 100) ELSE 0 END)
                        FROM acct_funding_transactions t WHERE t.legal_business_id = a.legal_business_id AND t.agreement_id = a.id), 0) AS owed
       FROM acct_funding_agreements a
       LEFT JOIN acct_divisions d ON d.id = a.division_id AND d.legal_business_id = a.legal_business_id
       LEFT JOIN acct_branches b ON b.id = a.branch_id AND b.legal_business_id = a.legal_business_id
      WHERE a.legal_business_id = ? AND a.party_id = ? AND a.status = 'ACTIVE' ORDER BY a.agreement_no`,
    [businessId, partyId]
  );
  const [banks] = await db.execute<Row[]>(
    `SELECT id, bank_name, account_label, account_number_last4 FROM acct_bank_accounts
      WHERE legal_business_id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE' AND verification_status = 'VERIFIED' ORDER BY bank_name`,
    [businessId]
  );

  return (
    <main style={{ maxWidth: 960 }}>
      <PageHeader
        title={`Pay ${name}`}
        intro="One bank transfer that pays several things for this person. Type how much of the transfer goes to each part; each part is saved as its own draft payment with one transfer number, so the supplier account and each investment stay separate."
      />
      <p className="no-print"><Link href={`/accounting/money-by-place?tab=statement&person=p${partyId}`}>Back to {name}&rsquo;s statement</Link></p>
      {q.saved && <Notice tone="ok">{q.saved.slice(0, 400)}</Notice>}
      {q.error && <Notice tone="error">Not done: {q.error.slice(0, 400)}</Notice>}
      {/* Review D16c (16 Dec 2026), Ravi Shanker Vidapalapati: transfers not fully saved, with what is missing and a button
          that makes only the missing parts (each part has its own reference, so nothing is made twice). */}
      {waitingList}
      {unfinished.length > 0 && (
        <Notice tone="warn">
          {unfinished.map((t) => (
            <div key={t.id} style={{ marginBottom: 8 }}>
              <strong>Transfer {t.transferNo} is not fully saved.</strong>{" "}
              {t.parts.map((x) => `Part ${x.partNo} (${x.kind === "SUPPLIER" ? "supplier bills" : x.kind === "CAPITAL" ? "capital back" : "profit"} ${inr(x.amountPaise)}): ${x.status === "SAVED" ? `saved ${x.recordNo}` : x.status === "FAILED" ? `not saved, ${x.lastError ?? ""} (${x.attempts} tries)` : x.status === "CANCELLED" ? "closed" : x.status === "CHECKED_PAID" ? `paid ${x.recordNo ?? ""} (checked by the owner)` : x.status === "CHECKED_NOT_PAID" ? "NOT paid: checked by the owner, no money went out" : x.status === "CHECKED" ? "checked by the owner (outcome not recorded; not counted as paid)" : x.status === "NEEDS_CHECK" ? `NEEDS CHECKING, not made again: ${x.lastError ?? ""}` : x.status === "MAKING" ? "being made" : "not tried yet"}`).join("; ")}.
              <form action={finishTransferAction} style={{ display: "inline", marginLeft: 8 }}>
                <input type="hidden" name="transfer_id" value={t.id} />
                <input type="hidden" name="party_id" value={partyId} />
                <SubmitButton label="Finish this transfer" question="Make the parts that are still missing? Parts already saved are not made again." />
              </form>
              <form action={closeTransferAction} style={{ display: "inline", marginLeft: 8 }}>
                <input type="hidden" name="transfer_id" value={t.id} />
                <input type="hidden" name="party_id" value={partyId} />
                <SubmitButton label="Close: do not make the missing parts" className="btn-link" question="Close this transfer? The parts not saved will not be made; the saved parts stay." />
              </form>
            </div>
          ))}
        </Notice>
      )}
      {accounts.length === 0 && <Notice tone="warn">{name} has no bank account saved yet. Add their account (for example Axis) on <Link href="/accounting/bank-accounts">Bank accounts</Link>, owner Investor, choose {name}.</Notice>}
      {banks.length === 0 && <Notice tone="warn">No checked group bank account to pay from.</Notice>}

      <form action={payPersonAction}>
        <input type="hidden" name="party_id" value={partyId} />
        {/* Review D16b (16 Dec 2026): one-time reference; the transfer is saved once even if sent twice. */}
        <input type="hidden" name="submit_token" value={randomUUID()} />
        <Section title="1. The transfer">
          <div style={{ ...box, ...formGrid }}>
            <Field label="Date"><input type="date" name="payment_date" required defaultValue={todayInIndia()} max={todayInIndia()} style={field} /></Field>
            <Field label="How">
              <select name="payment_method" defaultValue="BANK_TRANSFER" style={field}>
                <option value="BANK_TRANSFER">Bank transfer</option><option value="UPI">UPI</option><option value="CHEQUE">Cheque</option>
              </select>
            </Field>
            <Field label="Paid from (group bank)">
              <select name="bank_id" required defaultValue="" style={field}>
                <option value="" disabled>Choose</option>
                {banks.map((b) => <option key={String(b.id)} value={String(b.id)}>{String(b.bank_name)} {String(b.account_label ?? "")} ••{String(b.account_number_last4 ?? "")}</option>)}
              </select>
            </Field>
            <Field label={`Paid to (${name}'s account)`}>
              <select name="paid_to" required defaultValue={accounts.length === 1 ? String(accounts[0].id) : ""} style={field}>
                <option value="" disabled>Choose</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </Field>
            <Field label="Bank reference (UTR)"><input name="payment_reference" maxLength={120} style={field} /></Field>
            <Field label="Note"><input name="remarks" maxLength={400} style={field} /></Field>
          </div>
        </Section>

        <Section title="2. What it pays">
          {supplierDues.length === 0 && agreements.length === 0 ? (
            <EmptyState>Nothing to pay: no unpaid supplier bills and no active agreements.</EmptyState>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse" }} data-no-filters>
              <thead><tr><th style={cell}>Part</th><th style={right}>Still owed</th><th style={right}>Pay now (₹)</th></tr></thead>
              <tbody>
                {supplierDues.map((d) => (
                  <tr key={`s${d.supplierId}-${d.divisionId}`}>
                    <td style={cell}>Supplier bills: {d.supplier} ({divName(d.divisionId)})<div style={muted}>{d.bills} bill(s), oldest paid first</div></td>
                    <td style={right}>{inr(d.due)}</td>
                    <td style={right}><input name={`sup_${d.supplierId}_${d.divisionId}`} inputMode="decimal" placeholder="0" style={{ ...field, width: 140, textAlign: "right" }} /></td>
                  </tr>
                ))}
                {agreements.map((a) => {
                  const where = String(a.branch_name ?? a.division_name ?? "Group");
                  return [
                    <tr key={`c${a.id}`}>
                      <td style={cell}>Capital back: {String(a.agreement_no)} ({where})</td>
                      <td style={right}>{inr(BigInt(Math.round(Number(a.owed ?? 0))))}</td>
                      <td style={right}><input name={`cap_${a.id}`} inputMode="decimal" placeholder="0" style={{ ...field, width: 140, textAlign: "right" }} /></td>
                    </tr>,
                    <tr key={`p${a.id}`}>
                      <td style={cell}>
                        Profit or return: {String(a.agreement_no)} ({where})
                        <div><select name={`trt_${a.id}`} defaultValue="PROFIT_SHARE" style={{ ...field, width: "auto", marginTop: 4 }} aria-label="Treat as">
                          <option value="PROFIT_SHARE">Share of profit</option><option value="COST">Cost (reduces profit)</option>
                        </select></div>
                      </td>
                      <td style={right}>—</td>
                      <td style={right}><input name={`pro_${a.id}`} inputMode="decimal" placeholder="0" style={{ ...field, width: 140, textAlign: "right" }} /></td>
                    </tr>,
                  ];
                })}
              </tbody>
            </table>
          )}
          <p style={muted}>The parts should add up to the one amount on the bank statement. Each part is checked on its own (no more than a bill or the capital still owed).</p>
        </Section>
        <button type="submit" className="btn-link btn-link-primary" style={bigButton} disabled={accounts.length === 0 || banks.length === 0}>Save the transfer as drafts</button>
      </form>
    </main>
  );
}

export default function PayPersonPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
