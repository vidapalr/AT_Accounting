/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70 "one-time reference on every money form"): saving one later instalment of an
 * expense, moved here from expense-payment-actions.ts so the database tests run the real routine. Same checks as
 * before (expense confirmed, not more than pending, account, cash notes), plus the form's one-time reference claimed
 * with the payment, a read-back of the saved payment on a repeat, and a line in the change history (before: none).
 */
import "server-only";
import type { Pool } from "mysql2/promise";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { HandoverError, saveCashHandover } from "@/lib/cash-handover-data";
import { claimRequiredOperation, recordOperation, ReferenceRequired } from "@/lib/operation-keys";
import { checkSavedRecord } from "@/lib/saved-record-check";

function toPaise(value: string): bigint {
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(value)) throw new Error("Invalid amount");
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}
const money = (value: bigint) => `${value / 100n}.${String(value % 100n).padStart(2, "0")}`;

export type ExpensePaymentInput = {
  expenseId: number; source: string; method: string; date: string; amount: bigint; accountKind: string; accountId: number;
  partyId: number; reference: string; ownerAccountId: number | null; cashNotes: string; opKey: string | null;
};

export async function saveExpensePaymentCore(pool: Pool, user: { id: number; legal_business_id: number }, i: ExpensePaymentInput): Promise<{ result: string; why?: string }> {
  const businessId = user.legal_business_id;
  const { expenseId, source, method, date, amount, accountKind, accountId, partyId, reference } = i;
  const conn = await pool.getConnection();
  let result = "failed";

  try {
    await conn.beginTransaction();

    await conn.execute(
      `SELECT id FROM acct_legal_businesses
       WHERE id = ? FOR UPDATE`,
      [businessId]
    );
    /*
     * Change (16 Dec 2026, tracker 1.70), Ravi Shanker Vidapalapati: the form's one-time reference is claimed here,
     * under the company lock and in the same transaction as the payment. Before: none, so a double click paid the
     * same instalment twice (the "more than pending" check only stops it when the second one does not fit). Now: a
     * missing reference saves nothing; a repeat reads the saved payment back (checkSavedRecord): the same ->
     * "already"; different or voided -> "needs-check", nothing saved again.
     */
    const used = await claimRequiredOperation(conn, businessId, i.opKey, user.id);
    if (used) {
      const v = await checkSavedRecord(conn, "acct_expense_payments", businessId, used.recordId, {
        expense_id: expenseId, payment_date: date, payment_method: method, payment_source: source, amount: money(amount),
        bank_account_id: accountKind === "BANK" ? accountId : null, cash_account_id: accountKind === "CASH" ? accountId : null,
      }, { label: "Expense payment", cancelled: { column: "status", values: ["VOID"] }, words: { expense_id: "expense", payment_date: "date", payment_method: "how", payment_source: "paid from", bank_account_id: "bank", cash_account_id: "cash drawer" } });
      await conn.rollback();
      return v.ok ? { result: "already" } : { result: "needs-check", why: v.reason };
    }

    const [expenses] = await conn.execute<RowDataPacket[]>(
      `SELECT id, division_id, branch_id, amount, status
       FROM acct_expenses
       WHERE legal_business_id = ? AND id = ?
       FOR UPDATE`,
      [businessId, expenseId]
    );

    const expense = expenses[0];

    if (!expense || expense.status !== "CONFIRMED") {
      result = "not-confirmed";
    } else {
      const [totals] = await conn.execute<RowDataPacket[]>(
        `SELECT COALESCE(SUM(amount), 0) AS paid
         FROM acct_expense_payments
         WHERE legal_business_id = ?
           AND expense_id = ?
           AND status = 'RECORDED'`,
        [businessId, expenseId]
      );

      const remaining =
        toPaise(String(expense.amount)) -
        toPaise(String(totals[0].paid));

      if (amount > remaining) {
        result = "exceeds-balance";
      } else {
        let bankId: number | null = null;
        let cashId: number | null = null;
        let fundingPartyId: number | null = null;

        if (
          source === "BUSINESS_BANK" ||
          source === "INVESTOR_BANK"
        ) {
          const expectedOwnership =
            source === "BUSINESS_BANK"
              ? "BUSINESS"
              : "INVESTOR";

          const [banks] = await conn.execute<RowDataPacket[]>(
            `SELECT id, funding_party_id
             FROM acct_bank_accounts
             WHERE legal_business_id = ?
               AND id = ?
               AND ownership_type = ?
               AND status = 'ACTIVE'
               AND verification_status = 'VERIFIED'
               AND can_send = 1`,
            [businessId, accountId, expectedOwnership]
          );

          if (banks.length !== 1) {
            result = "invalid-account";
          } else {
            bankId = accountId;
            fundingPartyId =
              source === "INVESTOR_BANK"
                ? Number(banks[0].funding_party_id)
                : null;
          }
        } else if (source === "BUSINESS_CASH") {
          if (method !== "CASH") {
            result = "invalid-method";
          } else {
            const [cash] = await conn.execute<RowDataPacket[]>(
              `SELECT id
               FROM acct_cash_accounts
               WHERE legal_business_id = ?
                 AND id = ?
                 AND status = 'ACTIVE'
                 AND (
                   ? IS NULL OR division_id IS NULL OR division_id = ?
                 )
                 AND (
                   ? IS NULL OR branch_id IS NULL OR branch_id = ?
                 )`,
              [
                businessId,
                accountId,
                expense.division_id, expense.division_id,
                expense.branch_id, expense.branch_id,
              ]
            );

            if (cash.length !== 1) {
              result = "invalid-account";
            } else {
              cashId = accountId;
            }
          }
        } else if (source === "INVESTOR_CASH") {
          if (method !== "CASH" ||
              !Number.isSafeInteger(partyId) ||
              partyId <= 0) {
            result = "invalid-account";
          } else {
            const [parties] = await conn.execute<RowDataPacket[]>(
              `SELECT id FROM acct_funding_parties
               WHERE legal_business_id = ?
                 AND id = ?
                 AND status = 'ACTIVE'`,
              [businessId, partyId]
            );

            if (parties.length !== 1) {
              result = "invalid-account";
            } else {
              fundingPartyId = partyId;
            }
          }
        } else if (source === "OWNER_PERSONAL") {
          // Personal money is tracked separately;
          // no business bank/cash balance is reduced.
          if (accountId > 0 || partyId > 0) {
            result = "invalid-account";
          }
        }

        // Optional: which owner account the owner's own money came from (needs migration 076).
        const ownerAccountId = source === "OWNER_PERSONAL" ? i.ownerAccountId : null;
        if (result === "failed" && ownerAccountId !== null) {
          const [oa] = await conn.execute<RowDataPacket[]>(
            `SELECT id FROM acct_owner_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`,
            [businessId, ownerAccountId]
          );
          if (oa.length !== 1) result = "invalid-account";
        }

        if (result === "failed") {
          const [insertedPayment] = await conn.execute<ResultSetHeader>(
            `INSERT INTO acct_expense_payments (
               legal_business_id,
               division_id,
               expense_id,
               payment_date,
               payment_method,
               payment_source,
               bank_account_id,
               cash_account_id,
               funding_party_id,
               amount,
               payment_reference,
               status,
               created_by
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                     ?, 'RECORDED', ?)`,
            [
              businessId,
              expense.division_id,
              expenseId,
              date,
              method,
              source,
              bankId,
              cashId,
              fundingPartyId,
              money(amount),
              reference || null,
              user.id,
            ]
          );
          if (ownerAccountId !== null) {
            await conn.execute(
              `UPDATE acct_expense_payments SET owner_account_id = ? WHERE id = ?`,
              [ownerAccountId, insertedPayment.insertId]
            );
          }
          // Notes counted when paid in cash (change in notes or sent back by UPI).
          if (cashId) {
            await saveCashHandover(conn, {
              businessId, cashAccountId: Number(cashId), date, direction: "OUT", amountPaise: amount,
              json: i.cashNotes, source: "EXPENSE_PAYMENT", sourceId: insertedPayment.insertId, userId: user.id,
            });
          }

          await conn.execute(
            `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'EXPENSE_PAYMENT_RECORDED', 'EXPENSE_PAYMENT', ?, ?)`,
            [businessId, user.id, insertedPayment.insertId, JSON.stringify({ expenseId, date, source, method, amount: money(amount) })]
          );
          await recordOperation(conn, businessId, i.opKey, { type: "EXPENSE_PAYMENT", id: insertedPayment.insertId, no: null, link: `/accounting/expenses/${expenseId}` });
          await conn.commit();
          result = "recorded";
        }
      }
    }

    if (result !== "recorded") {
      await conn.rollback();
    }
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error instanceof ReferenceRequired) {
      result = error.why === "missing" ? "reopen" : "no-reference-table";
    } else {
      console.error("Expense payment failed:", error);
      result = error instanceof HandoverError ? "cash-notes" : "failed";
    }
  } finally {
    conn.release();
  }

  return { result };
}
