"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAccess } from "@/lib/auth";
import { QuickExpenseError } from "@/lib/expense-quick";
import { SPENDING_KINDS } from "@/lib/shop-spending-kinds";
import { saveShopSpending, todayIst, type ShopSpendInput } from "@/lib/shop-spending-core";
import { sendShopSpendingForApproval, shopSpendingNeedsApproval } from "@/lib/shop-spending-approval";
import { formKey, REOPEN_FORM } from "@/lib/operation-keys";
import { paidFromAllowed, parsePaidFrom, shopMoneySources } from "@/lib/shop-money";

const PAGE = "/accounting/shop-spending";

function go(kind: "saved" | "error", message: string): never {
  redirect(`${PAGE}?${kind}=${encodeURIComponent(message.slice(0, 220))}`);
}

/** Notes a small cash payment from the shop drawer as a proper expense. A cashier above the limit sends it for approval. */
export async function recordShopSpendingAction(formData: FormData) {
  const user = await requireAccess("shop_spending");
  const businessId = user.legal_business_id;
  const text = (n: string) => String(formData.get(n) ?? "").trim();
  // Review D16c (16 Dec 2026), Ravi Shanker Vidapalapati: the reference first, before the limit decides (see expense-actions).
  if (!formKey(text("submit_token"))) go("error", REOPEN_FORM);

  const kind = SPENDING_KINDS[text("kind")];
  const note = text("note").slice(0, 200);
  const payee = text("payee").slice(0, 150);
  const amount = text("amount").replaceAll(",", "");
  // "Paid from": a drawer (CASH:<id>, or the older plain drawer id), or an investor's money for one place
  // (IBANK:<bank>:<investor>@<division>:<branch> / IDIRECT:<investor>@<division>:<branch>).
  const [choiceText, placeText = ""] = (text("paid_from") || (text("drawer") ? `CASH:${text("drawer")}` : "")).split("@");
  const choice = parsePaidFrom(choiceText);
  const drawerId = choice?.kind === "CASH" ? choice.drawerId : 0;
  if (!kind) go("error", "Choose what the money was spent on.");
  if (note.length < 3) go("error", "Write a few words about what it was for.");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) go("error", "Type the amount in rupees, for example 250.");
  if (!choice) go("error", "Choose where the money came from.");
  let investor: ShopSpendInput["investor"];
  if (choice && choice.kind !== "CASH") {
    if (user.role === "CASHIER") go("error", "Investor money can be used by the manager or the owner.");
    const [d, b] = placeText.split(":").map((x) => (/^[1-9]\d*$/.test(x) ? Number(x) : null));
    if (!d) go("error", "Choose where the money came from.");
    const money = await shopMoneySources(businessId, d!, b ?? null, todayIst());
    if (!paidFromAllowed(money, choice)) go("error", "That investor does not fund this place. Choose another.");
    const method = text("payment_method");
    investor = {
      source: choice.kind === "INVESTOR_BANK" ? "INVESTOR_BANK" : "INVESTOR_CASH",
      accountId: choice.kind === "INVESTOR_BANK" ? choice.bankId : choice.partyId,
      divisionId: d!, branchId: b ?? null,
      method: (["UPI", "BANK_TRANSFER", "CASH", "CHEQUE"].includes(method) ? method : "UPI") as "UPI",
    };
  }

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.54, review 03 and 08): the limit and the request now come from
   * shop-spending-approval.ts (shared with the assistant). Before: worked out here, a limit read failure counted as
   * "no limit", and the cash notes were dropped from the request. Now: a read failure stops with a message, and the
   * notes go with the request. Why: one rule for every way in; the drawer count stays right after approval.
   */
  const [w, f = ""] = amount.split(".");
  const paise = BigInt(w) * 100n + BigInt(f.padEnd(2, "0"));
  let needs = false;
  let sentNow = true;
  try {
    needs = await shopSpendingNeedsApproval(user, paise);
    if (needs) {
      if (investor) go("error", "Investor money can be used by the manager or the owner.");
      sentNow = await sendShopSpendingForApproval(user, { kind: text("kind"), note, payee, amount, drawer: drawerId, cashNotes: text("cash_notes"), formToken: text("submit_token") }, paise);
    }
  } catch (error) {
    if (error instanceof QuickExpenseError) go("error", error.message);
    throw error;
  }
  if (needs) go("saved", sentNow
    ? "That is above your limit, so it was not noted yet. It has been sent for approval. Follow it on the Approvals page."
    : "Already sent for approval. Nothing was sent twice. Follow it on the Approvals page.");

  try {
    // Author: Ravi Shanker Vidapalapati. Change (14 Dec 2026, tracker 1.55, review 07): the form's one-time token
    // is the double-tap guard (was: same words and amount within a minute). The one-minute rule still applies when
    // the form has no token (opened before this change) or migration 135 is not run (see saveShopSpending).
    const saved = await saveShopSpending(user, { kind: text("kind"), note, payee, amount, drawerId, cashNotes: investor ? "" : text("cash_notes"), investor }, { opKey: formKey(text("submit_token")) });
    revalidatePath(PAGE);
    revalidatePath("/accounting/cash-closing");
    if (saved.duplicate) go("saved", "Already noted. Nothing was added twice.");
    go("saved", `Noted ₹${Number(amount).toLocaleString("en-IN")} (${saved.expenseNo}).`);
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error && String((error as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw error;
    if (error instanceof QuickExpenseError) go("error", error.message);
    console.error("Shop spending failed:", error);
    go("error", "It could not be saved. Nothing was changed.");
  }
}
