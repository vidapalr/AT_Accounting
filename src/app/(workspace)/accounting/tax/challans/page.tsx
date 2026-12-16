import { Suspense } from "react";
import Link from "next/link";

import { requireAccess } from "@/lib/auth";
import { todayInIndia } from "@/lib/format";
import { inr } from "@/lib/reports/money";
import { loadChallans, loadTaxDocuments, taxTablesReady } from "@/lib/tax/data";
import { parseTaxYear, taxYearLabel, taxYearOf } from "@/lib/tax/tax-year";
import { addChallanAction, cancelChallanAction, recoverReceiptUploadsAction, setChallanPaidFromAction, uploadChallanReceiptAction } from "@/lib/tax-actions";
import { unfinishedReceiptUploads } from "@/lib/tax/challan-save";
import { db } from "@/lib/db";
import { paymentAccounts, type PaymentAccount } from "@/lib/payment-accounts";
import { paidFromWords } from "@/lib/tax/paid-from";
import OwnerMoneyPicker from "@/components/accounting/OwnerMoneyPicker";
import { randomUUID } from "node:crypto";
import TaxPackNav from "@/components/accounting/TaxPackNav";
import SubmitButton from "@/components/SubmitButton";
import { EmptyState, Field, Notice, PageHeader, ResultNotice, Section } from "@/components/ui";
import { cellTopCompact as cell, fieldFull, formGrid, muted } from "@/lib/ui/styles";

type Props = { searchParams: Promise<{ year?: string; saved?: string; error?: string }> };
const KIND_WORDS: Record<string, string> = { ADVANCE: "Advance tax", SELF_ASSESSMENT: "Self-assessment tax", OTHER: "Other tax" };

async function Content({ searchParams }: Props) {
  const user = await requireAccess("tax");
  const q = await searchParams;
  const today = todayInIndia();
  const year = parseTaxYear(q.year, today);
  const ready = await taxTablesReady();
  const challans = await loadChallans(user.legal_business_id, year);
  const accounts = await paymentAccounts(user.legal_business_id);
  const docs = await loadTaxDocuments(user.legal_business_id, year);
  const receiptFor = new Map(docs.filter((d) => d.challanId !== null).map((d) => [d.challanId, d.id]));
  const total = challans.reduce((t, c) => t + c.amount, 0n);
  const unfinished = await unfinishedReceiptUploads(db, user.legal_business_id);

  return (
    <main style={{ maxWidth: 1000 }}>
      <PageHeader title="Tax paid" intro={`Advance tax and self-assessment tax paid for ${taxYearLabel(year)}. Enter each challan after paying on the e-filing site.`} />
      <TaxPackNav current="/accounting/tax/challans" year={year} thisYear={taxYearOf(today)} />
      <ResultNotice result={q.saved ? "saved" : q.error ? "error" : undefined} messages={{ saved: { tone: "ok", text: q.saved ?? "" }, error: { tone: "error", text: q.error ?? "" } }} />
      {!ready ? <Notice tone="error">Run migration 089 in phpMyAdmin first.</Notice> : null}
      {/* Review D16c (16 Dec 2026): receipt uploads left in the middle are finished or cleared on request; nothing is deleted while unsure. */}
      {unfinished > 0 ? (
        <Notice tone="warn">
          {unfinished} receipt upload{unfinished === 1 ? " was" : "s were"} not finished.{" "}
          <form action={recoverReceiptUploadsAction} style={{ display: "inline" }}>
            <input type="hidden" name="year" value={year} />
            <SubmitButton label="Finish unfinished uploads" className="btn-link" />
          </form>
        </Notice>
      ) : null}
      {/* Tracker 1.61 part C (16 Dec 2026), Ravi Shanker Vidapalapati. Before: the money had to be entered again in
          Owner money; now "Paid from" books it here, once. */}
      <Notice tone="info">
        Choose where the tax was paid from. Paid from a business bank account or cash drawer, it is booked as the owner taking money out (drawings), so <strong>do not also enter it in <Link href="/accounting/owner-money">Owner money</Link></strong>. Paid from your own money, nothing is booked. Payments already entered in Owner money before: choose &ldquo;Already entered in Owner money&rdquo;.
      </Notice>

      <form action={addChallanAction}>
        <input type="hidden" name="year" value={year} />
        {/* Review D16-02 (16 Dec 2026): one-time reference, so a double click or a resent form saves once. */}
        <input type="hidden" name="submit_token" value={randomUUID()} />
        <Section title="Enter a tax payment">
          <div style={formGrid}>
            <Field label="Kind">
              <select name="kind" defaultValue="ADVANCE" style={fieldFull}>
                <option value="ADVANCE">Advance tax (during the year)</option>
                <option value="SELF_ASSESSMENT">Self-assessment tax (after the year, before the return)</option>
                <option value="OTHER">Other</option>
              </select>
            </Field>
            <Field label="Date paid"><input type="date" name="paid_on" defaultValue={today} required style={fieldFull} /></Field>
            <Field label="Amount (₹)"><input name="amount" inputMode="decimal" required style={fieldFull} /></Field>
            <Field label="BSR code" hint="7 numbers on the challan receipt."><input name="bsr_code" inputMode="numeric" maxLength={7} style={fieldFull} /></Field>
            <Field label="Challan serial number"><input name="challan_serial" inputMode="numeric" maxLength={10} style={fieldFull} /></Field>
            <Field label="Challan receipt (PDF or photo, optional)"><input type="file" name="receipt" accept="application/pdf,image/jpeg,image/png" style={fieldFull} /></Field>
            <Field label="Paid from">
              <PaidFromSelect accounts={accounts} />
            </Field>
            <Field label="If already entered in Owner money: which entry" hint="Withdrawals of the same date and amount, searched over all dates.">
              <OwnerMoneyPicker style={fieldFull} />
            </Field>
          </div>
          <label style={{ display: "block", margin: "8px 0" }}><input type="checkbox" name="separate_payment" value="1" /> This is a separate payment (not one already entered in Owner money)</label>
          <Field label="Note (optional)"><input name="note" maxLength={250} style={fieldFull} /></Field>
        </Section>
        <SubmitButton label="Save tax payment" />
      </form>

      <Section title={`Payments for ${taxYearLabel(year)}`}>
        {challans.length === 0 ? (
          <EmptyState>No tax payments entered for this year yet.</EmptyState>
        ) : (
          <div style={{ overflowX: "auto" }}>{/* tracker 1.61: one more column; scrolls on a phone */}
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={cell}>Date</th><th style={cell}>Kind</th><th style={{ ...cell, textAlign: "right" }}>Amount</th><th style={cell}>BSR / serial</th><th style={cell}>Receipt</th><th style={cell}>Paid from</th><th style={cell}></th></tr></thead>
            <tbody>
              {challans.map((c) => {
                const receipt = receiptFor.get(c.id);
                return (
                  <tr key={c.id}>
                    <td style={cell}>{c.paidOn}</td>
                    <td style={cell}>{KIND_WORDS[c.kind] ?? c.kind}{c.note ? <span style={{ ...muted, display: "block" }}>{c.note}</span> : null}</td>
                    <td style={{ ...cell, textAlign: "right" }}>{inr(c.amount)}</td>
                    <td style={cell}>{c.bsrCode ?? "—"} / {c.serial ?? "—"}</td>
                    <td style={cell}>
                      {receipt ? <a href={`/api/tax/document/${receipt}`}>Open</a> : "—"}
                      {/* Review D16b (16 Dec 2026): add a receipt later (after a failed upload), or replace it; kept in the history. */}
                      <form action={uploadChallanReceiptAction} encType="multipart/form-data" style={{ marginTop: 6 }}>
                        <input type="hidden" name="year" value={year} />
                        <input type="hidden" name="challan_id" value={c.id} />
                        {receipt ? <input type="hidden" name="replace" value="1" /> : null}
                        <input type="file" name="receipt" required accept="application/pdf,image/jpeg,image/png" style={{ maxWidth: 180 }} />
                        <SubmitButton label={receipt ? "Replace receipt" : "Upload receipt"} className="btn-link" />
                      </form>
                    </td>
                    <td style={cell}>
                      {paidFromWords(c.paidFrom, c.paidFromLabel)}
                      {c.paidFrom === null && (
                        <form action={setChallanPaidFromAction} style={{ marginTop: 6 }}>
                          <input type="hidden" name="year" value={year} />
                          <input type="hidden" name="id" value={c.id} />
                          <PaidFromSelect accounts={accounts} />
                          {/* Review D16b: searched in the database for this payment's date and amount (all dates, no 500 limit). */}
                          <OwnerMoneyPicker date={c.paidOn} amount={(Number(c.amount) / 100).toFixed(2)} style={fieldFull} />
                          <label style={{ display: "block" }}><input type="checkbox" name="separate_payment" value="1" /> A separate payment</label>
                          <SubmitButton label="Save" className="btn-link" />
                        </form>
                      )}
                    </td>
                    <td style={cell}>
                      <form action={cancelChallanAction}>
                        <input type="hidden" name="year" value={year} />
                        <input type="hidden" name="id" value={c.id} />
                        <SubmitButton label="Remove" className="btn-link" question="Remove this tax payment from the list?" />
                      </form>
                    </td>
                  </tr>
                );
              })}
              <tr><td style={{ ...cell, fontWeight: 700 }} colSpan={2}>Total</td><td style={{ ...cell, textAlign: "right", fontWeight: 700 }}>{inr(total)}</td><td style={cell} colSpan={4}></td></tr>
            </tbody>
          </table>
          </div>
        )}
      </Section>
    </main>
  );
}

/** Tracker 1.61 part C: business bank accounts and cash drawers (the shared list), the owner's own money, or already in Owner money. */
function PaidFromSelect({ accounts }: { accounts: PaymentAccount[] }) {
  return (
    <select name="paid_from" required defaultValue="" style={fieldFull}>
      <option value="" disabled>Choose…</option>
      {accounts.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
      <option value="OWN">My own money (not the business)</option>
      <option value="OWNER_MONEY">Already entered in Owner money</option>
    </select>
  );
}

export default function TaxChallansPage(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
