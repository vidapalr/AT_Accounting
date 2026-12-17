"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { createInvestorPaymentCore } from "@/lib/investor-payment-core";
import { requireGroupOwner } from "@/lib/auth";
import { moneyFormKey } from "@/lib/operation-keys";

const BACK = "/funding/transactions";
const read = (f: FormData, k: string) => (typeof f.get(k) === "string" ? String(f.get(k)).trim() : "");
const toPaise = (v: string): bigint | null => {
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(v)) return null;
  const [w, d = ""] = v.split(".");
  return BigInt(w) * 100n + BigInt(d.padEnd(2, "0"));
};

/**
 * Owner records money paid out to an investor: their principal given back, or a return on it.
 * A return is marked "share of profit" or "cost" (the accountant's choice). Saved as a Draft;
 * the owner confirms it against the bank statement, then it posts by itself.
 */
export async function createInvestorPaymentAction(form: FormData) {
  const user = await requireGroupOwner();
  const paidTo = Number(read(form, "paid_to_bank_account_id"));
  const outcome = await createInvestorPaymentCore(user, {
    agreementId: Number(read(form, "agreement_id")),
    kind: read(form, "kind"),
    treatment: read(form, "treatment"),
    date: read(form, "transaction_date"),
    amount: toPaise(read(form, "amount")),
    method: read(form, "payment_method"),
    account: read(form, "account"),
    reference: read(form, "payment_reference"),
    remarks: read(form, "remarks"),
    paidToBankAccountId: Number.isSafeInteger(paidTo) && paidTo > 0 ? paidTo : null,
    transferNo: null,
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (16 Dec 2026, tracker 1.61 review D16d): the form's one-time reference, required. Before: none, so a
     * double click or a resent form paid the investor twice. Now: the same form saves once; a missing or broken
     * reference saves nothing ("pay-no-reference"); a payment found by it is compared first ("pay-needs-check").
     */
    opKey: moneyFormKey(form),
  });
  revalidatePath(BACK);
  // Review D17 (17 Dec 2026): a refusal with a reason (drawer cash, needs checking) shows that reason.
  redirect(`${BACK}?result=${outcome.outcome}${outcome.reason ? `&why=${encodeURIComponent(outcome.reason.slice(0, 400))}` : ""}`);
}
