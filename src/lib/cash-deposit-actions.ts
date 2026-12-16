"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canRedoCashClosing } from "@/lib/access";
import { cashAccountInScope } from "@/lib/scope";
import { paiseText, parseRupees } from "@/lib/cash-math";
import { todayInIndia } from "@/lib/format";
import { cancelCashDepositCore, saveCashDepositCore } from "@/lib/cash-deposit-save";
import { moneyFormKey } from "@/lib/operation-keys";

const PAGE = "/accounting/cash-deposit";

function back(kind: "saved" | "error", msg: string, account?: number): never {
  redirect(`${PAGE}?${account ? `account=${account}&` : ""}${kind}=${encodeURIComponent(msg.slice(0, 260))}`);
}

/**
 * Deposit cash to bank: cash from a drawer to a group bank account at any time of the day. The drawer then
 * expects that much less at closing, and the books move it from the drawer to the bank by themselves.
 * Refused: a day already closed for that drawer (change the closing instead), a date in the future, more than
 * the cash the drawer should hold.
 */
export async function depositCashAction(form: FormData): Promise<void> {
  const user = await requireAccess("cash_closing");
  const businessId = user.legal_business_id;
  const text = (k: string) => String(form.get(k) ?? "").trim();
  const accountId = Number(text("cash_account_id"));
  const bankId = Number(text("bank_account_id"));
  const date = text("deposit_date");
  const reference = text("reference").slice(0, 120);
  const note = text("note").slice(0, 300);
  if (!Number.isSafeInteger(accountId) || accountId <= 0) back("error", "Choose the cash drawer.");
  if (!Number.isSafeInteger(bankId) || bankId <= 0) back("error", "Choose the bank account.", accountId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayInIndia()) back("error", "Choose the day of the deposit (today or earlier).", accountId);
  let amount = 0n;
  try { amount = parseRupees(text("amount")); } catch { back("error", "Type the amount in rupees, like 100000.", accountId); }
  if (amount <= 0n) back("error", "Type the amount deposited.", accountId);
  if (!(await cashAccountInScope(user, businessId, accountId))) back("error", "That cash drawer is not yours to use.");

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (16 Dec 2026, tracker 1.70): the checks and the save moved to saveCashDepositCore (cash-deposit-save.ts).
   * Before: no one-time reference (a double click deposited twice) and the drawer, bank, closed-day and cash checks
   * were read before the lock. Now: required reference, all checks under the company lock, a repeat is read back.
   */
  const r = await saveCashDepositCore(db, user, { accountId, bankId, date, amount, reference, note, opKey: moneyFormKey(form) });
  if (r.outcome === "refused") back("error", r.message, accountId);
  if (r.outcome === "needs-check") back("error", `This form was saved before as ${r.no}, but that deposit now differs (${r.reason}). Nothing was saved again; check it in the list below.`, accountId);
  revalidatePath(PAGE);
  revalidatePath("/accounting/cash-closing");
  if (r.outcome === "already") back("saved", `Already saved as ${r.no} (the form was sent twice). Nothing was deposited twice.`, accountId);
  if (r.outcome === "saved") back("saved", `${r.no}: ₹${paiseText(amount)} deposited from ${r.drawer} to ${r.bank}. The drawer now expects that much less; it goes into the books by itself.`, accountId);
}

/**
 * Cancels a deposit entered by mistake (owner or accountant). Its entry in the books is reversed, nothing is
 * deleted. Refused once the drawer is closed for that day or later (change that closing instead).
 */
export async function cancelCashDepositAction(form: FormData): Promise<void> {
  const user = await requireAccess("cash_closing");
  if (!canRedoCashClosing(user.role)) back("error", "Only the owner or the accountant can cancel a deposit.");
  const id = Number(form.get("deposit_id"));
  const reason = String(form.get("reason") ?? "").trim().slice(0, 300);
  if (reason.length < 3) back("error", "Write why the deposit is cancelled.");
  /* Change (16 Dec 2026, tracker 1.70), Ravi Shanker Vidapalapati: the cancel itself is cancelCashDepositCore (cash-deposit-save.ts). */
  const { msg, err, account } = await cancelCashDepositCore(db, user, id, reason);
  if (err) back("error", err, account || undefined);
  revalidatePath(PAGE);
  revalidatePath("/accounting/cash-closing");
  back("saved", msg, account);
}
