/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70 "one-time reference on every money form"): saving one later instalment of an
 * expense, moved here from expense-payment-actions.ts so the database tests run the real routine. Same checks as
 * before (expense confirmed, not more than pending, account, cash notes), plus the form's one-time reference claimed
 * with the payment, a read-back of the saved payment on a repeat, and a line in the change history (before: none).
 */
import "server-only";
import type { Pool, PoolConnection } from "mysql2/promise";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { HandoverError, saveCashHandover } from "@/lib/cash-handover-data";
import { claimRequiredOperation, recordOperation, ReferenceRequired, type UsedOperation } from "@/lib/operation-keys";
import { checkSavedRecord, field } from "@/lib/saved-record-check";
import { findAfterError } from "@/lib/commit-recovery";
import { drawerCashOutProblem } from "@/lib/cash-deposit";
import { paidDateProblem } from "@/lib/money-date";
import { markSchedulePaid, settleSchedule } from "@/lib/scheduled-payments";
import { todayInIndia } from "@/lib/format";

function toPaise(value: string): bigint {
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(value)) throw new Error("Invalid amount");
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}
const money = (value: bigint) => `${value / 100n}.${String(value % 100n).padStart(2, "0")}`;

export type ExpensePaymentInput = {
  expenseId: number; source: string; method: string; date: string; amount: bigint; accountKind: string; accountId: number;
  partyId: number; reference: string; ownerAccountId: number | null; cashNotes: string; opKey: string | null;
  /** The scheduled payment (Due to pay) this payment settles, if any (tracker 1.71). */
  scheduledId?: number | null;
  /** The plan's version shown on the form (review D33-07): a plan changed since is not settled. */
  scheduledVersion?: number | null;
};

export async function saveExpensePaymentCore(pool: Pool, user: { id: number; legal_business_id: number }, i: ExpensePaymentInput): Promise<{ result: string; why?: string }> {
  const businessId = user.legal_business_id;
  const { expenseId, source, method, date, amount, accountKind, accountId, partyId, reference } = i;
  /*
   * Change (16 Dec 2026, review D16e), Ravi Shanker Vidapalapati: (1) the source and the method must fit together
   * (a bank source cannot be paid in cash; a drawer or investor cash only in cash). Before: a business bank source
   * with the method "cash" was accepted. (2) A repeat compares every field that decides the money: expense, date,
   * method, source, amount, bank, drawer, the investor it came from, the owner account, the payment reference and the
   * record type. Before: the investor, owner account, reference and record type were not compared.
   */
  const BANK_METHODS = ["UPI", "BANK_TRANSFER", "CARD", "CHEQUE", "OTHER"];
  const pairOk = source === "BUSINESS_BANK" || source === "INVESTOR_BANK" ? BANK_METHODS.includes(method) && accountKind === "BANK"
    : source === "BUSINESS_CASH" ? method === "CASH" && accountKind === "CASH"
    : source === "INVESTOR_CASH" ? method === "CASH" && partyId > 0
    : source === "OWNER_PERSONAL" ? ["CASH", ...BANK_METHODS].includes(method)
    : false;
  if (!pairOk) return { result: "invalid-method" };
  if (!(amount > 0n)) return { result: "invalid" };
  // Review D17 (17 Dec 2026): no payment dated after today (one rule for every money screen, money-date.ts).
  { const dp = paidDateProblem(date, todayInIndia()); if (dp) return { result: "future-date", why: dp }; }
  const compareSaved = async (q: PoolConnection, used: UsedOperation) => {
    let party: number | null = source === "INVESTOR_CASH" ? partyId : null;
    if (source === "INVESTOR_BANK") {
      const [b] = await q.execute<RowDataPacket[]>(`SELECT funding_party_id FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ?`, [businessId, accountId]);
      party = b[0]?.funding_party_id == null ? null : Number(b[0].funding_party_id);
    }
    const bank = source === "BUSINESS_BANK" || source === "INVESTOR_BANK";
    return checkSavedRecord(q, "acct_expense_payments", businessId, used.recordId, {
      expense_id: field.id(expenseId), payment_date: field.date(date), payment_method: field.text(method), payment_source: field.text(source),
      amount: field.money(amount), bank_account_id: field.id(bank ? accountId : null, bank), cash_account_id: field.id(source === "BUSINESS_CASH" ? accountId : null, source === "BUSINESS_CASH"),
      funding_party_id: field.id(party, source.startsWith("INVESTOR")), owner_account_id: field.id(source === "OWNER_PERSONAL" ? i.ownerAccountId : null, false),
      payment_reference: field.ref(reference || null),
    }, { label: "Expense payment", type: "EXPENSE_PAYMENT", usedType: used.recordType, cancelled: { column: "status", values: ["VOID"] },
      words: { expense_id: "expense", payment_date: "date", payment_method: "how", payment_source: "paid from", bank_account_id: "bank", cash_account_id: "cash drawer", funding_party_id: "investor", owner_account_id: "owner account", payment_reference: "reference" } });
  };
  const conn = await pool.getConnection();
  let result = "failed";
  let refusal: string | null = null;
  let unclear = false;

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
      const v = await compareSaved(conn, used);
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

    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (22 Dec 2026, tracker 1.71): paying a scheduled payment. Before: none. Now: the plan is locked here, after
     * the company and the expense (the same order as everywhere), and must still be SCHEDULED for this expense and this
     * amount; otherwise nothing is saved and the reason is shown. It is marked PAID below, in this same transaction,
     * so the payment and the plan's status are saved together or not at all.
     */
    if (expense && expense.status === "CONFIRMED" && i.scheduledId) {
      refusal = await settleSchedule(conn, businessId, i.scheduledId, { kind: "EXPENSE", targetId: expenseId, divisionId: null, amount, version: i.scheduledVersion ?? null });
      if (refusal) result = "schedule";
    }

    if (result === "schedule") {
      // refused above; nothing saved
    } else if (!expense || expense.status !== "CONFIRMED") {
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

        /*
         * Change (16 Dec 2026, review D16e "cash availability"), Ravi Shanker Vidapalapati: a cash payment is checked
         * against the drawer's cash on every day from its date to today (drawerCashCheck), under the company lock.
         * Before: not checked, so the drawer could go below zero and a deposit at the same time did not see it.
         */
        /*
         * Change (17 Dec 2026, review D17 "UPI change"), Ravi Shanker Vidapalapati: the check uses the cash that
         * physically leaves the drawer (drawerCashOutProblem): the payment plus any change sent back by UPI. Before:
         * only the payment, so ₹500 handed over for ₹400 with ₹100 back by UPI was checked as ₹400.
         */
        if (result === "failed" && cashId) {
          refusal = await drawerCashOutProblem(conn, { businessId, cashAccountId: Number(cashId), date, amountPaise: amount, cashNotes: i.cashNotes });
          if (refusal) result = "no-cash";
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
          if (i.scheduledId) await markSchedulePaid(conn, businessId, i.scheduledId, { type: "EXPENSE_PAYMENT", id: insertedPayment.insertId, no: null, date, userId: user.id });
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
    } else if (error instanceof HandoverError) {
      result = "cash-notes";
    } else {
      console.error("Expense payment stopped:", error);
      unclear = true;
    }
  } finally {
    conn.release();
  }
  /*
   * Change (16 Dec 2026, review D16e "lost save confirmation"), Ravi Shanker Vidapalapati: after an error that does
   * not say whether the payment was saved, the form's reference is looked up on a fresh connection (findAfterError):
   * found and the same -> "recorded"; found but different -> "needs-check"; not found (after any save still running
   * has ended) -> "not-saved"; still unclear -> "unknown". Before: "failed" whatever had happened.
   */
  if (unclear) {
    const f = await findAfterError(pool, businessId, i.opKey);
    if (f.state === "not-saved") return { result: "not-saved" };
    if (f.state === "unknown") return { result: "unknown" };
    const c = await pool.getConnection().catch(() => null);
    if (!c) return { result: "unknown" };
    try {
      const v = await compareSaved(c, f.used);
      return v.ok ? { result: "recorded" } : { result: "needs-check", why: v.reason };
    } catch {
      return { result: "unknown" };
    } finally {
      c.release();
    }
  }

  return refusal ? { result, why: refusal } : { result };
}
