import "server-only";

import { drawerCashOutProblem } from "@/lib/cash-deposit";
import { todayInIndia } from "@/lib/format";
import { paidDateProblem } from "@/lib/money-date";
import type { RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";

import { db } from "@/lib/db";
import { nextCode } from "@/lib/codes";
import { claimRequiredOperation, recordOperation, ReferenceRequired } from "@/lib/operation-keys";
import { verifyFundingPayment } from "@/lib/payment-verify";

export type InvestorPaymentInput = {
  agreementId: number;
  kind: string; // PRINCIPAL_REPAID | RETURN_PAID
  treatment: string; // PROFIT_SHARE | COST (a return only)
  date: string;
  amount: bigint | null;
  method: string;
  account: string; // BANK:<id> | CASH:<id>  (our account the money left from)
  reference: string;
  remarks: string;
  /** Their account the money went to (migration 130); must be this investor's. */
  paidToBankAccountId: number | null;
  /** One bank transfer that paid several things (Pay a person). */
  transferNo: string | null;
  /**
   * Author: Ravi Shanker Vidapalapati
   * Change (16 Dec 2026, tracker 1.61 review D16c): the reference of this payment (a Pay a person part). Claimed in
   * the same transaction as the payment, so a retried part finds the payment made before instead of making a second.
   * Before: no reference, so retrying a transfer could pay an investor part twice.
   */
  opKey?: string | null;
  /**
   * Change (16 Dec 2026, tracker 1.70, review D16e), Ravi Shanker Vidapalapati: run inside the payment's own
   * transaction, after the company lock and before anything is saved (Pay a person: "this try still owns the part
   * and the transfer is open"). Throwing refuses the payment; nothing is saved.
   */
  guard?: (conn: PoolConnection) => Promise<void>;
};

/**
 * Money paid out to an investor: their principal given back, or a return on it, saved as a Draft that the owner
 * confirms against the bank statement (then it posts by itself). Used by Money received and returned and by
 * Pay a person. Returns an outcome code and the new number.
 */
/** Thrown by a guard to refuse a payment (Pay a person: the try no longer owns its part). */
export class GuardRefused extends Error {}

export async function createInvestorPaymentCore(
  user: { id: number; legal_business_id: number },
  i: InvestorPaymentInput
): Promise<{ outcome: string; no: string | null; reason?: string }> {
  const businessId = user.legal_business_id;
  const { agreementId, kind, treatment, date, amount, method, account, reference, remarks } = i;
  const bank = /^BANK:([1-9]\d*)$/.exec(account);
  const cash = /^CASH:([1-9]\d*)$/.exec(account);
  if (
    !Number.isSafeInteger(agreementId) || agreementId <= 0 ||
    !["PRINCIPAL_REPAID", "RETURN_PAID"].includes(kind) ||
    (kind === "RETURN_PAID" && !["PROFIT_SHARE", "COST"].includes(treatment)) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(`${date}T00:00:00Z`).getTime()) ||
    // Review D17 (17 Dec 2026), Ravi Shanker Vidapalapati: no money dated after today (money-date.ts, one rule everywhere).
    paidDateProblem(date, todayInIndia()) !== null ||
    amount === null || amount <= 0n ||
    !["BANK_TRANSFER", "UPI", "CASH", "CHEQUE", "OTHER"].includes(method) ||
    (!bank && !cash) || (method === "CASH" ? !cash : !bank) ||
    reference.length > 120 || remarks.length > 500
  ) return { outcome: "pay-invalid", no: null };

  let no: string | null = null;
  const conn = await db.getConnection();
  let outcome = "pay-failed";
  let reason: string | undefined;
  try {
    await conn.beginTransaction();
    /*
     * Change (16 Dec 2026, review D16e), Ravi Shanker Vidapalapati: the company lock first, then the caller's guard.
     * Before: no company lock, so this save and Close (which takes the company lock, then the transfer) could wait on
     * each other in opposite orders. Now: the same order everywhere: company, then transfer, then the reference.
     */
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    if (i.guard) await i.guard(conn);
    if (i.opKey !== undefined) {
      const used = await claimRequiredOperation(conn, businessId, i.opKey, user.id);
      if (used) {
        /*
         * Change (16 Dec 2026, tracker 1.61 review D16d), Ravi Shanker Vidapalapati: a payment found by its reference
         * is read back and compared (payment-verify.ts) before it is reported. Before: the reference alone was taken
         * as proof. Now: different agreement, type, amount, account, their account, transfer, or void ->
         * "pay-needs-check" with the reason; nothing is made again.
         */
        const v = used.recordNo
          ? await verifyFundingPayment(conn, businessId, used.recordNo, { agreementId, kind: kind as "PRINCIPAL_REPAID" | "RETURN_PAID", amountPaise: amount, bankId: bank ? Number(bank[1]) : null, cashId: cash ? Number(cash[1]) : null, paidTo: i.paidToBankAccountId, transferNo: i.transferNo,
              date, method, reference: reference || null, treatment: kind === "RETURN_PAID" ? treatment : null })
          : { ok: false as const, reason: "the earlier try left no payment number" };
        await conn.rollback();
        return v.ok ? { outcome: "pay-created", no: used.recordNo } : { outcome: "pay-needs-check", no: used.recordNo, reason: v.reason };
      }
    }
    const [ag] = await conn.execute<RowDataPacket[]>(
      `SELECT a.id, a.status FROM acct_funding_agreements a WHERE a.id = ? AND a.legal_business_id = ? FOR UPDATE`, [agreementId, businessId]);
    const [acc] = bank
      ? await conn.execute<RowDataPacket[]>(`SELECT id FROM acct_bank_accounts WHERE id = ? AND legal_business_id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE' AND verification_status = 'VERIFIED'`, [Number(bank[1]), businessId])
      : await conn.execute<RowDataPacket[]>(`SELECT id FROM acct_cash_accounts WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'`, [Number(cash![1]), businessId]);
    let paidToOk = true;
    if (i.paidToBankAccountId !== null) {
      const [pt] = await conn.execute<RowDataPacket[]>(
        `SELECT b.id FROM acct_bank_accounts b JOIN acct_funding_agreements a ON a.party_id = b.funding_party_id AND a.legal_business_id = b.legal_business_id
          WHERE b.id = ? AND b.legal_business_id = ? AND a.id = ? AND b.ownership_type = 'INVESTOR' AND b.status = 'ACTIVE'`,
        [i.paidToBankAccountId, businessId, agreementId]
      );
      paidToOk = pt.length === 1;
    }
    if (!ag[0] || ag[0].status !== "ACTIVE") outcome = "not-active";
    else if (!paidToOk) outcome = "pay-paid-to";
    else if (!acc[0]) outcome = "pay-account";
    else {
      if (kind === "PRINCIPAL_REPAID") {
        const [bal] = await conn.execute<RowDataPacket[]>(
          `SELECT COALESCE(SUM(CASE WHEN transaction_type = 'FUNDING_RECEIVED' AND status = 'VERIFIED' THEN ROUND(amount * 100)
                                    WHEN transaction_type = 'PRINCIPAL_REPAID' AND status IN ('VERIFIED','DRAFT') THEN -ROUND(amount * 100) ELSE 0 END), 0) AS p
             FROM acct_funding_transactions WHERE legal_business_id = ? AND agreement_id = ?`, [businessId, agreementId]);
        if (amount > BigInt(String(bal[0].p))) outcome = "pay-too-much";
      }
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (17 Dec 2026, tracker 1.70 part 2): money paid to an investor from a cash drawer is checked against the
       * cash in it on every day from its date to today (drawerCashOutProblem, under the company lock already held).
       * Before: not checked.
       */
      if (outcome === "pay-failed" && cash) {
        const problem = await drawerCashOutProblem(conn, { businessId, cashAccountId: Number(cash[1]), date, amountPaise: amount });
        if (problem) { outcome = "pay-no-cash"; reason = problem; }
      }
      if (outcome === "pay-failed") {
        no = await nextCode(conn, { table: "acct_funding_transactions", column: "transaction_no", prefix: "FTX-", width: 4, where: "legal_business_id = ?", params: [businessId] });
        await conn.execute(
          `INSERT INTO acct_funding_transactions
             (legal_business_id, agreement_id, transaction_no, transaction_date, transaction_type, amount, payment_method,
              bank_account_id, cash_account_id, payment_reference, remarks, status, created_by, return_treatment)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?)`,
          [businessId, agreementId, no, date, kind, `${amount / 100n}.${String(amount % 100n).padStart(2, "0")}`, method,
           bank ? Number(bank[1]) : null, cash ? Number(cash[1]) : null, reference || null, remarks || null, user.id,
           kind === "RETURN_PAID" ? treatment : null]
        );
        if (i.paidToBankAccountId !== null || i.transferNo !== null) {
          await conn.execute(
            `UPDATE acct_funding_transactions SET paid_to_bank_account_id = ?, transfer_no = ? WHERE legal_business_id = ? AND transaction_no = ?`,
            [i.paidToBankAccountId, i.transferNo, businessId, no]
          );
        }
        await conn.execute(
          `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
           VALUES (?, ?, 'INVESTOR_PAYMENT_DRAFTED', 'FUNDING_TRANSACTION', 0, ?)`,
          [businessId, user.id, JSON.stringify({ no, kind, treatment: kind === "RETURN_PAID" ? treatment : null })]
        );
        if (i.opKey !== undefined) await recordOperation(conn, businessId, i.opKey ?? null, { type: "FUNDING_TRANSACTION", id: null, no, link: "/funding/transactions" });
        outcome = "pay-created";
      }
    }
    // Review D16c: a refused payment rolls back, so its reference is never left claimed with no payment behind it.
    if (outcome === "pay-created") await conn.commit(); else await conn.rollback();
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error instanceof ReferenceRequired) return { outcome: "pay-no-reference", no: null };
    if (error instanceof GuardRefused) return { outcome: "pay-refused", no: null, reason: error.message };
    console.error("Investor payment failed:", error);
    outcome = "pay-failed";
  } finally {
    conn.release();
  }
  return { outcome, no: outcome === "pay-created" ? no : null, ...(reason ? { reason } : {}) };
}
