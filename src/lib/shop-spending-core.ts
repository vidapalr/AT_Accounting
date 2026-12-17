import "server-only";
import { HandoverError, saveCashHandover } from "@/lib/cash-handover-data";
import { drawerCashOutProblem } from "@/lib/cash-deposit";
import type { WorkScope } from "@/lib/scope";
import type { RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";

import { db } from "@/lib/db";
import { canUseBranch } from "@/lib/scope";
import { QuickExpenseError, recordQuickExpense } from "@/lib/expense-quick";
import { SPENDING_KINDS } from "@/lib/shop-spending-kinds";
import { claimRequiredOperation, ReferenceRequired, REOPEN_FORM, recordOperation } from "@/lib/operation-keys";

export const todayIst = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

export type ShopSpendUser = { id: number; legal_business_id: number; scope_division_id?: number | null; role?: string; scope?: WorkScope | null };
export type ShopSpendInput = {
  kind: string; note: string; payee: string; amount: string; drawerId: number; cashNotes?: string;
  /** Paid with an investor's money instead of the drawer (drawerId is then 0): their bank, or they paid directly. */
  investor?: { source: "INVESTOR_BANK" | "INVESTOR_CASH"; accountId: number; divisionId: number; branchId: number | null; method: "UPI" | "BANK_TRANSFER" | "CASH" | "CHEQUE" | "OTHER" };
};
export type ShopSpendResult = { id: number; expenseNo: string; duplicate: boolean };

/**
 * Notes a cash payment from a shop drawer as a proper expense. Throws QuickExpenseError with a plain message.
 *
 * Author: Ravi Shanker Vidapalapati
 * Change (14 Dec 2026, tracker 1.54, review 04/05): `opts.opKey` (approval-12 / ai-draft-40).
 * Before: an approval or assistant draft saved again after a timeout made a second expense (the one-minute
 * double-tap check does not cover a later retry, and approvals skip it). Now: the reference is claimed in the same
 * transaction as the expense; a second try returns the first expense (duplicate: true). Why: no double booking.
 */
export async function saveShopSpending(user: ShopSpendUser, input: ShopSpendInput, opts: { opKey?: string | null; guard?: (conn: PoolConnection) => Promise<void> } = {}): Promise<ShopSpendResult> {
  const businessId = user.legal_business_id;
  const kind = SPENDING_KINDS[input.kind];
  if (!kind) throw new QuickExpenseError("Choose what the money was spent on.");

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const inv = input.investor;
    const [drawers] = inv
      ? [[{ id: 0, division_id: inv.divisionId, branch_id: inv.branchId }] as unknown as RowDataPacket[]]
      : await conn.execute<RowDataPacket[]>(
          `SELECT id, division_id, branch_id FROM acct_cash_accounts
           WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE' FOR UPDATE`,
          [businessId, input.drawerId]
        );
    if (drawers.length !== 1 || !canUseBranch(user, Number(drawers[0].division_id), drawers[0].branch_id === null ? null : Number(drawers[0].branch_id))) {
      throw new QuickExpenseError(inv ? "That place is not one you work in." : "That cash drawer is not available.");
    }

    // Tracker 1.59 part 5 (review 3.2), Ravi Shanker Vidapalapati: an approval's posting proves, inside this same
    // transaction, that it still owns the request (see approval-requests.ts postingGuard). Refused: nothing is saved.
    // It runs BEFORE the reference is claimed, so every posting locks the request first, then the reference (the same
    // order as the final result step): two attempts wait for each other instead of deadlocking.
    if (opts.guard) await opts.guard(conn);
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (16 Dec 2026, tracker 1.61 review D16b "missing form reference"): the reference is REQUIRED (form token,
     * approval or assistant draft). Before: with no reference, or before database file 135, a "same words and amount
     * within a minute" rule was used instead, which both missed a repeat after a minute and merged two real entries.
     * Now: no reference, or no protection table, is refused and nothing is saved ("reopen the form").
     */
    let used;
    try {
      used = await claimRequiredOperation(conn, businessId, opts.opKey ?? null, user.id);
    } catch (e) {
      if (e instanceof ReferenceRequired) throw new QuickExpenseError(REOPEN_FORM);
      throw e;
    }
    if (used) {
      await conn.rollback();
      // Change (14 Dec 2026, tracker 1.59 part 2, review 3.1): the same reference was used to send this for approval,
      // so it is never also saved directly; the approval will post it.
      if (used.recordType === "APPROVAL_REQUEST") throw new QuickExpenseError("This was already sent for approval, so it is not saved directly. The approval will post it.");
      return { id: used.recordId ?? 0, expenseNo: used.recordNo ?? "", duplicate: true };
    }

    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (17 Dec 2026, tracker 1.70, review D17): money from a drawer is checked against the cash that physically
     * leaves it (the amount plus any change sent back by UPI), on every day from today's date (drawerCashOutProblem,
     * under the company lock). Before: not checked, so the drawer could go below zero.
     */
    if (!inv) {
      const problem = await drawerCashOutProblem(conn, { businessId, cashAccountId: input.drawerId, date: todayIst(), amountPaise: BigInt(Math.round(Number(input.amount) * 100)), cashNotes: input.cashNotes });
      if (problem) throw new QuickExpenseError(problem);
    }
    const saved = await recordQuickExpense(conn, {
      businessId,
      userId: user.id,
      date: todayIst(),
      category: kind.category,
      description: `${kind.label}: ${input.note}`,
      payee: input.payee || undefined,
      amount: input.amount,
      divisionId: drawers[0].division_id === null ? null : Number(drawers[0].division_id),
      branchId: drawers[0].branch_id === null ? null : Number(drawers[0].branch_id),
      pay: inv ? { source: inv.source, accountId: inv.accountId, method: inv.method } : { source: "BUSINESS_CASH", accountId: input.drawerId, method: "CASH" },
    });
    // Notes counted (change in notes or sent back by UPI).
    if (input.cashNotes && !inv) {
      try {
        await saveCashHandover(conn, { businessId, cashAccountId: input.drawerId, date: todayIst(), direction: "OUT", amountPaise: BigInt(Math.round(Number(input.amount) * 100)), json: input.cashNotes, source: "EXPENSE", sourceId: saved.id, userId: user.id });
      } catch (e) {
        if (e instanceof HandoverError) throw new QuickExpenseError(e.message);
        throw e;
      }
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
       VALUES (?, ?, 'SHOP_SPENDING_NOTED', 'EXPENSE', ?, ?)`,
      [businessId, user.id, saved.id, JSON.stringify({ amount: input.amount, kind: input.kind })]
    );
    await recordOperation(conn, businessId, opts.opKey ?? null, { type: "EXPENSE", id: saved.id, no: saved.expenseNo, link: "/accounting/expenses" });
    await conn.commit();
    return { id: saved.id, expenseNo: saved.expenseNo, duplicate: false };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}
