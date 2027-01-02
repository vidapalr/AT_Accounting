import { randomUUID } from "node:crypto";
import TableSearch from "@/components/TableSearch";

import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { loadGstConfig, schemeOn } from "@/lib/gst/data";
import { getBrand } from "@/lib/brand";
import { getActiveDivision } from "@/lib/division-context";
import { checkPreviousExpenseAction, createExpenseAction } from "@/lib/expense-actions";
import ExpenseAllocationFields
  from "@/components/accounting/ExpenseAllocationFields";

import ExpenseInitialPaymentFields from
  "@/components/accounting/ExpenseInitialPaymentFields";

type Props = {
  searchParams: Promise<{
    result?: string;
    id?: string;
    why?: string;
    no?: string;
    ref?: string;
    chit?: string;
  }>;
};

const categories = EXPENSE_CATEGORIES;

const messages: Record<string, string> = {
  created: "Expense saved successfully.",
  // 2 Jan 2027 (migration 162): an expense for a chitti.
  "chit-division": "Not saved: an expense for a chitti must be booked to that chitti's division (or one of its branches). Open it again from the chitti's page.",
  "chit-holder-kind": "Not saved: this chitti's expenses come out of the chit holder's money, so it cannot be a set-up cost or claim GST back. Untick those and save again.",
  "needs-162": "Not saved: expenses for a chitti need the database step 162_chit_cancel_refunds_member_details. Paste it in the phpMyAdmin SQL tab, then try again.",
  "invalid-gst": "Please check the GST boxes: claiming GST back needs the seller's 15-character GSTIN, and the rate must be a number.",
  invalid: "Please check the expense details. The name of the person or shop paid is needed.",
  "choose-branch": "Only the owner or the accountant (for the whole group) can book a cost to the whole group or division. Pick your branch.",
  "needs-migration": "Not saved: run database file 123_group_and_division_costs.sql in phpMyAdmin first, then save again. Until then, book the cost to one branch.",
  "invalid-amount": "Enter a valid amount greater than zero.",
  "invalid-payment": "Check the payment details and source account.",
  "payment-exceeds-expense":
    "Payment cannot exceed the expense amount.",
  "invalid-division": "The selected division is unavailable.",
  "invalid-branch": "The selected branch is unavailable.",
  failed: "Unable to save the expense. Check server logs.",
  "cash-notes": "Not saved: the counted notes do not add up to the amount paid. Check the notes and the change (in notes or by UPI).",
  "sent-for-approval": "This is above your approval limit, so it was not posted. It has been sent for approval. Follow it on the Approvals page.",
  "already-sent": "Already sent for approval. Nothing was sent twice. Follow it on the Approvals page.",
  // Review D18 (17 Dec 2026): a repeat that differs from the request it was sent as; a lost reply while sending.
  "request-differs": "This form was sent for approval before, but the saved request differs from it. Nothing was sent again; check it on the Approvals page.",
  // Review D16b (16 Dec 2026): a form with no valid one-time reference is refused.
  "already-saved": "This same form was already saved directly earlier, so it was not also sent for approval.",
  "no-protection": "Duplicate protection is not set up (database file 135). Nothing was saved or sent.",
  "reload-form": "This form is out of date or was not sent whole, so nothing was saved. Please reopen the page and enter it again.",
  "approval-setup": "Approvals are not set up yet (database step 081 is missing). Nothing was saved.",
  // Review D17 (17 Dec 2026): no future payment dates; the drawer must hold the cash handed over.
  "future-date": "Not saved: a payment cannot be dated after today. Enter it on the day it is paid.",
  "no-cash": "Not saved: the cash drawer does not hold enough cash for this payment.",
  // Review D16e / 1.70 part 2 (17 Dec 2026): after an unclear error the reference is checked before anything is said.
  "not-saved": "It was not saved (checked after the error). Nothing was changed; you can enter it again.",
  // Review D18 (17 Dec 2026): never "look at the list" (it shows only the latest rows): the reference is checked instead.
  unknown: "The connection was lost while saving, and it could not yet be confirmed whether it was saved. Do NOT enter it again yet: press \"Check previous submission\" below in a minute.",
  "needs-check": "This form was saved before, but the saved expense differs from what was entered. Nothing was saved again.",
  "check-saved": "Your previous submission was saved.",
  "check-differs": "Your previous submission was saved, but it needs checking:",
  "check-not-saved": "Your previous submission was not saved. Nothing was changed; you can enter it again.",
  "check-unknown": "It still cannot be confirmed whether your previous submission was saved. Do NOT enter it again yet; check again in a minute.",
};

function inr(value: string | number): string {
  return Number(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

const fieldStyle: React.CSSProperties = {
  width: "100%",
  padding: 10,
  border: "1px solid #cbd5e1",
  borderRadius: 6,
};

const cell: React.CSSProperties = {
  padding: "10px 12px",
  borderBottom: "1px solid #e2e8f0",
  textAlign: "left",
  whiteSpace: "nowrap",
};

async function ExpensesContent({ searchParams }: Props) {
  const user = await requireAccess("expenses");
  const [brand, activeDivision] = await Promise.all([getBrand(user.legal_business_id), getActiveDivision(user)]);
  const businessId = user.legal_business_id;
  const { result, id, why, no, ref, chit } = await searchParams;
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (2 Jan 2027, owner 18:02, migration 162): opened from a chitti's "Spent for this chitti", the form names the
   * chitti (banner and a hidden field) when it is this company's and in the division worked in. Before: not there.
   * The save checks it again.
   */
  let forChit: { id: number; name: string; groupNo: string } | null = null;
  if (chit && /^[1-9]\d{0,9}$/.test(chit)) {
    const [cg] = await db.execute<RowDataPacket[]>(`SELECT id, group_no, group_name, division_id FROM acct_chit_groups WHERE legal_business_id = ? AND id = ?`, [user.legal_business_id, Number(chit)])
      .catch((e) => { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [[]] as unknown as [RowDataPacket[]]; throw e; });
    if (cg.length === 1 && Number(cg[0].division_id) === activeDivision.id) forChit = { id: Number(cg[0].id), name: String(cg[0].group_name), groupNo: String(cg[0].group_no) };
  }

  const [banks] = await db.execute<RowDataPacket[]>(
    `SELECT
        id, bank_name, account_label,
        account_number_last4, ownership_type
    FROM acct_bank_accounts
    WHERE legal_business_id = ?
        AND status = 'ACTIVE'
        AND verification_status = 'VERIFIED'
        AND can_send = 1
    ORDER BY ownership_type, bank_name`,
    [businessId]
    );

    const [cashAccounts] = await db.execute<RowDataPacket[]>(
    `SELECT id, cash_name, division_id, branch_id
    FROM acct_cash_accounts
    WHERE legal_business_id = ?
        AND status = 'ACTIVE'
    ORDER BY cash_name`,
    [businessId]
    );

    const [investors] = await db.execute<RowDataPacket[]>(
    `SELECT id, full_name
    FROM acct_funding_parties
    WHERE legal_business_id = ?
        AND status = 'ACTIVE'
    ORDER BY full_name`,
    [businessId]
    );

  const [branches] = await db.execute<RowDataPacket[]>(
    `SELECT id, branch_name
     FROM acct_branches
     WHERE legal_business_id = ?
       AND status = 'ACTIVE'
     ORDER BY branch_name`,
    [businessId]
  );

  const [expenses] = await db.execute<RowDataPacket[]>(
    `SELECT
       e.id,
       e.expense_no,
       e.allocation_level,
       DATE_FORMAT(e.expense_date, '%Y-%m-%d')
         AS expense_date,
       e.category,
       e.description,
       e.amount,
       e.status,
       b.branch_name,
       COALESCE(p.paid_amount, 0) AS paid_amount
     FROM acct_expenses e
     LEFT JOIN acct_branches b
       ON b.legal_business_id = e.legal_business_id
      AND b.division_id = e.division_id
      AND b.id = e.branch_id
     LEFT JOIN (
       SELECT
         legal_business_id,
         division_id,
         expense_id,
         SUM(amount) AS paid_amount
       FROM acct_expense_payments
       WHERE status = 'RECORDED'
       GROUP BY
         legal_business_id,
         division_id,
         expense_id
     ) p
       ON p.legal_business_id = e.legal_business_id
      AND p.division_id <=> e.division_id
      AND p.expense_id = e.id
     WHERE e.legal_business_id = ?
     ORDER BY e.expense_date DESC, e.id DESC
     LIMIT 100`,
    [businessId]
  );

  const totals = expenses.reduce(
    (acc, e) => {
      if (e.status !== "CONFIRMED") return acc;

      const amount = Number(e.amount);
      const paid = Number(e.paid_amount);

      acc.expenses += amount;
      acc.paid += paid;
      acc.pending += Math.max(0, amount - paid);

      return acc;
    },
    { expenses: 0, paid: 0, pending: 0 }
  );

  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const gstOn = schemeOn(await loadGstConfig(db, businessId), today) === "REGULAR";

  return (
    <main style={{
      maxWidth: 1400,
      margin: "0 auto",
      padding: 24,
    }}>
      <h1>Expenses</h1>

      <nav style={{
        display: "flex",
        gap: 20,
        flexWrap: "wrap",
        marginBottom: 24,
      }}>
        <Link href="/accounting/account-balances">
          Account Balances
        </Link>
        <Link href="/accounting/invoices">
          Invoices
        </Link>
        <Link href="/accounting/purchase-management">
          Purchases
        </Link>
      </nav>

      {result && (
        <p role="status">
          {result === "no-cash" && why ? `Not saved: ${why}` : (result === "needs-check" || result === "check-differs") && why ? `${messages[result]} ${why}` : messages[result] ?? "Request processed."}
          {(result === "created" || result === "check-saved" || result === "check-differs" || result === "needs-check") && (no || id)
            ? ` Expense ${no ? no : `ID ${id}`}.`
            : ""}
        </p>
      )}
      {/* Review D18 (17 Dec 2026): what became of the earlier form is checked by its reference, not by the list. */}
      {ref && /^[0-9a-f-]{36}$/i.test(ref) && ["unknown", "needs-check", "not-saved", "check-unknown", "check-differs"].includes(String(result)) && (
        <form action={checkPreviousExpenseAction} style={{ marginBottom: 20 }}>
          <input type="hidden" name="ref" value={ref} />
          <button type="submit">Check previous submission</button>
        </form>
      )}

      <section style={{
        display: "grid",
        gridTemplateColumns:
          "repeat(auto-fit, minmax(180px, 1fr))",
        gap: 14,
        marginBottom: 30,
      }}>
        {[
          ["Confirmed Expenses", totals.expenses],
          ["Amount Paid", totals.paid],
          ["Pending Payment", totals.pending],
        ].map(([label, value]) => (
          <div key={String(label)} style={{
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            padding: 18,
          }}>
            <div style={{ color: "#64748b" }}>
              {label}
            </div>
            <strong style={{ fontSize: 23 }}>
              ₹{inr(Number(value))}
            </strong>
          </div>
        ))}
      </section>

      <section style={{
        border: "1px solid #cbd5e1",
        borderRadius: 10,
        padding: 22,
        marginBottom: 32,
      }}>
        <h2>New Expense</h2>

        <form
          action={createExpenseAction}
          style={{ display: "grid", gap: 18 }}
        >
          {/* Author: Ravi Shanker Vidapalapati (14 Dec 2026, tracker 1.55, review D2-02): one-time token; a double tap above the limit sends one approval request. */}
          <input type="hidden" name="submit_token" value={randomUUID()} />
          {forChit && (
            <div style={{ background: "#eff6ff", border: "1px solid #bfdbfe", borderRadius: 8, padding: "10px 14px" }}>
              <input type="hidden" name="chit_group_id" value={forChit.id} />
              <strong>For chitti {forChit.name}</strong> ({forChit.groupNo}). It will show on that chitti&rsquo;s statement. <Link href={`/chits/${forChit.id}`}>Back to the chitti</Link>
            </div>
          )}
          <ExpenseAllocationFields
            groupName={brand.groupName}
            division={activeDivision}
            branches={branches.map(branch => ({
              id: Number(branch.id),
              name: String(branch.branch_name),
            }))}
          />

          <div style={{
            display: "grid",
            gridTemplateColumns:
              "repeat(auto-fit, minmax(220px, 1fr))",
            gap: 16,
          }}>
            <label>
              Expense Date
              <input
                type="date"
                name="expense_date"
                defaultValue={today}
                required
                style={fieldStyle}
              />
            </label>

            <label>
              Expense Category
              <select
                name="category"
                required
                defaultValue=""
                style={fieldStyle}
              >
                <option value="">Select Category</option>
                {categories.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Expense Amount ₹
              <input
                type="number"
                name="amount"
                min="0.01"
                step="0.01"
                required
                style={fieldStyle}
              />
            </label>
          </div>

          <label>
            Description
            <input
              name="description"
              required
              maxLength={500}
              placeholder="Example: Monthly shop rent"
              style={fieldStyle}
            />
          </label>

          <label>
            Paid to (name of the person or shop)
            <input
              name="payee_name"
              maxLength={150}
              placeholder="Example: Ramesh, landlord"
              style={fieldStyle}
            />
          </label>

          {gstOn ? (
            <fieldset style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 12, display: "grid", gap: 10 }}>
              <legend>GST on this bill</legend>
              <label>
                GST
                <select name="gst_mode" defaultValue="NONE" style={fieldStyle}>
                  <option value="NONE">No GST on this bill (or GST that cannot be claimed)</option>
                  <option value="ITC">The bill shows GST and the seller has a GSTIN (claim it back)</option>
                  <option value="RCM">We pay the GST ourselves (reverse charge: rent from an unregistered owner, goods transport, lawyer)</option>
                </select>
              </label>
              <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
                <label>Seller&apos;s GSTIN<input name="vendor_gstin" maxLength={15} style={fieldStyle} placeholder="Needed to claim GST back" /></label>
                <label>GST rate (%)<input name="gst_rate" inputMode="decimal" defaultValue="18" style={fieldStyle} /></label>
                <label>GST amount on the bill (₹, optional)<input name="gst_amount" inputMode="decimal" style={fieldStyle} placeholder="Worked out if empty" /></label>
              </div>
              <span style={{ color: "#64748b", fontSize: 13 }}>
                The expense amount is the bill total. GST that is claimed back is not a cost; reverse-charge GST is paid with the monthly GST and claimed back in the same return.
              </span>
            </fieldset>
          ) : null}

          <label style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <input type="checkbox" name="is_setup_cost" value="1" style={{ width: 22, height: 22 }} />
            <span>
              This is a set-up cost (one-time cost of starting up, like fittings or the first stock of shelves).
              Tick it only when this is an asset you are buying to start up; it is kept as an asset, apart from running costs, and does not reduce operating profit.
            </span>
          </label>

          <ExpenseInitialPaymentFields
            banks={banks.map(b => ({
              id: Number(b.id),
              label:
                `${b.bank_name} — ${b.account_label} ` +
                `••••${b.account_number_last4}`,
              ownership: b.ownership_type,
            }))}
            cashAccounts={cashAccounts.map(c => ({
              id: Number(c.id),
              label: String(c.cash_name),
            }))}
            investors={investors.map(p => ({
              id: Number(p.id),
              name: String(p.full_name),
            }))}
            today={today}
          />

          <label>
            Remarks (Optional)
            <textarea
              name="remarks"
              rows={2}
              maxLength={500}
              style={fieldStyle}
            />
          </label>

          <div style={{
            display: "flex",
            gap: 12,
            flexWrap: "wrap",
          }}>
            <button
              type="submit"
              name="mode"
              value="DRAFT"
              style={{ padding: "12px 20px" }}
            >
              Save Draft
            </button>

            <button
              type="submit"
              name="mode"
              value="CONFIRMED"
              style={{ padding: "12px 20px" }}
            >
              Confirm Expense
            </button>
          </div>
        </form>
      </section>

      <h2>Expense Register</h2>
        <TableSearch />

      <div style={{ overflowX: "auto" }}>
        <table style={{
          width: "100%",
          borderCollapse: "collapse",
          fontSize: 13,
        }}>
          <thead>
            <tr>
              {[
                "Expense No",
                "Date",
                "Allocation Level",
                "Branch",
                "Category",
                "Description",
                "Amount",
                "Paid",
                "Pending",
                "Payment Status",
                "Record Status",
                "Action",
              ].map(h => (
                <th key={h} style={cell}>{h}</th>
              ))}
            </tr>
          </thead>

          <tbody>
            {expenses.map(e => {
              const total = Number(e.amount);
              const paid = Number(e.paid_amount);
              const pending = Math.max(0, total - paid);

              const paymentStatus =
                e.status === "DRAFT" ? "DRAFT"
                : e.status === "VOID" ? "VOID"
                : paid <= 0 ? "UNPAID"
                : paid >= total ? "PAID"
                : "PARTIAL";

              return (
                <tr key={e.id}>
                  <td style={cell}>
                    <strong>{e.expense_no}</strong>
                  </td>
                  <td style={cell}>{e.expense_date}</td>
                  <td style={cell}>
                    {String(e.allocation_level)}
                  </td>
                  <td style={cell}>
                    {e.branch_name ??
                      (e.allocation_level === "GROUP"
                        ? "Whole group"
                        : "Whole division")}
                  </td>
                  <td style={cell}>
                    {String(e.category).replaceAll("_", " ")}
                  </td>
                  <td style={cell}>{e.description}</td>
                  <td style={cell}>₹{inr(total)}</td>
                  <td style={cell}>₹{inr(paid)}</td>
                  <td style={cell}>
                    ₹{inr(e.status === "CONFIRMED"
                      ? pending : 0)}
                  </td>
                  <td style={cell}>{paymentStatus}</td>
                  <td style={cell}>{e.status}</td>
                  <td style={cell}>
                    <Link href={`/accounting/expenses/${e.id}`}>
                      View / Add Payment
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {expenses.length === 0 && (
        <p>No expenses have been recorded yet.</p>
      )}

      <p style={{
        color: "#64748b",
        fontSize: 12,
        marginTop: 20,
      }}>
        The summary covers the 100 most recent expense
        records.         Draft expenses do not affect confirmed totals.
        Initial payments are recorded with the expense;
        additional payments can be added from the register.
      </p>
    </main>
  );
}

export default function ExpensesPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading expenses…</p>}>
      <ExpensesContent {...props} />
    </Suspense>
  );
}

import { EXPENSE_CATEGORIES } from "@/lib/expense-categories";