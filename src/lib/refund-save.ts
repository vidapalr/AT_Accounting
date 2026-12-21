/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, tracker 1.70, review D18): refunds to a customer for a return, moved from returns-actions.ts so
 * the database tests run the real routines: the account and method check, a new refund (recordRefundCore) and the
 * correction of a refund (editRefundCore).
 *
 * Change of logic in editRefundCore (review D18 "editing a refund can leave the previous UPI change in the books" and
 * "changing a refund date can bypass the drawer check"):
 * Before: the edit changed the refund row only. Change sent back by UPI on the original refund (a cash-to-bank move)
 * and its counted notes stayed as they were, against the old drawer and bank; and the drawer was checked only for the
 * "extra" amount when the refund stayed in the same drawer on a later date, so moving a refund across a closing
 * could leave the drawer below zero without a check.
 * Now, in one transaction under the company lock: the refund's books entry and every UPI change move of the original
 * refund are reversed (cancelled moves stay in the history, with their books entries reversed), the old counted-notes
 * record is replaced, the refund is changed, notes counted on the edit are recorded again (with any new UPI change),
 * and the drawer is checked AS IT STANDS AFTER THE CHANGE: the lowest balance on every day from the earlier of the
 * two dates to today must not go below zero. Anything that cannot be reversed (a closed month) refuses the whole edit.
 */
import "server-only";
import { methodFits } from "@/lib/payment-methods";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { HandoverError, saveCashHandover } from "@/lib/cash-handover-data";
import { drawerCashOutProblem } from "@/lib/cash-deposit";
import { todayInIndia } from "@/lib/format";
import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";
import { lockReturnCredit } from "@/lib/return-credit";
import { parsePaise } from "@/lib/returns-math";
import { canUseBranch, type ScopedUser } from "@/lib/scope";
import { UserError } from "@/lib/stock-damage";
import { isDate as isRealDate } from "@/lib/reports/money";

type Row = RowDataPacket & Record<string, string | number | null>;
const money = (paise: bigint) => `${paise / 100n}.${String(paise % 100n).padStart(2, "0")}`;
// Review D28-04 (21 Dec 2026): the shared strict check (a real calendar day; 2027-02-29 refused). Before: a local copy let it pass.
const validDate = (v: string) => isRealDate(v);
export type RefundUser = ScopedUser & { id: number; legal_business_id: number };
export type RefundInput = { date: string; amount: string; method: string; account: string; cashNotes: string };
export type RefundResult = { ok: boolean; message: string };

/** Resolve "bank:3" / "cash:1" into the account ids, checking they are usable. */
export async function refundAccount(
  conn: PoolConnection,
  businessId: number,
  value: string,
  who?: ScopedUser
): Promise<{ bankId: number | null; cashId: number | null }> {
  const [kind, idText] = value.split(":");
  const id = Number(idText);
  if (!Number.isInteger(id) || id <= 0) throw new UserError("Choose the account the refund was paid from.");

  if (kind === "bank") {
    const [rows] = await conn.execute<Row[]>(
      `SELECT id FROM acct_bank_accounts
       WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'`,
      [id, businessId]
    );
    if (rows.length !== 1) throw new UserError("That bank account is not available.");
    return { bankId: id, cashId: null };
  }
  if (kind === "cash") {
    const [rows] = await conn.execute<Row[]>(
      `SELECT id, division_id, branch_id FROM acct_cash_accounts
       WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'`,
      [id, businessId]
    );
    if (rows.length !== 1) throw new UserError("That cash account is not available.");
    // A branch login pays refunds only from its own branches' drawers.
    if (who && !canUseBranch(who, Number(rows[0].division_id), rows[0].branch_id === null ? null : Number(rows[0].branch_id))) throw new UserError("That cash drawer is not at your branch.");
    return { bankId: null, cashId: id };
  }
  throw new UserError("Choose the account the refund was paid from.");
}

export async function insertRefund(
  conn: PoolConnection,
  input: {
    businessId: number;
    divisionId: number;
    returnId: number;
    date: string;
    amountPaise: bigint;
    method: string;
    account: string;
    userId: number;
    who?: ScopedUser;
    /** Notes counted when the refund is paid in cash (CashCounter). */
    cashNotes?: string;
  }
): Promise<number> {
  const { bankId, cashId } = await refundAccount(conn, input.businessId, input.account, input.who);
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (17 Dec 2026, tracker 1.70, review D17 "nothing defaults; cash leaving the drawer"):
   * Before: an unknown method became "CASH" (drawer) or "BANK_TRANSFER" (bank), and a refund from a drawer was not
   * checked against the cash in it. Now: the method must be given and fit the account (a drawer pays in cash, a bank
   * by UPI, transfer, card or other); a drawer refund is checked against the cash that physically leaves it (the
   * refund plus any change sent back by UPI) on every day from its date to today (drawerCashOutProblem).
   */
  const method = input.method;
  if (!methodFits(cashId ? "CASH" : "BANK", method)) { // shared rule, payment-methods.ts (review D18)
    throw new UserError(cashId ? "A refund from a cash drawer is paid in cash." : "Choose how the refund was sent: UPI, bank transfer, card or other.");
  }
  if (cashId) {
    const problem = await drawerCashOutProblem(conn, { businessId: input.businessId, cashAccountId: cashId, date: input.date, amountPaise: input.amountPaise, cashNotes: input.cashNotes });
    if (problem) throw new UserError(problem);
  }

  const [made] = await conn.execute(
    `INSERT INTO acct_sales_refunds
       (legal_business_id, division_id, return_id, refund_date, amount,
        payment_method, bank_account_id, cash_account_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.businessId, input.divisionId, input.returnId, input.date,
      money(input.amountPaise), method, bankId, cashId, input.userId,
    ]
  );
  if (cashId && input.cashNotes) {
    try {
      await saveCashHandover(conn, {
        businessId: input.businessId, cashAccountId: cashId, date: input.date, direction: "OUT", amountPaise: input.amountPaise,
        json: input.cashNotes, source: "SALE_REFUND", sourceId: (made as { insertId: number }).insertId, userId: input.userId,
      });
    } catch (e) {
      if (e instanceof HandoverError) throw new UserError(e.message);
      throw e;
    }
  }
  return (made as { insertId: number }).insertId;
}


/** A new refund for a posted return. */
export async function recordRefundCore(pool: Pool, user: RefundUser, i: RefundInput & { returnId: number }): Promise<RefundResult> {
  const businessId = user.legal_business_id;
  if (!Number.isInteger(i.returnId) || i.returnId <= 0) return { ok: false, message: "Choose a return." };
  if (!validDate(i.date)) return { ok: false, message: "Enter a valid refund date." };
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    try {
      // Review D18 (17 Dec 2026): the company lock first (the order the refund edit and every cash save use). Before:
      // the return was locked first and the company only later (in the drawer check), the opposite of the edit.
      await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
      const amount = parsePaise(i.amount);
      if (amount <= 0n) throw new UserError("Enter the refund amount.");
      // Locked and re-read, so a refund and an exchange bill at the same moment cannot both take the credit.
      const credit = await lockReturnCredit(conn, businessId, i.returnId);
      if (!credit || !canUseBranch(user, credit.divisionId, credit.branchId)) throw new UserError("That return was not found.");
      const [rows] = await conn.execute<Row[]>(
        `SELECT DATE_FORMAT(return_date, '%Y-%m-%d') AS return_date FROM acct_sales_returns WHERE id = ? AND legal_business_id = ?`, [i.returnId, businessId]);
      if (i.date < String(rows[0]?.return_date ?? "")) throw new UserError("A refund cannot be dated before the return.");
      if (i.date > todayInIndia()) throw new UserError("A refund cannot be dated in the future.");
      if (amount > credit.availablePaise) throw new UserError(`Only ₹${money(credit.availablePaise)} is still owed to the customer for this return.`);
      const refundId = await insertRefund(conn, {
        businessId, divisionId: credit.divisionId, returnId: i.returnId, date: i.date,
        amountPaise: amount, method: i.method, account: i.account, userId: user.id, who: user, cashNotes: i.cashNotes,
      });
      await conn.execute(
        `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
         VALUES (?, ?, 'SALES_REFUND_RECORDED', 'SALES_RETURN', ?, ?)`,
        [businessId, user.id, i.returnId, JSON.stringify({ refundId, amount: money(amount) })]);
      await conn.commit();
      return { ok: true, message: `Refund of ₹${money(amount)} recorded.` };
    } catch (error) {
      await conn.rollback();
      if (error instanceof UserError) return { ok: false, message: error.message };
      throw error;
    }
  } finally {
    conn.release();
  }
}

/** Corrects a refund and everything that hangs on it (see the header). */
export async function editRefundCore(pool: Pool, user: RefundUser, i: RefundInput & { refundId: number }): Promise<RefundResult> {
  const businessId = user.legal_business_id;
  if (!Number.isInteger(i.refundId) || i.refundId <= 0) return { ok: false, message: "That refund was not found." };
  if (!validDate(i.date)) return { ok: false, message: "Enter a valid refund date." };
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    try {
      await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
      const amount = parsePaise(i.amount);
      if (amount <= 0n) throw new UserError("Enter the refund amount.");
      const [rows] = await conn.execute<Row[]>(
        `SELECT f.id, f.return_id, ROUND(f.amount * 100) AS paise, r.return_no, f.cash_account_id AS old_cash, f.bank_account_id AS old_bank,
                f.payment_method AS old_method, DATE_FORMAT(f.refund_date, '%Y-%m-%d') AS old_date, DATE_FORMAT(r.return_date, '%Y-%m-%d') AS return_date
           FROM acct_sales_refunds f JOIN acct_sales_returns r ON r.id = f.return_id AND r.legal_business_id = f.legal_business_id
          WHERE f.id = ? AND f.legal_business_id = ? AND f.status = 'RECORDED' FOR UPDATE`,
        [i.refundId, businessId]);
      const refund = rows[0];
      if (!refund) throw new UserError("That refund was not found.");
      const credit = await lockReturnCredit(conn, businessId, Number(refund.return_id));
      if (!credit || !canUseBranch(user, credit.divisionId, credit.branchId)) throw new UserError("That refund was not found.");
      if (i.date < String(refund.return_date)) throw new UserError("A refund cannot be dated before the return.");
      if (i.date > todayInIndia()) throw new UserError("A refund cannot be dated in the future.");
      const old = BigInt(String(refund.paise));
      const room = credit.availablePaise + old;
      if (amount > room) throw new UserError(`At most ₹${money(room)} can be refunded for this return.`);

      const { bankId, cashId } = await refundAccount(conn, businessId, i.account, user);
      const method = i.method;
      if (!methodFits(cashId ? "CASH" : "BANK", method)) { // shared rule, payment-methods.ts (review D18)
        throw new UserError(cashId ? "A refund from a cash drawer is paid in cash." : "Choose how the refund was sent: UPI, bank transfer, card or other.");
      }

      // 1. The refund's own books entry is reversed (it posts again with the new figures).
      const undone = await autoReverseForEdit(conn, { businessId, userId: user.id, sourceType: "SALES_REFUND", sourceId: i.refundId, reason: `Edited: refund ${i.refundId} for return ${refund.return_no}` });
      if (!undone.ok) throw new UserError(undone.reason === "period-closed" ? "That month is already closed, so this refund cannot be edited." : "Could not save the change. Nothing was changed.");
      // 2. Every UPI change move of the original refund: its books entry reversed, the move cancelled (kept in history).
      const [moves] = await conn.execute<Row[]>(
        `SELECT id, direction, CAST(amount AS CHAR) AS amount, cash_account_id, bank_account_id FROM acct_change_settlements
          WHERE legal_business_id = ? AND source_type = 'SALE_REFUND' AND source_id = ? AND status = 'RECORDED' FOR UPDATE`, [businessId, i.refundId]);
      for (const m of moves) {
        const u = await autoReverseForEdit(conn, { businessId, userId: user.id, sourceType: "CHANGE_SETTLEMENT", sourceId: Number(m.id), reason: `Refund ${i.refundId} edited: its change move is replaced` });
        if (!u.ok) throw new UserError(u.reason === "period-closed" ? "The month of the change sent back by UPI is closed, so this refund cannot be edited." : "The change sent back by UPI could not be reversed. Nothing was changed.");
        await conn.execute(`UPDATE acct_change_settlements SET status = 'CANCELLED' WHERE id = ? AND legal_business_id = ?`, [m.id, businessId]);
      }
      // 3. The old counted-notes record is replaced (its content is kept in the history line below).
      const [noteRows] = await conn.execute<Row[]>(
        `SELECT id, cash_account_id, received_json, change_json, DATE_FORMAT(moved_on, '%Y-%m-%d') AS d FROM acct_cash_note_log
          WHERE legal_business_id = ? AND source_type = 'SALE_REFUND' AND source_id = ?`, [businessId, i.refundId]).catch((e) => { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE" || (e as { code?: string }).code === "ER_BAD_FIELD_ERROR") return [[] as Row[]]; throw e; }) as [Row[], unknown];
      if (noteRows.length) await conn.execute(`DELETE FROM acct_cash_note_log WHERE legal_business_id = ? AND source_type = 'SALE_REFUND' AND source_id = ?`, [businessId, i.refundId]);
      // 4. The refund itself.
      await conn.execute(
        `UPDATE acct_sales_refunds SET refund_date = ?, amount = ?, payment_method = ?, bank_account_id = ?, cash_account_id = ? WHERE id = ? AND legal_business_id = ?`,
        [i.date, money(amount), method, bankId, cashId, i.refundId, businessId]);
      // 5. Notes counted on the edit (and any new UPI change).
      if (cashId && i.cashNotes) {
        try {
          await saveCashHandover(conn, { businessId, cashAccountId: cashId, date: i.date, direction: "OUT", amountPaise: amount, json: i.cashNotes, source: "SALE_REFUND", sourceId: i.refundId, userId: user.id });
        } catch (e) {
          if (e instanceof HandoverError) throw new UserError(e.message);
          throw e;
        }
      }
      // 6. The drawer AS IT STANDS AFTER THE CHANGE, from the earlier of the two dates to today, must not go below zero.
      if (cashId) {
        const from = Number(refund.old_cash) === cashId && String(refund.old_date) < i.date ? String(refund.old_date) : i.date;
        const problem = await drawerCashOutProblem(conn, { businessId, cashAccountId: cashId, date: from, amountPaise: 0n });
        if (problem) throw new UserError(`This change would leave the drawer short. ${problem}`);
      }
      await conn.execute(
        `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
         VALUES (?, ?, 'SALES_REFUND_EDITED', 'SALES_RETURN', ?, ?)`,
        [businessId, user.id, Number(refund.return_id), JSON.stringify({
          refundId: i.refundId, before: { amount: money(old), date: refund.old_date, method: refund.old_method, cash: refund.old_cash, bank: refund.old_bank },
          after: { amount: money(amount), date: i.date, method, cash: cashId, bank: bankId },
          changeMovesCancelled: moves.map((m) => ({ id: Number(m.id), direction: m.direction, amount: m.amount, cash: m.cash_account_id, bank: m.bank_account_id })),
          notesReplaced: noteRows.map((n) => ({ cash: n.cash_account_id, on: n.d, received: n.received_json, change: n.change_json })),
        })]);
      await conn.commit();
      return { ok: true, message: `Refund changed to ₹${money(amount)}.${moves.length ? ` The change sent back by UPI on the old refund (${moves.length}) was reversed.` : ""}` };
    } catch (error) {
      await conn.rollback();
      if (error instanceof UserError) return { ok: false, message: error.message };
      throw error;
    }
  } finally {
    conn.release();
  }
}
