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
import { firstStatus, needsApproval, shopSpendingLimit } from "@/lib/approval-rules";
import { isMissingTable } from "@/lib/db-errors";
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

export type ShopSpendingRequest = { kind: string; note: string; payee: string; amount: string; drawer: number; cashNotes?: string };

/** Sends shop spending for approval (not posted yet). The cash notes counted go with it. */
export async function sendShopSpendingForApproval(user: Asker, r: ShopSpendingRequest, paise: bigint): Promise<void> {
  const kind = SPENDING_KINDS[r.kind];
  if (!kind) throw new QuickExpenseError("Choose what the money was spent on.");
  const payload = { kind: r.kind, note: r.note, payee: r.payee, amount: r.amount, drawer: String(r.drawer), cash_notes: r.cashNotes ?? "" };
  try {
    await db.execute(
      `INSERT INTO acct_approval_requests
         (legal_business_id, kind, amount, summary, payload_json, requested_by, requested_role, status)
       VALUES (?, 'SHOP_SPENDING', ?, ?, ?, ?, ?, ?)`,
      [user.legal_business_id, paise.toString(), `${kind.label}: ${r.note}${r.payee ? ` · ${r.payee}` : ""}`.slice(0, 300), JSON.stringify(payload), user.id, user.role, firstStatus(user.role)]
    );
  } catch (e) {
    if (isMissingTable(e)) throw new QuickExpenseError("Approvals are not set up yet (database step 081 is missing). Nothing was saved.");
    throw e;
  }
}
