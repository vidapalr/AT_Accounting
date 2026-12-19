
"use server";

import { todayInIndia } from "@/lib/format";
import { paidDateProblem } from "@/lib/money-date";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { nextCode } from "@/lib/codes";
import { requireGroupOwner } from "@/lib/auth";
import { saveFundingReceiptCore } from "@/lib/funding-receipt-save";

function read(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string"
    ? value.trim()
    : "";
}

function validId(value: string): boolean {
  return /^[1-9]\d*$/.test(value) &&
    Number.isSafeInteger(Number(value));
}

function toPaise(value: string): bigint | null {
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(value)) {
    return null;
  }

  const [whole, decimals = ""] = value.split(".");

  return BigInt(whole) * BigInt(100) +
    BigInt(decimals.padEnd(2, "0"));
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

export async function createFundingReceiptAction(
  form: FormData
) {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;

  const agreementText = read(form, "agreement_id");
  const transactionNo = await nextCode(db, { table: "acct_funding_transactions", column: "transaction_no", prefix: "FTX-", width: 4, where: "legal_business_id = ?", params: [businessId] });

  const transactionDate = read(
    form,
    "transaction_date"
  );

  const amount = read(form, "amount");
  const paymentMethod = read(form, "payment_method");
  const account = read(form, "account");
  const bankMatch = /^BANK:([1-9]\d*)$/.exec(account);
  const cashMatch = /^CASH:([1-9]\d*)$/.exec(account);
  const bankId = bankMatch ? Number(bankMatch[1]) : null;
  const cashId = cashMatch ? Number(cashMatch[1]) : null;
  const paymentReference = read(
    form,
    "payment_reference"
  );
  const remarks = read(form, "remarks");

  const amountPaise = toPaise(amount);

  if (
    !validId(agreementText) ||
    !/^[A-Z0-9][A-Z0-9/_-]{2,39}$/.test(transactionNo) ||
    !validDate(transactionDate) ||
    // Review D17 (17 Dec 2026), Ravi Shanker Vidapalapati: no money dated after today (money-date.ts, one rule everywhere).
    paidDateProblem(transactionDate, todayInIndia()) !== null ||
    amountPaise === null ||
    amountPaise <= BigInt(0) ||
    ![
      "BANK_TRANSFER",
      "UPI",
      "CASH",
      "CHEQUE",
      "OTHER",
    ].includes(paymentMethod) ||
    (!bankId && !cashId) ||
    (bankId !== null && !Number.isSafeInteger(bankId)) ||
    (cashId !== null && !Number.isSafeInteger(cashId)) ||
    (paymentMethod === "CASH"
      ? cashId === null
      : bankId === null) ||
    paymentReference.length > 120 ||
    remarks.length > 500
  ) {
    redirect("/funding/transactions?result=invalid");
  }

  const agreementId = Number(agreementText);

  // Tracker 1.73 (19 Dec 2026): the save is saveFundingReceiptCore (funding-receipt-save.ts).
  const { outcome, why } = await saveFundingReceiptCore(db, user, {
    agreementId, transactionNo, transactionDate, amount, amountPaise: amountPaise as bigint, paymentMethod, bankId, cashId, paymentReference, remarks,
  });
  if (outcome === "created") {
    revalidatePath("/funding/transactions");
  }

  redirect(`/funding/transactions?result=${outcome}${why ? `&why=${encodeURIComponent(why)}` : ""}`);
}


/** Owner confirms a Draft receipt matches the bank statement. It then counts for the investor and reaches the books. */
export async function confirmFundingReceiptAction(form: FormData) {
  const user = await requireGroupOwner();
  const id = Number(read(form, "transaction_id"));
  if (!Number.isSafeInteger(id) || id <= 0) redirect("/funding/transactions?result=invalid");
  const [res] = await db.execute(
    `UPDATE acct_funding_transactions SET status = 'VERIFIED', verified_by = ?, verified_at = NOW()
      WHERE id = ? AND legal_business_id = ? AND status = 'DRAFT'`,
    [user.id, id, user.legal_business_id]
  );
  if ((res as { affectedRows: number }).affectedRows !== 1) redirect("/funding/transactions?result=failed");
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, 'FUNDING_RECEIPT_CONFIRMED', 'FUNDING_TRANSACTION', ?, ?)`,
    [user.legal_business_id, user.id, id, JSON.stringify({ checkedAgainst: "bank statement" })]
  );
  revalidatePath("/funding/transactions");
  redirect("/funding/transactions?result=confirmed");
}

/** Owner cancels a Draft receipt that never happened. A confirmed receipt cannot be cancelled here. */
export async function cancelFundingReceiptAction(form: FormData) {
  const user = await requireGroupOwner();
  const id = Number(read(form, "transaction_id"));
  if (!Number.isSafeInteger(id) || id <= 0) redirect("/funding/transactions?result=invalid");
  const [res] = await db.execute(
    `UPDATE acct_funding_transactions SET status = 'VOID' WHERE id = ? AND legal_business_id = ? AND status = 'DRAFT'`,
    [id, user.legal_business_id]
  );
  if ((res as { affectedRows: number }).affectedRows !== 1) redirect("/funding/transactions?result=failed");
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, 'FUNDING_RECEIPT_CANCELLED', 'FUNDING_TRANSACTION', ?, '{}')`,
    [user.legal_business_id, user.id, id]
  );
  revalidatePath("/funding/transactions");
  redirect("/funding/transactions?result=cancelled");
}
