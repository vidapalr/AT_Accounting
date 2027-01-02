import "server-only";
import { liveChangeSql } from "./cash-handover.ts";
import type { RowDataPacket } from "mysql2";
import type { Pool, PoolConnection } from "mysql2/promise";

type Q = Pool | PoolConnection;
/** A table or column that a later database file adds: before it is run there are no rows of that kind. */
const MISSING = new Set(["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"]);

export type CashLine = { date: string; label: string; amount: bigint; direction: "IN" | "OUT" };

/**
 * Every cash movement for one cash drawer after `afterDate` (exclusive) up to
 * `upToDate` (inclusive), from the records the app already keeps.
 * `since` is when the previous closing was saved: anything dated on or before that
 * closing day but entered after it also counts, so a late entry is never lost.
 *
 * Author: Ravi Shanker Vidapalapati
 * Change (16 Dec 2026, tracker 1.70, review D16e "cash availability"):
 * Before: (1) a failed read of handovers, change settlements or deposits was swallowed as "no rows" (meant for a
 * database file not yet run), so a database error counted as zero; (2) Owner money in or out of a drawer, customer
 * credit received or paid back in cash, investor money received or paid in cash, supplier and expense advances in
 * cash, GST paid in cash and income tax paid from the drawer were not counted at all.
 * Now: (1) only a missing table or column (a database file not yet run) counts as none, and only for those
 * optional sources; any other failure stops the caller ("the cash could not be checked"); (2) all six are counted,
 * each exactly once: income tax paid by an Owner money entry is counted through that entry, not twice; customer
 * credit moved from a bill payment is counted once because the bill payment is lowered or voided when it is made.
 * Why: a drawer's cash decides whether money may leave it; a missing or unread movement shows cash that is not there.
 */
export async function loadCashMovements(
  db: Q,
  businessId: number,
  cashAccountId: number,
  afterDate: string,
  upToDate: string,
  since: string | null = null
): Promise<CashLine[]> {
  const lines: CashLine[] = [];
  // optional = a source that needs a later database file; only "table or column not there" counts as none.
  const run = async (sql: string, direction: "IN" | "OUT", label: (r: RowDataPacket) => string, optional = false) => {
    let rows: RowDataPacket[];
    try {
      [rows] = await db.execute<RowDataPacket[]>(sql, [businessId, cashAccountId, afterDate, upToDate, afterDate, since ?? "9999-12-31 00:00:00"]);
    } catch (e) {
      if (optional && MISSING.has(String((e as { code?: string }).code))) return;
      throw e;
    }
    for (const r of rows) {
      const late = String(r.d) <= afterDate;
      lines.push({ date: String(r.d), label: label(r) + (late ? " (entered after the last closing)" : ""), amount: BigInt(r.paise), direction });
    }
  };

  await run(
    `SELECT DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS d, ROUND(p.amount * 100) AS paise, s.invoice_no
       FROM acct_sales_payments p JOIN acct_sales_headers s ON s.id = p.sale_id AND s.legal_business_id = p.legal_business_id
      WHERE p.legal_business_id = ? AND p.cash_account_id = ? AND p.status = 'RECORDED'
        AND ((p.payment_date > ? AND p.payment_date <= ?) OR (p.payment_date <= ? AND p.created_at > ?))`,
    "IN", (r) => `Customer payment, bill ${r.invoice_no}`
  );
  await run(
    `SELECT DATE_FORMAT(refund_date, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise
       FROM acct_supplier_refunds
      WHERE legal_business_id = ? AND cash_account_id = ? AND status = 'RECORDED'
        AND ((refund_date > ? AND refund_date <= ?) OR (refund_date <= ? AND created_at > ?))`,
    "IN", () => "Supplier paid money back"
  );
  await run(
    `SELECT DATE_FORMAT(refund_date, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise
       FROM acct_sales_refunds
      WHERE legal_business_id = ? AND cash_account_id = ? AND status = 'RECORDED'
        AND ((refund_date > ? AND refund_date <= ?) OR (refund_date <= ? AND created_at > ?))`,
    "OUT", () => "Refund given to a customer"
  );
  await run(
    `SELECT DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS d, ROUND(p.amount * 100) AS paise, e.description
       FROM acct_expense_payments p JOIN acct_expenses e ON e.id = p.expense_id AND e.legal_business_id = p.legal_business_id
      WHERE p.legal_business_id = ? AND p.cash_account_id = ? AND p.status = 'RECORDED'
        AND ((p.payment_date > ? AND p.payment_date <= ?) OR (p.payment_date <= ? AND p.created_at > ?))`,
    "OUT", (r) => `Expense: ${String(r.description).slice(0, 60)}`
  );
  await run(
    `SELECT DATE_FORMAT(payment_date, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise, payment_no
       FROM acct_purchase_payments
      WHERE legal_business_id = ? AND source_cash_account_id = ? AND status IN ('DRAFT','VERIFIED')
        AND ((payment_date > ? AND payment_date <= ?) OR (payment_date <= ? AND created_at > ?))`,
    "OUT", (r) => `Paid to supplier, ${r.payment_no}`
  );
  await run(
    `SELECT DATE_FORMAT(a.given_on, '%Y-%m-%d') AS d, ROUND(a.amount * 100) AS paise, e.full_name
       FROM acct_staff_advances a JOIN acct_employees e ON e.id = a.employee_id
      WHERE a.legal_business_id = ? AND a.cash_account_id = ? AND ((a.given_on > ? AND a.given_on <= ?) OR (a.given_on <= ? AND a.created_at > ?))`,
    "OUT", (r) => `Advance to ${String(r.full_name).slice(0, 40)}`
  );
  await run(
    `SELECT DATE_FORMAT(purchase_date, '%Y-%m-%d') AS d, ROUND(cost * 100) AS paise, asset_name
       FROM acct_fixed_assets
      WHERE legal_business_id = ? AND cash_account_id = ? AND paid_from = 'CASH' AND ((purchase_date > ? AND purchase_date <= ?) OR (purchase_date <= ? AND created_at > ?))`,
    "OUT", (r) => `Bought: ${String(r.asset_name).slice(0, 50)}`
  );
  await run(
    `SELECT DATE_FORMAT(disposed_on, '%Y-%m-%d') AS d, ROUND(proceeds * 100) AS paise, asset_name
       FROM acct_fixed_assets
      WHERE legal_business_id = ? AND proceeds_cash_account_id = ? AND status = 'DISPOSED' AND proceeds > 0 AND ((disposed_on > ? AND disposed_on <= ?) OR (disposed_on <= ? AND created_at > ?))`,
    "IN", (r) => `Sold: ${String(r.asset_name).slice(0, 50)}`
  );
  // Cash another drawer handed over to this one at its closing (needs migration 076).
  await run(
      `SELECT DATE_FORMAT(c.closing_date, '%Y-%m-%d') AS d, ROUND(c.taken_out * 100) AS paise, a.cash_name
         FROM acct_cash_closings c JOIN acct_cash_accounts a ON a.id = c.cash_account_id
        WHERE c.legal_business_id = ? AND c.taken_to = 'CASH' AND c.taken_cash_id = ? AND c.taken_out > 0
          AND ((c.closing_date > ? AND c.closing_date <= ?) OR (c.closing_date <= ? AND c.closed_at > ?))`,
      "IN", (r) => `Cash handed over from ${String(r.cash_name)}`, true
    );
  // Change settled by UPI (116): the drawer gave extra notes (CASH_TO_BANK) or kept a bigger note (BANK_TO_CASH).
  for (const [dir, way, text] of [["CASH_TO_BANK", "OUT", "Extra notes given; change came back by UPI"], ["BANK_TO_CASH", "IN", "Bigger note kept; change sent by UPI"]] as const) {
      await run(
        `SELECT DATE_FORMAT(moved_on, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise
           FROM acct_change_settlements cs
          WHERE legal_business_id = ? AND cash_account_id = ? AND ${liveChangeSql("cs")} AND direction = '${dir}'
            AND ((moved_on > ? AND moved_on <= ?) OR (moved_on <= ? AND created_at > ?))`,
        way, () => text, true
      );
  }
  // Cash deposited to the bank from this drawer (Deposit cash to bank, 131).
  await run(
      `SELECT DATE_FORMAT(deposit_date, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise, deposit_no
         FROM acct_cash_deposits
        WHERE legal_business_id = ? AND cash_account_id = ? AND status = 'ACTIVE'
          AND ((deposit_date > ? AND deposit_date <= ?) OR (deposit_date <= ? AND created_at > ?))`,
      "OUT", (r) => `Deposited to the bank, ${r.deposit_no}`, true
    );
  // Review D16e (16 Dec 2026): the cash sources that were missing.
  for (const dir of ["IN", "OUT"] as const) {
    await run(
      `SELECT DATE_FORMAT(entry_date, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise, entry_no
         FROM acct_owner_money
        WHERE legal_business_id = ? AND cash_account_id = ? AND account_kind = 'CASH' AND direction = '${dir}'
          AND ((entry_date > ? AND entry_date <= ?) OR (entry_date <= ? AND created_at > ?))`,
      dir, (r) => `Owner money ${dir === "IN" ? "put in" : "taken out"}, ${r.entry_no}`, true
    );
  }
  for (const [type, dir, text] of [["RECEIVED", "IN", "Customer paid money on account"], ["REFUNDED", "OUT", "Customer credit paid back"]] as const) {
    await run(
      `SELECT DATE_FORMAT(entry_date, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise
         FROM acct_customer_credits
        WHERE legal_business_id = ? AND cash_account_id = ? AND status = 'RECORDED' AND entry_type = '${type}'
          AND ((entry_date > ? AND entry_date <= ?) OR (entry_date <= ? AND created_at > ?))`,
      dir, () => text, true
    );
  }
  for (const [type, dir, text] of [["FUNDING_RECEIVED", "IN", "Investor money received"], ["PRINCIPAL_REPAID", "OUT", "Capital paid back"], ["RETURN_PAID", "OUT", "Investor return paid"]] as const) {
    await run(
      `SELECT DATE_FORMAT(transaction_date, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise, transaction_no
         FROM acct_funding_transactions
        WHERE legal_business_id = ? AND cash_account_id = ? AND status <> 'VOID' AND transaction_type = '${type}'
          AND ((transaction_date > ? AND transaction_date <= ?) OR (transaction_date <= ? AND created_at > ?))`,
      dir, (r) => `${text}, ${r.transaction_no}`, true
    );
  }
  for (const [type, dir, text] of [["ADVANCE_PAID", "OUT", "Advance paid"], ["REFUND_RECEIVED", "IN", "Advance money returned"]] as const) {
    await run(
      `SELECT DATE_FORMAT(transaction_date, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise
         FROM acct_advance_transactions
        WHERE legal_business_id = ? AND cash_account_id = ? AND status <> 'VOID' AND transaction_type = '${type}'
          AND ((transaction_date > ? AND transaction_date <= ?) OR (transaction_date <= ? AND created_at > ?))`,
      dir, () => text, true
    );
  }
  await run(
    `SELECT DATE_FORMAT(paid_on, '%Y-%m-%d') AS d, ROUND(cash_total * 100) AS paise, payment_no
       FROM acct_gst_payments
      WHERE legal_business_id = ? AND cash_account_id = ? AND paid_from = 'CASH' AND status = 'ACTIVE'
        AND ((paid_on > ? AND paid_on <= ?) OR (paid_on <= ? AND created_at > ?))`,
    "OUT", (r) => `GST paid, ${r.payment_no}`, true
  );
  // Income tax paid from the drawer itself (BUSINESS_CASH). One paid through an Owner money entry is in that entry.
  await run(
    `SELECT DATE_FORMAT(paid_on, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise
       FROM acct_tax_challans
      WHERE legal_business_id = ? AND cash_account_id = ? AND paid_from = 'BUSINESS_CASH' AND status = 'ACTIVE'
        AND ((paid_on > ? AND paid_on <= ?) OR (paid_on <= ? AND created_at > ?))`,
    "OUT", () => "Income tax paid from the drawer", true
  );
  // Change (1 Jan 2027, migration 159), Ravi Shanker Vidapalapati: chit members' payments taken in cash, and a lift paid
  // out in cash (the chit value less the lifter's own instalment). Before: not there (chits are new).
  await run(
    `SELECT DATE_FORMAT(receipt_date, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise, receipt_no
       FROM acct_chit_receipts
      WHERE legal_business_id = ? AND cash_account_id = ? AND paid_into = 'CASH' AND status = 'RECORDED'
        AND ((receipt_date > ? AND receipt_date <= ?) OR (receipt_date <= ? AND created_at > ?))`,
    "IN", (r) => `Chit payment received, ${r.receipt_no}`, true
  );
  await run(
    `SELECT DATE_FORMAT(lift_date, '%Y-%m-%d') AS d, ROUND(paid_amount * 100) AS paise, lift_no
       FROM acct_chit_lifts
      WHERE legal_business_id = ? AND cash_account_id = ? AND paid_from = 'CASH' AND status = 'RECORDED'
        AND ((lift_date > ? AND lift_date <= ?) OR (lift_date <= ? AND created_at > ?))`,
    "OUT", (r) => `Chit paid to the lifter, ${r.lift_no}`, true
  );
  // Change (2 Jan 2027, migration 161), Ravi Shanker Vidapalapati: chit money handed to the chit holder in cash.
  // Before: not there (new). Before 161 the table does not exist, and `run` treats that as none.
  await run(
    `SELECT DATE_FORMAT(payment_date, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise, payment_no
       FROM acct_chit_holder_payments
      WHERE legal_business_id = ? AND cash_account_id = ? AND paid_from = 'CASH' AND status = 'RECORDED'
        AND ((payment_date > ? AND payment_date <= ?) OR (payment_date <= ? AND created_at > ?))`,
    "OUT", (r) => `Chit money given to the chit holder, ${r.payment_no}`, true
  );
  // Change (2 Jan 2027, migration 162): chit money returned to a member in cash. Before 162 the table does not exist.
  await run(
    `SELECT DATE_FORMAT(refund_date, '%Y-%m-%d') AS d, ROUND(amount * 100) AS paise, refund_no
       FROM acct_chit_refunds
      WHERE legal_business_id = ? AND cash_account_id = ? AND paid_from = 'CASH' AND status = 'RECORDED'
        AND ((refund_date > ? AND refund_date <= ?) OR (refund_date <= ? AND created_at > ?))`,
    "OUT", (r) => `Chit money returned to a member, ${r.refund_no}`, true
  );
  return lines.sort((a, b) => a.date.localeCompare(b.date));
}

/** The latest closing before `date` for this drawer, if any. */
export async function previousClosing(db: Q, businessId: number, cashAccountId: number, date: string) {
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT DATE_FORMAT(closing_date, '%Y-%m-%d') AS d, ROUND(counted_amount * 100) AS counted_paise,
            DATE_FORMAT(GREATEST(closed_at, COALESCE(redone_at, closed_at)), '%Y-%m-%d %H:%i:%s') AS since
       FROM acct_cash_closings
      WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date < ?
      ORDER BY closing_date DESC LIMIT 1`,
    [businessId, cashAccountId, date]
  );
  return rows[0] ? { date: String(rows[0].d), counted: BigInt(rows[0].counted_paise), since: rows[0].since ? String(rows[0].since) : null } : null;
}

/** The calendar day before an ISO date. The first closing of a drawer counts only that day's movements. */
export function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
