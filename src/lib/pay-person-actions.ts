"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { paySupplierCore, SupplierPayOutcome } from "@/lib/supplier-pay-create";
import { createInvestorPaymentCore } from "@/lib/investor-payment-core";
import { nextTransferNo, splitParts, type TransferLine } from "@/lib/pay-person";
import { claimRequiredOperation, formKey, recordOperation, ReferenceRequired, REOPEN_FORM, uuidFromKey } from "@/lib/operation-keys";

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
   * Change (16 Dec 2026, tracker 1.61 review D16b "missing form reference"): the form's one-time reference is
   * required and claimed once for the whole transfer, so sending the form twice does not make the parts twice.
   * Before: no reference at all; a double tap made every supplier and investor part twice. Each supplier part gets
   * its own reference made from the form's (the supplier payment save now requires one). If a part fails, the
   * message lists what was saved; the rest is entered on a newly opened form.
   */
  const formRef = formKey(read(form, "submit_token"));
  if (!formRef) fail(REOPEN_FORM);
  {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const used = await claimRequiredOperation(conn, businessId, formRef, user.id);
      if (used) { await conn.rollback(); fail(`This transfer was already sent${used.recordNo ? ` (${used.recordNo})` : ""}. Nothing was saved twice; check the statement below.`); }
      await recordOperation(conn, businessId, formRef, { type: "PAY_PERSON", id: partyId, no: null, link: page });
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => {});
      if (e instanceof ReferenceRequired) fail(REOPEN_FORM);
      throw e;
    } finally {
      conn.release();
    }
  }
  const transferNo = await nextTransferNo(db, businessId);
  const done: string[] = [];
  const failed: string[] = [];
  const rupees = (p: bigint) => `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;

  for (const l of lines) {
    if (l.kind === "SUPPLIER") {
      const f = new FormData();
      f.set("supplier_id", String(l.supplierId));
      f.set("payment_date", date);
      f.set("amount", rupees(l.amount));
      f.set("payment_method", method);
      f.set("payment_source", "BUSINESS_BANK");
      f.set("source_bank_account_id", String(bankId));
      f.set("payment_reference", reference);
      f.set("remarks", `${transferNo}${remarks ? ` ${remarks}` : ""}`);
      f.set("op_key", formKey(uuidFromKey(businessId, `${formRef}:part:${lines.indexOf(l)}`)) ?? "");
      let url = "";
      try {
        await paySupplierCore(user, f, { activeDivisionId: l.divisionId });
      } catch (e) {
        if (!(e instanceof SupplierPayOutcome)) throw e;
        url = e.url;
      }
      const batch = /\/accounting\/pay-supplier\/([^/?]+)\?result=created/.exec(url)?.[1];
      if (batch) {
        await db.execute(
          `UPDATE acct_purchase_payments SET transfer_no = ?, paid_to_bank_account_id = ? WHERE legal_business_id = ? AND batch_no = ?`,
          [transferNo, paidTo, businessId, decodeURIComponent(batch)]
        );
        done.push(`supplier bills ${rupees(l.amount)} (batch ${decodeURIComponent(batch)})`);
      } else {
        failed.push(`supplier bills ${rupees(l.amount)}: ${/result=([a-z-]+)/.exec(url)?.[1] ?? "not saved"}`);
      }
    } else {
      const r = await createInvestorPaymentCore(user, {
        agreementId: l.agreementId, kind: l.kind === "CAPITAL" ? "PRINCIPAL_REPAID" : "RETURN_PAID", treatment: l.treatment ?? "PROFIT_SHARE",
        date, amount: l.amount, method, account: `BANK:${bankId}`, reference, remarks: `${transferNo}${remarks ? ` ${remarks}` : ""}`,
        paidToBankAccountId: paidTo, transferNo,
      });
      if (r.no) done.push(`${l.kind === "CAPITAL" ? "capital back" : "profit"} ${rupees(l.amount)} (${r.no})`);
      else failed.push(`${l.kind === "CAPITAL" ? "capital back" : "profit"} ${rupees(l.amount)}: ${r.outcome}`);
    }
  }

  await audit(db, {
    businessId, userId: user.id, action: "pay_person.transfer", subject: "funding_party", subjectId: partyId,
    details: { transferNo, date, paidTo, bankId, reference, saved: done, notSaved: failed },
  });
  revalidatePath("/accounting/money-by-place");
  revalidatePath("/funding/transactions");
  const msg = failed.length
    ? `Transfer ${transferNo}: saved ${done.length ? done.join("; ") : "nothing"}. NOT saved: ${failed.join("; ")}. Fix and add the missing part with the same reference.`
    : `Transfer ${transferNo} saved as drafts: ${done.join("; ")}. Confirm each against the bank statement (supplier payments and Money received and returned).`;
  redirect(`/accounting/money-by-place?tab=statement&person=p${partyId}&${failed.length ? "error" : "saved"}=${encodeURIComponent(msg)}`);
}
