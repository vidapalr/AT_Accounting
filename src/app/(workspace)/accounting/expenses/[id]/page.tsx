import { randomUUID } from "node:crypto";

import CashCounter from "@/components/accounting/CashCounter";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import {
  recordExpensePaymentAction,
} from "@/lib/expense-payment-actions";
import { openVoucherAction } from "@/lib/voucher-actions";
import { assignExpenseBranchAction } from "@/lib/expense-branch-actions";
import { voucherTypeFor } from "@/lib/voucher-math";
import { loadSchedules } from "@/lib/scheduled-payments";
import { dmy, inrPaise } from "@/lib/format";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ result?: string; why?: string; scheduled?: string }>;
};

function money(value: string | number): string {
  return Number(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

async function Content({ params, searchParams }: Props) {
  const user = await requireAccess("expenses");
  const { id } = await params;
  const { result, why, scheduled } = await searchParams;
  const expenseId = Number(id);
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (22 Dec 2026, tracker 1.71): opened from Due to pay with ?scheduled=<id>: the payment form is filled from
   * that plan (amount, from where, how) and carries it, so the save checks it and marks it paid with the payment.
   * Before: none. A plan of another expense, or one no longer scheduled, is not used (said on screen).
   */
  const planRows = scheduled && /^[1-9]\d{0,15}$/.test(scheduled) ? await loadSchedules(db, user, "due", ["EXPENSE"], Number(scheduled)) : [];
  const plan = Array.isArray(planRows) ? planRows.find((r) => r.targetId === expenseId) : undefined;

  if (!Number.isSafeInteger(expenseId) || expenseId <= 0) {
    notFound();
  }

  const businessId = user.legal_business_id;

  const [expenses] = await db.execute<RowDataPacket[]>(
    `SELECT
       e.*,
       DATE_FORMAT(e.expense_date, '%Y-%m-%d') AS date_text,
       b.branch_name
     FROM acct_expenses e
     LEFT JOIN acct_branches b
       ON b.legal_business_id = e.legal_business_id
      AND b.division_id = e.division_id
      AND b.id = e.branch_id
     WHERE e.legal_business_id = ? AND e.id = ?`,
    [businessId, expenseId]
  );

  if (expenses.length !== 1) notFound();
  const e = expenses[0];

  const [payments] = await db.execute<RowDataPacket[]>(
    `SELECT
       ep.id,
       DATE_FORMAT(ep.payment_date, '%Y-%m-%d') AS date_text,
       ep.payment_method,
       ep.payment_source,
       ep.amount,
       ep.status,
       ep.payment_reference,
       CASE
         WHEN ep.bank_account_id IS NOT NULL
           THEN CONCAT(b.bank_name, ' ••••',
                       b.account_number_last4)
         WHEN ep.cash_account_id IS NOT NULL
           THEN c.cash_name
         WHEN ep.payment_source = 'INVESTOR_CASH'
           THEN f.full_name
         ELSE 'Proprietor Personal'
       END AS account_name
     FROM acct_expense_payments ep
     LEFT JOIN acct_bank_accounts b
       ON b.legal_business_id = ep.legal_business_id
      AND b.id = ep.bank_account_id
     LEFT JOIN acct_cash_accounts c
       ON c.legal_business_id = ep.legal_business_id
      AND c.id = ep.cash_account_id
     LEFT JOIN acct_funding_parties f
       ON f.legal_business_id = ep.legal_business_id
      AND f.id = ep.funding_party_id
     WHERE ep.legal_business_id = ?
       AND ep.expense_id = ?
     ORDER BY ep.id`,
    [businessId, expenseId]
  );

  const [banks] = await db.execute<RowDataPacket[]>(
    `SELECT id, bank_name, account_label,
            account_number_last4, ownership_type
     FROM acct_bank_accounts
     WHERE legal_business_id = ?
       AND status = 'ACTIVE'
       AND verification_status = 'VERIFIED'
       AND can_send = 1
     ORDER BY ownership_type, bank_name`,
    [businessId]
  );

  const [cash] = await db.execute<RowDataPacket[]>(
    `SELECT id, cash_name
     FROM acct_cash_accounts
     WHERE legal_business_id = ?
       AND status = 'ACTIVE'
       AND (
         ? IS NULL OR division_id IS NULL OR division_id = ?
       )
       AND (
         ? IS NULL OR branch_id IS NULL OR branch_id = ?
       )`,
    [businessId, e.division_id, e.division_id, e.branch_id, e.branch_id]
  );

  let ownerAccounts: RowDataPacket[] = [];
  try {
    [ownerAccounts] = await db.execute<RowDataPacket[]>(
      `SELECT id, account_name FROM acct_owner_accounts WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY account_name`,
      [businessId]
    );
  } catch { /* before migration 076 */ }

  const [parties] = await db.execute<RowDataPacket[]>(
    `SELECT id, full_name FROM acct_funding_parties
     WHERE legal_business_id = ?
       AND status = 'ACTIVE'`,
    [businessId]
  );

  const [branchChoices] = e.allocation_level !== "BRANCH" && e.status !== "VOID"
    ? await db.execute<RowDataPacket[]>(
        `SELECT id, branch_name FROM acct_branches WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY branch_name`,
        [businessId]
      )
    : [[] as RowDataPacket[]];

  const paid = payments
    .filter(p => p.status === "RECORDED")
    .reduce((sum, p) => sum + Number(p.amount), 0);
  const remaining = Math.max(0, Number(e.amount) - paid);

  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  return (
    <main style={{ maxWidth: 1000, padding: 24, margin: "auto" }}>
      <Link className="btn-link" href="/accounting/expenses">← Expenses</Link>
      <h1>{e.expense_no}</h1>

      <p>
        {e.allocation_level === "GROUP" ? "Whole group (head office)" : e.allocation_level === "DIVISION" ? "Whole division" : e.branch_name || "No branch"}
        {" · "}{e.category} · {e.date_text}
      </p>
      <p>{e.description}</p>
      {e.payee_name ? <p>Paid to: <strong>{String(e.payee_name)}</strong></p> : null}
      <p>Record status: <strong>{e.status}</strong></p>
      {branchChoices.length > 0 && (
        <details style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 14, margin: "12px 0" }}>
          <summary style={{ cursor: "pointer" }}>Belongs to one branch instead? Move it to a branch</summary>
        <form action={assignExpenseBranchAction} style={{ marginTop: 10 }}>
          <p style={{ marginTop: 0 }}>
            This cost is booked to the {e.allocation_level === "GROUP" ? "whole group" : "whole division"}. If it really belongs to one branch, pick it.
          </p>
          <input type="hidden" name="expense_id" value={expenseId} />
          <select name="branch_id" required defaultValue="" style={{ padding: 12, fontSize: 16 }}>
            <option value="">Choose the branch</option>
            {branchChoices.map(b => <option key={b.id} value={b.id}>{b.branch_name}</option>)}
          </select>{" "}
          <button type="submit" className="btn-link btn-link-primary" style={{ cursor: "pointer", fontSize: 16, padding: "12px 20px" }}>Set branch</button>
        </form>
        </details>
      )}
      {e.status !== "DRAFT" && (
        <p>
          <Link className="btn-link" href={`/accounting/expenses/${expenseId}/print`}>Print expense record</Link>
        </p>
      )}

      <h2>
        Expense ₹{money(e.amount)} · Paid ₹{money(paid)}
        {" · "} Pending ₹{money(remaining)}
      </h2>

      {result && (
        <p role="status">
          {result === "branch-set" ? "Branch set. The cost can now reach the books."
            : result === "already-in-books" ? "This cost is already in the books, so its branch cannot be changed here."
            : result === "recorded"
            ? "Payment recorded successfully."
            : result === "not-saved" ? "It was not saved (checked after the error). Nothing was changed; you can enter it again."
            : result === "unknown" ? "The connection was lost while saving, and it could not yet be confirmed whether it was saved. Do NOT enter it again yet: look at the payments below in a minute. Only if it is not there, enter it again."
            : result === "invalid-method" ? "Payment not saved: the way of paying does not fit where the money came from (a bank is paid by UPI, transfer, card or cheque; a cash drawer or investor cash only in cash)."
            : result === "future-date" ? `Payment not saved: ${why ?? "the date cannot be after today."}`
            : result === "schedule" ? `Payment not saved: ${why ?? "the planned payment cannot be paid now."}`
            : result === "no-cash" ? `Payment not saved: ${why ?? "not enough cash in the drawer."}`
            : result === "already" ? "Already saved (the form was sent twice). Nothing was paid twice."
            : result === "needs-check" ? `This form was saved before, but that payment now differs (${why ?? "see the list"}). Nothing was saved again; check the payments below.`
            : result === "reopen" ? "This form is old or incomplete. Nothing was saved. Open the page again and enter the payment."
            : result === "no-reference-table" ? "Duplicate protection is not set up (database file 135). Nothing was saved."
            : result === "cash-notes"
            ? "Payment not saved: the counted notes do not add up to the amount. Check the notes and the change (in notes or by UPI)."
            : `Payment not saved: ${result}`}
        </p>
      )}

      {e.status === "CONFIRMED" && remaining > 0 && (
        <form
          action={recordExpensePaymentAction}
          style={{
            padding: 20,
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            display: "grid",
            gap: 12,
          }}
        >
          <h2>Add Payment</h2>
          {scheduled && !plan && <p style={{ margin: 0, color: "#92400e" }}>That planned payment is no longer waiting to be paid (paid, cancelled or changed). Check Due to pay.</p>}
          {plan && (
            <p style={{ margin: 0, padding: 10, borderRadius: 8, background: "#eff6ff" }}>
              Paying the planned payment of <strong>{inrPaise(plan.amount)}</strong> due {dmy(plan.dueDate)}. It is dated today and checked again now; Due to pay marks it paid.
              <input type="hidden" name="scheduled_id" value={plan.id} />
              <input type="hidden" name="scheduled_version" value={plan.version} />
            </p>
          )}
          {!plan && <p style={{ margin: 0 }}><Link href={`/accounting/due-to-pay?add=EXPENSE&target=${expenseId}`}>Pay on a later day instead</Link></p>}
          <input type="hidden" name="submit_token" value={randomUUID()} />{/* 1.70: one-time reference, a new one each time the page is shown */}
          <input
            type="hidden"
            name="expense_id"
            value={expenseId}
          />

          <label>
            Payment Date
            <input
              type="date"
              name="payment_date"
              defaultValue={today}
              required
            />
          </label>

          <label>
            Payment Source
            <select name="payment_source" required defaultValue={plan?.source ?? ""}>
              <option value="">Select source</option>
              <option value="BUSINESS_BANK">Group Bank</option>
              <option value="BUSINESS_CASH">Group / Shop Cash</option>
              <option value="INVESTOR_BANK">Investor Bank</option>
              <option value="INVESTOR_CASH">Investor Cash</option>
              <option value="OWNER_PERSONAL">Owner Personal</option>
            </select>
          </label>

          <label>
            Payment Method
            <select name="payment_method" defaultValue={plan?.method ?? "CASH"}>
              <option value="CASH">Cash</option>
              <option value="UPI">UPI</option>
              <option value="BANK_TRANSFER">Bank Transfer</option>
              <option value="CARD">Card</option>
              <option value="CHEQUE">Cheque</option>
              <option value="OTHER">Other</option>
            </select>
          </label>

          <label>
            Paying Bank or Cash Account
            <select name="account_id" defaultValue={plan?.bankAccountId ? `BANK:${plan.bankAccountId}` : plan?.cashAccountId ? `CASH:${plan.cashAccountId}` : ""}>
              <option value="">
                No bank/cash account — Investor Cash or Owner Personal only
              </option>
              {banks.map(b => (
                <option key={`bank-${b.id}`} value={`BANK:${b.id}`}>
                  {b.ownership_type} BANK — {b.bank_name}
                  {" "}••••{b.account_number_last4}
                </option>
              ))}
              {cash.map(c => (
                <option key={`cash-${c.id}`} value={`CASH:${c.id}`}>
                  CASH — {c.cash_name}
                </option>
              ))}
            </select>
          </label>
          <CashCounter direction="OUT" banks={banks.filter(b => b.ownership_type === "BUSINESS").map(b => ({ id: Number(b.id), label: `${b.bank_name} ••${b.account_number_last4}` }))} amountField="amount" cashWhen={{ field: "account_id", prefix: "CASH:" }} name="cash_notes" />

          <label>
            Investor (only for Investor Cash)
            <select name="funding_party_id" defaultValue="">
              <option value="">Not applicable</option>
              {parties.map(p => (
                <option key={p.id} value={p.id}>
                  {p.full_name}
                </option>
              ))}
            </select>
          </label>

          {ownerAccounts.length > 0 && (
            <label>
              Owner account (only for Owner Personal)
              <select name="owner_account_id" defaultValue="">
                <option value="">Not applicable</option>
                {ownerAccounts.map(o => (
                  <option key={o.id} value={o.id}>{o.account_name}</option>
                ))}
              </select>
            </label>
          )}

          <label>
            Amount ₹
            <input
              type="number"
              name="amount"
              min="0.01"
              max={Number(remaining).toFixed(2)}
              step="0.01"
              required
              defaultValue={plan ? (Number(plan.amount) / 100).toFixed(2) : undefined}
            />
          </label>

          <label>
            Payment Reference (optional)
            <input name="payment_reference" maxLength={150} />
          </label>

          <button type="submit">Record Expense Payment</button>
        </form>
      )}

      <h2 style={{ marginTop: 28 }}>Payment History</h2>
      <div style={{ overflowX: "auto" }}>
        <table cellPadding={10}>
          <thead>
            <tr>
              <th>Date</th>
              <th>Method</th>
              <th>Source</th>
              <th>Account</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Paper</th>
            </tr>
          </thead>
          <tbody>
            {payments.map(p => (
              <tr key={p.id}>
                <td>{p.date_text}</td>
                <td>{p.payment_method}</td>
                <td>{p.payment_source}</td>
                <td>{p.account_name}</td>
                <td>₹{money(p.amount)}</td>
                <td>{p.status}</td>
                <td>
                  {p.status === "RECORDED" && voucherTypeFor(String(p.payment_source), String(p.payment_method)) ? (
                    <form action={openVoucherAction}>
                      <input type="hidden" name="expense_id" value={expenseId} />
                      <input type="hidden" name="payment_id" value={p.id} />
                      <button type="submit">Voucher</button>
                    </form>
                  ) : p.payment_method === "ADVANCE" ? "Taken off advance" : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}

export default function ExpenseDetailPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading expense…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
