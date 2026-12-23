
"use server";

import { saveExpensePaymentCore } from "@/lib/expense-payment-save";
import { moneyFormKey } from "@/lib/operation-keys";
import { refreshScreens } from "@/lib/refresh";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";

function toPaise(value: string): bigint {
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(value)) {
    throw new Error("Invalid amount");
  }
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2, "0"));
}

export async function recordExpensePaymentAction(
  form: FormData
): Promise<void> {
  const user = await requireAccess("expenses");

  const expenseId = Number(form.get("expense_id"));
  const source = String(form.get("payment_source") ?? "");
  const method = String(form.get("payment_method") ?? "");
  const date = String(form.get("payment_date") ?? "");
  const amountText = String(form.get("amount") ?? "").trim();
  const accountInput = String(form.get("account_id") ?? "");
  const [accountKind, rawAccountId] = accountInput.split(":");
  const accountId =
    /^(BANK|CASH):[1-9]\d*$/.test(accountInput)
      ? Number(rawAccountId)
      : 0;
  const partyId = Number(form.get("funding_party_id") || 0);
  const reference = String(
    form.get("payment_reference") ?? ""
  ).trim();

  const returnUrl = `/accounting/expenses/${expenseId}`;

  if (
    !Number.isSafeInteger(expenseId) ||
    expenseId <= 0 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    ![
      "BUSINESS_BANK", "BUSINESS_CASH",
      "INVESTOR_BANK", "INVESTOR_CASH",
      "OWNER_PERSONAL",
    ].includes(source) ||
    ![
      "CASH", "UPI", "BANK_TRANSFER",
      "CARD", "CHEQUE", "OTHER",
    ].includes(method) ||
    reference.length > 150
  ) {
    redirect("/accounting/expenses?result=invalid");
  }

  const expectsBank = [
    "BUSINESS_BANK",
    "INVESTOR_BANK",
  ].includes(source);

  const expectsCash = source === "BUSINESS_CASH";

  const noAccount = [
    "INVESTOR_CASH",
    "OWNER_PERSONAL",
  ].includes(source);

  if (
    (expectsBank && (
      accountKind !== "BANK" ||
      !Number.isSafeInteger(accountId) ||
      accountId <= 0
    )) ||
    (expectsCash && (
      accountKind !== "CASH" ||
      !Number.isSafeInteger(accountId) ||
      accountId <= 0
    )) ||
    (noAccount && accountInput !== "")
  ) {
    redirect(`${returnUrl}?result=invalid-account`);
  }

  let amount: bigint;
  try {
    amount = toPaise(amountText);
    if (amount <= 0n) throw new Error("Amount must be positive");
  } catch {
    redirect(`${returnUrl}?result=invalid-amount`);
  }

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (16 Dec 2026, tracker 1.70): the save is saveExpensePaymentCore (expense-payment-save.ts), with the form's
   * one-time reference required. Before: saved here with no reference, so a double click paid twice.
   */
  const ownerRaw = String(form.get("owner_account_id") ?? "");
  // Change (22 Dec 2026, tracker 1.71), Ravi Shanker Vidapalapati: the scheduled payment this form settles, if opened
  // from Due to pay. Before: none. Checked and marked paid inside the save (expense-payment-save.ts).
  const scheduledRaw = String(form.get("scheduled_id") ?? "");
  const scheduledId = /^[1-9]\d{0,15}$/.test(scheduledRaw) ? Number(scheduledRaw) : null;
  const versionRaw = String(form.get("scheduled_version") ?? "");
  const scheduledVersion = /^[1-9]\d{0,8}$/.test(versionRaw) ? Number(versionRaw) : null; // review D33-07
  const { result, why } = await saveExpensePaymentCore(db, user, {
    expenseId, source, method, date, amount: amount!, accountKind, accountId, partyId, reference,
    ownerAccountId: /^[1-9]\d*$/.test(ownerRaw) ? Number(ownerRaw) : null, cashNotes: String(form.get("cash_notes") ?? ""),
    opKey: moneyFormKey(form), scheduledId, scheduledVersion,
  });

  if (result === "recorded") {
    if (scheduledId) refreshScreens("/accounting/due-to-pay");
    // Review D16e (16 Dec 2026): a failed page refresh never turns a saved payment into an error.
    refreshScreens("/accounting/expenses", returnUrl, "/accounting/account-balances", "/accounting/sales-purchase-report");
  }

  redirect(`${returnUrl}?result=${encodeURIComponent(result)}${why ? `&why=${encodeURIComponent(why.slice(0, 300))}` : ""}`);
}
