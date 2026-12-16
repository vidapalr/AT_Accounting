"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { paySupplierCore, SupplierPayOutcome } from "@/lib/supplier-pay-create";
import { createInvestorPaymentCore } from "@/lib/investor-payment-core";
import { splitParts, type TransferLine } from "@/lib/pay-person";
import { closeTransfer, finishTransfer, runTransfer, type PartDeps, type TransferOutcome } from "@/lib/pay-person-transfer";

type Row = RowDataPacket & Record<string, string | number | null>;

const read = (f: FormData, k: string) => (typeof f.get(k) === "string" ? String(f.get(k)).trim() : "");

/**
 * Pay a person: one bank transfer that pays several things for the same person (their supplier bills in a
 * division, capital back on an agreement, profit on an agreement). Each part is saved as its own draft payment
 * (supplier payment or investor payment) with one transfer number and the person's account it went to, so each
 * account stays separate and closes on its own. Drafts are confirmed against the bank statement as usual.
 */
export async function payPersonAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;
  const partyId = Number(read(form, "party_id"));
  const page = `/accounting/pay-person?party=${partyId}`;
  const fail = (msg: string): never => redirect(`${page}&error=${encodeURIComponent(msg)}`);
  if (!Number.isSafeInteger(partyId) || partyId <= 0) redirect("/accounting/money-by-place?tab=statement");

  const date = read(form, "payment_date");
  const method = read(form, "payment_method");
  const bankId = Number(read(form, "bank_id"));
  const paidTo = Number(read(form, "paid_to"));
  const reference = read(form, "payment_reference");
  const remarks = read(form, "remarks").slice(0, 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail("Choose the date of the transfer.");
  if (!["BANK_TRANSFER", "UPI", "CHEQUE"].includes(method)) fail("Choose how it was paid.");
  if (!Number.isSafeInteger(bankId) || bankId <= 0) fail("Choose the group bank account the money left from.");
  if (!Number.isSafeInteger(paidTo) || paidTo <= 0) fail("Choose their bank account the money went to.");

  const parts = splitParts(form);
  if (!parts.ok) fail(parts.message);
  const lines: TransferLine[] = parts.ok ? parts.lines : [];

  // Their account must be theirs; supplier parts must be suppliers linked to them.
  const [acc] = await db.execute<Row[]>(
    `SELECT id FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND ownership_type = 'INVESTOR' AND funding_party_id = ? AND status = 'ACTIVE'`,
    [businessId, paidTo, partyId]
  );
  if (acc.length !== 1) fail("That 'Paid to' account is not one of this person's accounts.");
  for (const l of lines) {
    if (l.kind !== "SUPPLIER") continue;
    const [s] = await db.execute<Row[]>(`SELECT id FROM acct_suppliers WHERE legal_business_id = ? AND id = ? AND funding_party_id = ?`, [businessId, l.supplierId, partyId]);
    if (s.length !== 1) fail("A supplier part is not linked to this person.");
  }

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (16 Dec 2026, tracker 1.61 review D16c): the transfer is kept in a permanent record with every part and its
   * state (pay-person-transfer.ts). Before (D16b): the reference was saved on its own first, so an interruption right
   * after it made a retry say "already sent" though nothing was saved, and a partly saved transfer kept no record of
   * which parts were made. Now: reference, transfer and parts are saved together; each part is made with its own
   * reference and marked; sending the form again or "Finish this transfer" makes only the missing parts.
   */
  const r = await runTransfer(db, user, read(form, "submit_token"), { partyId, date, method, bankId, paidTo, reference, remarks, lines }, realParts);
  done(partyId, r);
}

/** "Finish this transfer": makes the parts of a saved transfer that are still missing (owner only). */
export async function finishTransferAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const transferId = Number(read(form, "transfer_id"));
  const partyId = Number(read(form, "party_id"));
  if (!Number.isSafeInteger(transferId) || transferId <= 0) redirect(`/accounting/pay-person?party=${partyId}&error=${encodeURIComponent("That transfer was not found.")}`);
  const r = await finishTransfer(db, user, transferId, realParts);
  done(r.transfer?.partyId ?? partyId, r);
}

/** "Close: do not make the missing parts" (owner only, review D16c). */
export async function closeTransferAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const transferId = Number(read(form, "transfer_id"));
  const partyId = Number(read(form, "party_id"));
  const r = await closeTransfer(db, user, transferId, read(form, "reason") || "closed by the owner");
  revalidatePath("/accounting/pay-person");
  redirect(`/accounting/pay-person?party=${partyId}&${r.outcome === "done" ? "saved" : "error"}=${encodeURIComponent(r.message)}`);
}

function done(partyId: number, r: TransferOutcome): never {
  revalidatePath("/accounting/money-by-place");
  revalidatePath("/funding/transactions");
  revalidatePath("/accounting/pay-person");
  if (r.outcome === "refused") redirect(`/accounting/pay-person?party=${partyId}&error=${encodeURIComponent(r.message)}`);
  redirect(`/accounting/money-by-place?tab=statement&person=p${partyId}&${r.outcome === "done" ? "saved" : "error"}=${encodeURIComponent(r.message)}`);
}

const rupees = (p: bigint) => `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;

/** The real part makers: the supplier payment and investor payment saves, each with the part's own reference. */
const realParts: PartDeps = {
  async supplier(user, p, t, opKey) {
    const f = new FormData();
    f.set("supplier_id", String(p.supplierId));
    f.set("payment_date", t.date);
    f.set("amount", rupees(p.amountPaise));
    f.set("payment_method", t.method);
    f.set("payment_source", "BUSINESS_BANK");
    f.set("source_bank_account_id", String(t.bankId));
    f.set("payment_reference", t.reference);
    f.set("remarks", `${t.transferNo}${t.remarks ? ` ${t.remarks}` : ""}`);
    f.set("op_key", opKey);
    let url = "";
    try {
      await paySupplierCore(user, f, { activeDivisionId: p.divisionId ?? 0 });
    } catch (e) {
      if (!(e instanceof SupplierPayOutcome)) throw e;
      url = e.url;
    }
    const batch = /\/accounting\/pay-supplier\/([^/?]+)\?result=created/.exec(url)?.[1];
    if (!batch) return { ok: false, reason: /result=([a-z-]+)/.exec(url)?.[1] ?? "not saved" };
    // Also when found already made: the transfer number and their account are written again (same values).
    await db.execute(
      `UPDATE acct_purchase_payments SET transfer_no = ?, paid_to_bank_account_id = ? WHERE legal_business_id = ? AND batch_no = ?`,
      [t.transferNo, t.paidTo, user.legal_business_id, decodeURIComponent(batch)]);
    return { ok: true, no: decodeURIComponent(batch), type: "SUPPLIER_PAYMENT_BATCH" };
  },
  async investor(user, p, t, opKey) {
    const r = await createInvestorPaymentCore(user, {
      agreementId: p.agreementId ?? 0, kind: p.kind === "CAPITAL" ? "PRINCIPAL_REPAID" : "RETURN_PAID", treatment: p.treatment ?? "PROFIT_SHARE",
      date: t.date, amount: p.amountPaise, method: t.method, account: `BANK:${t.bankId}`, reference: t.reference,
      remarks: `${t.transferNo}${t.remarks ? ` ${t.remarks}` : ""}`, paidToBankAccountId: t.paidTo, transferNo: t.transferNo, opKey,
    });
    return r.no ? { ok: true, no: r.no, type: "FUNDING_TRANSACTION" } : { ok: false, reason: r.outcome };
  },
};
