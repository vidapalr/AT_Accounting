"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess, requireGroupOwner } from "@/lib/auth";
import { getActiveDivisionId } from "@/lib/division-context";
import { verifyPurchasePaymentCore } from "@/lib/purchase-payment-verify-core";
import { paySupplierCore, SupplierPayOutcome, field, paiseOf } from "@/lib/supplier-pay-create";
import { loadLimits } from "@/lib/approval-requests";
import { needsApproval } from "@/lib/approval-rules";
import { sendForApproval } from "@/lib/approval-request-create";
import { moneyFormKey } from "@/lib/operation-keys";

const BASE = "/accounting/pay-supplier";

/** Records one payment to a supplier. Above the limit it is not recorded: it waits for a check and a final approval. */
export async function paySupplierAction(form: FormData): Promise<void> {
  const user = await requireAccess("purchases");
  // Review D16c (16 Dec 2026), Ravi Shanker Vidapalapati: the reference first, whatever the amount (see expense-actions).
  if (!moneyFormKey(form)) redirect(`${BASE}?result=reload-form`);
  const activeDivisionId = await getActiveDivisionId(user);

  const amount = paiseOf(field(form, "amount"));
  if (amount !== null && amount > 0n) {
    const limits = await loadLimits(db, user.legal_business_id);
    if (needsApproval(user.role, limits.SUPPLIER_PAYMENT, amount)) {
      const payload: Record<string, string> = { __activeDivision: String(activeDivisionId) };
      for (const [k, v] of form.entries()) if (typeof v === "string" && !k.startsWith("$ACTION")) payload[k] = v;
      let supplierName = "";
      const sid = Number(field(form, "supplier_id"));
      if (Number.isSafeInteger(sid) && sid > 0) {
        const [r] = await db.execute<RowDataPacket[]>(
          `SELECT supplier_name FROM acct_suppliers WHERE id = ? AND legal_business_id = ?`, [sid, user.legal_business_id]);
        supplierName = String(r[0]?.supplier_name ?? "");
      }
      const summary = `Pay ${supplierName || "supplier"} · ${field(form, "payment_method")} · ${field(form, "payment_date")}`.slice(0, 300);
      // Author: Ravi Shanker Vidapalapati. Change (14 Dec 2026, tracker 1.55, review D2-02): sent through
      // sendForApproval with the form's one-time token. Before: inserted here, so a double tap made two requests.
      const sent = await sendForApproval(user, { kind: "SUPPLIER_PAYMENT", amountPaise: amount, summary, payload, formToken: form.get("submit_token") });
      if (sent === "not-set-up") redirect(`${BASE}?result=approval-setup`);
      // Change (14 Dec 2026, tracker 1.59): a repeat of the same form says so (same words as Shop spending).
      redirect(`${BASE}?result=${sent === "already" ? "already-sent" : sent === "sent" ? "sent-for-approval" : sent}`);
    }
  }

  try {
    await paySupplierCore(user, form, { activeDivisionId });
  } catch (e) {
    if (e instanceof SupplierPayOutcome) redirect(e.url);
    throw e;
  }
}

/** Confirms every draft part of one supplier payment. Group owner only. */
export async function verifySupplierBatchAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const batchNo = field(form, "batch_no");
  if (!/^ATX-BATCH-[0-9A-F]{12}$/.test(batchNo) || form.get("confirm") !== "VERIFY_BATCH") {
    redirect(`${BASE}?result=invalid`);
  }
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT id, purchase_id FROM acct_purchase_payments
     WHERE legal_business_id = ? AND batch_no = ? AND status = 'DRAFT' ORDER BY id`,
    [user.legal_business_id, batchNo]
  );
  let ok = 0;
  let lastProblem = "";
  for (const r of rows) {
    const outcome = await verifyPurchasePaymentCore(user, Number(r.purchase_id), Number(r.id));
    if (outcome === "verified") ok += 1;
    else lastProblem = outcome;
  }
  revalidatePath(`${BASE}/${batchNo}`);
  revalidatePath("/accounting/purchases");
  const code = rows.length > 0 && ok === rows.length ? "verified" : `partly-${ok}-of-${rows.length}-${lastProblem}`;
  redirect(`${BASE}/${batchNo}?result=${encodeURIComponent(code)}`);
}
