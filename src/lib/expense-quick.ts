import "server-only";
import { drawerCashOutProblem } from "@/lib/cash-deposit";
import type { PoolConnection } from "mysql2/promise";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { DocNumberError, documentPrefix } from "@/lib/doc-numbers";

export class QuickExpenseError extends Error {}

export type QuickExpense = {
  businessId: number;
  userId: number;
  /** The day the cost belongs to (the expense date in the books). */
  date: string;
  /** The day the money actually went out, when different from `date` (salary for October paid on 5 November). */
  paidOn?: string;
  category: string;
  description: string;
  amount: string; // plain rupees, two decimals at most, greater than zero
  /** Paid in cash or bank now, when that is less than the whole amount (the rest is settled another way). Zero means no cash or bank payment. */
  payAmount?: string;
  remarks?: string;
  /** Who the money was paid to (printed on the voucher). */
  payee?: string;
  divisionId: number | null;
  branchId: number | null;
  pay: {
    source: "BUSINESS_CASH" | "BUSINESS_BANK" | "INVESTOR_BANK" | "INVESTOR_CASH";
    /** Drawer or bank id; for INVESTOR_CASH (the investor paid directly) the investor's id. */
    accountId: number;
    /** Any active drawer may pay (salary: the staff are the group's; the drawer's own branch is kept on the cash line). */
    anyDrawer?: boolean;
    method: "CASH" | "UPI" | "BANK_TRANSFER" | "CARD" | "CHEQUE" | "OTHER";
    reference?: string;
  };
};

/**
 * Saves a confirmed expense and the payment that settled it, in one go, the same way
 * the full Expenses screen does. Call inside a transaction. Returns the new expense.
 */
export async function recordQuickExpense(conn: PoolConnection, e: QuickExpense): Promise<{ id: number; expenseNo: string }> {
  const level = e.branchId ? "BRANCH" : e.divisionId ? "DIVISION" : "GROUP";

  let prefix: string;
  try {
    prefix = await documentPrefix(conn, {
      businessId: e.businessId,
      divisionId: level === "GROUP" ? null : e.divisionId,
      branchId: level === "BRANCH" ? e.branchId : null,
      kind: "EX",
    });
  } catch (error) {
    if (error instanceof DocNumberError) throw new QuickExpenseError(error.message);
    throw error;
  }

  // The account paying must exist, be active and belong to this place.
  let bankId: number | null = null;
  let cashId: number | null = null;
  let fundingPartyId: number | null = null;
  if (e.pay.source === "BUSINESS_CASH") {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_cash_accounts
       WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'
         ${e.pay.anyDrawer ? "" : "AND (division_id IS NULL OR division_id <=> ?) AND (branch_id IS NULL OR branch_id <=> ?)"}`,
      e.pay.anyDrawer ? [e.businessId, e.pay.accountId] : [e.businessId, e.pay.accountId, e.divisionId, e.branchId]
    );
    if (rows.length !== 1) throw new QuickExpenseError("That cash drawer cannot be used here.");
    cashId = e.pay.accountId;
  } else if (e.pay.source === "INVESTOR_CASH") {
    // The investor paid the bill directly: no account of ours moved; it counts as money they put in.
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_funding_parties WHERE legal_business_id = ? AND id = ?`, [e.businessId, e.pay.accountId]);
    if (rows.length !== 1) throw new QuickExpenseError("That investor was not found.");
    fundingPartyId = e.pay.accountId;
  } else {
    // A business bank, or an investor's bank (the investor's money then counts as money they put in).
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id, funding_party_id FROM acct_bank_accounts
       WHERE legal_business_id = ? AND id = ? AND ownership_type = ? AND status = 'ACTIVE'
         AND verification_status = 'VERIFIED' AND can_send = 1`,
      [e.businessId, e.pay.accountId, e.pay.source === "INVESTOR_BANK" ? "INVESTOR" : "BUSINESS"]
    );
    if (rows.length !== 1) throw new QuickExpenseError("That bank account cannot be used for payments.");
    bankId = e.pay.accountId;
    if (e.pay.source === "INVESTOR_BANK") {
      if (rows[0].funding_party_id === null) throw new QuickExpenseError("That investor's bank is not linked to an investor. Link it on Bank accounts first.");
      fundingPartyId = Number(rows[0].funding_party_id);
    }
  }

  await conn.execute(
    `INSERT INTO acct_document_sequences (legal_business_id, document_type, code_prefix, last_number)
     VALUES (?, 'EXPENSE', ?, 0) ON DUPLICATE KEY UPDATE id = id`,
    [e.businessId, prefix]
  );
  const [seq] = await conn.execute<RowDataPacket[]>(
    `SELECT id, last_number FROM acct_document_sequences
     WHERE legal_business_id = ? AND document_type = 'EXPENSE' AND code_prefix = ? FOR UPDATE`,
    [e.businessId, prefix]
  );
  if (seq.length !== 1) throw new Error("Expense sequence missing");
  // Never reuse a number: also look at expenses already saved with this prefix.
  const [used] = await conn.execute<RowDataPacket[]>(
    `SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(expense_no, '_', -1) AS UNSIGNED)), 0) AS top
     FROM acct_expenses WHERE legal_business_id = ? AND expense_no LIKE ?`,
    [e.businessId, `${prefix}\\_%`]
  );
  const counter = BigInt(seq[0].last_number);
  const highest = BigInt(used[0]?.top ?? 0);
  const next = (counter > highest ? counter : highest) + 1n;
  await conn.execute(`UPDATE acct_document_sequences SET last_number = ? WHERE id = ?`, [next.toString(), seq[0].id]);
  const expenseNo = `${prefix}_${next.toString().padStart(2, "0")}`;

  const [saved] = await conn.execute<ResultSetHeader>(
    `INSERT INTO acct_expenses
       (legal_business_id, division_id, branch_id, allocation_level, expense_no, expense_date,
        category, description, payee_name, amount, status, remarks, created_by, confirmed_by, confirmed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, ?, CURRENT_TIMESTAMP)`,
    [
      e.businessId, e.divisionId, e.branchId, level, expenseNo, e.date,
      e.category, e.description.slice(0, 500), e.payee ? e.payee.slice(0, 150) : null, e.amount, e.remarks || null, e.userId, e.userId,
    ]
  );
  const paid = e.payAmount ?? e.amount;
  if (Number(paid) > 0) {
    await recordExpensePayment(conn, {
      businessId: e.businessId, divisionId: e.divisionId, expenseId: saved.insertId, date: e.paidOn ?? e.date,
      method: e.pay.method, source: e.pay.source, bankId, cashId, fundingPartyId, amount: paid, reference: e.pay.reference, userId: e.userId,
    });
  }
  return { id: saved.insertId, expenseNo };
}

function rupeesToPaise(v: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(v.trim());
  if (!m) throw new QuickExpenseError("The amount is not valid.");
  return BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0"));
}

export type ExpensePayment = {
  businessId: number;
  divisionId: number | null;
  expenseId: number;
  date: string;
  method: string;
  source: "BUSINESS_CASH" | "BUSINESS_BANK" | "INVESTOR_BANK" | "INVESTOR_CASH";
  bankId: number | null;
  cashId: number | null;
  /** The investor whose bank paid (INVESTOR_BANK). */
  fundingPartyId?: number | null;
  /** Plain rupees, two decimals at most. */
  amount: string;
  reference?: string;
  remarks?: string;
  userId: number;
};

/** One payment against an expense (it reaches the books as EXPENSE_PAYMENT). Call inside a transaction. */
export async function recordExpensePayment(conn: PoolConnection, p: ExpensePayment): Promise<number> {
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (17 Dec 2026, tracker 1.70 part 2, review D17): a payment from a cash drawer is checked against the cash
   * in it on every day from its date to today (drawerCashOutProblem, under the company lock). This one place covers
   * every caller: salaries and employer contributions, statutory dues (PF/ESI/PT/TDS), shop spending and quick
   * expenses. Payments made in the same save are counted one after another, so several rows together cannot take
   * more than the drawer holds. Before: not checked.
   */
  if (p.cashId && p.source === "BUSINESS_CASH") {
    const problem = await drawerCashOutProblem(conn, { businessId: p.businessId, cashAccountId: p.cashId, date: p.date, amountPaise: rupeesToPaise(p.amount) });
    if (problem) throw new QuickExpenseError(problem);
  }
  const [r] = await conn.execute<ResultSetHeader>(
    `INSERT INTO acct_expense_payments
       (legal_business_id, division_id, expense_id, payment_date, payment_method, payment_source,
        bank_account_id, cash_account_id, funding_party_id, amount, payment_reference, remarks, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECORDED', ?)`,
    [
      p.businessId, p.divisionId, p.expenseId, p.date, p.method, p.source,
      p.bankId, p.cashId, p.fundingPartyId ?? null, p.amount, p.reference || null, p.remarks || null, p.userId,
    ]
  );
  return r.insertId;
}
