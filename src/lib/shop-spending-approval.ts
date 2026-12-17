/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.54, review findings 03 and 08): the one place that decides whether shop spending
 * needs approval and sends it there. Used by the Shop spending screen and by the assistant's drafts.
 * Before: only the screen checked the limit (the assistant's approve skipped it), a limit that could not be read
 * counted as "no limit", and the cash notes counted were dropped when a request went for approval.
 * Now: both call this; a read failure stops with a message; the notes travel with the request and are saved when
 * it is approved. Why: a limit that can be skipped is not a limit.
 */
import "server-only";

import { db } from "@/lib/db";
import { CASHIER_SPENDING_LIMIT } from "@/lib/access";
import { loadLimits } from "@/lib/approval-requests";
import { needsApproval, shopSpendingLimit } from "@/lib/approval-rules";
import { sendForApproval } from "@/lib/approval-request-create";
import { REOPEN_FORM } from "@/lib/operation-keys";
import { QuickExpenseError } from "@/lib/expense-quick";
import { SPENDING_KINDS } from "@/lib/shop-spending-kinds";

type Asker = { id: number; legal_business_id: number; role: string };

/** True when this person must send this amount (paise) for approval. Throws a plain message if limits cannot be read. */
export async function shopSpendingNeedsApproval(user: Asker, paise: bigint): Promise<boolean> {
  let limits: Awaited<ReturnType<typeof loadLimits>>;
  try {
    limits = await loadLimits(db, user.legal_business_id);
  } catch (error) {
    console.error("Spending limits could not be read", error);
    throw new QuickExpenseError("The spending limits could not be read just now, so nothing was saved. Please try again in a minute.");
  }
  const limit = shopSpendingLimit(user.role, limits.EXPENSE, BigInt(CASHIER_SPENDING_LIMIT) * 100n);
  return needsApproval(user.role, limit, paise);
}

export type ShopSpendingRequest = { kind: string; note: string; payee: string; amount: string; drawer: number; cashNotes?: string; formToken?: unknown; opKey?: string | null };

/**
 * Sends shop spending for approval (not posted yet). The cash notes counted go with it.
 * Change (14 Dec 2026, tracker 1.55, review D2-02), Author: Ravi Shanker Vidapalapati: goes through
 * sendForApproval with the form's one-time token, so a double tap sends one request. Returns false when this same
 * form had already been sent.
 */
export async function sendShopSpendingForApproval(user: Asker, r: ShopSpendingRequest, paise: bigint): Promise<boolean> {
  const kind = SPENDING_KINDS[r.kind];
  if (!kind) throw new QuickExpenseError("Choose what the money was spent on.");
  const payload = { kind: r.kind, note: r.note, payee: r.payee, amount: r.amount, drawer: String(r.drawer), cash_notes: r.cashNotes ?? "" };
  const sent = await sendForApproval(user, {
    kind: "SHOP_SPENDING", amountPaise: paise, summary: `${kind.label}: ${r.note}${r.payee ? ` · ${r.payee}` : ""}`, payload, formToken: r.formToken, opKey: r.opKey,
  });
  if (sent === "not-set-up") throw new QuickExpenseError("Approvals are not set up yet (database step 081 is missing). Nothing was saved.");
  // Review D16c (16 Dec 2026): no reference, or no protection, nothing is sent; a form saved directly before says so.
  if (sent === "reload-form") throw new QuickExpenseError(REOPEN_FORM);
  if (sent === "no-protection") throw new QuickExpenseError("Duplicate protection is not set up (database file 135). Nothing was sent.");
  if (sent === "already-saved") throw new QuickExpenseError("This same form was already saved directly earlier, so it is not also sent for approval.");
  // Review D18 (17 Dec 2026): a lost reply is checked by the form's reference; a repeat is compared with the request.
  if (sent === "request-differs") throw new QuickExpenseError("This form was sent for approval before, but the saved request differs from it. Nothing was sent again; check it on the Approvals page.");
  if (sent === "not-saved") throw new QuickExpenseError("It was not sent (checked after the error). Nothing was changed; you can send it again.");
  if (sent === "unknown") throw new QuickExpenseError("The connection was lost while sending, and it could not yet be confirmed whether the request was saved. Do not send it again yet: open the Approvals page in a minute and look for it.");
  return sent === "sent";
}
