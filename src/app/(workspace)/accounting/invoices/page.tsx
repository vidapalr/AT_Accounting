
import { scopeSql } from "@/lib/scope";
import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canAccess, canGiveBillDiscount } from "@/lib/access";
import { billsCoveredBySupplier } from "@/lib/party-link";
import { invoiceProfit } from "@/lib/invoice-profit";

type InvoiceRow = RowDataPacket & {
  id: number;
  invoice_no: string;
  invoice_date: string;
  customer_name: string | null;
  customer_phone: string | null;
  customer_id: number | null;
  branch_name: string;
  status: "DRAFT" | "POSTED" | "VOID";
  grand_total: string;
  paid_amount: string;
  payment_types: string | null;
  payment_accounts: string | null;
  is_estimate: number;
  estimate_no: string | null;
  shipping_charge: string;
  cost_sum: string | null;
  cost_missing: number;
  late_discount: string;
};

type Tab = "invoices" | "estimates";
type Props = { searchParams: Promise<{ tab?: string; q?: string }> };

type TotalsRow = RowDataPacket & {
  total_sales: string;
  total_paid: string;
  total_pending: string;
};

function inr(value: string | number): string {
  return Number(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function paidStatus(
  status: string,
  total: number,
  paid: number
): string {
  if (status === "DRAFT") return "DRAFT";
  if (status === "VOID") return "CANCELLED";
  if (paid <= 0) return "UNPAID";
  if (paid >= total) return "PAID";
  return "PARTIAL";
}

const cell: React.CSSProperties = {
  padding: "11px 10px",
  borderBottom: "1px solid #e2e8f0",
  textAlign: "left",
  whiteSpace: "nowrap",
};

async function InvoiceList({ searchParams }: Props) {
  const query = await searchParams;
  const tab: Tab = query.tab === "estimates" ? "estimates" : "invoices";
  const q = String(query.q ?? "").trim().slice(0, 60);
  const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
  const user = await requireAccess("sales");
  const mine = scopeSql(user, "s.division_id", "s.branch_id");
  const businessId = user.legal_business_id;
  const showProfit = canGiveBillDiscount(user.role);

  const [invoices] = await db.execute<InvoiceRow[]>(
    `SELECT
       s.id,
       s.invoice_no,
       s.is_estimate,
       s.estimate_no,
       DATE_FORMAT(
         s.invoice_date, '%Y-%m-%d'
       ) AS invoice_date,
       s.customer_name,
       s.customer_phone,
       s.customer_id,
       b.branch_name,
       s.status,
       s.grand_total,
       COALESCE(pay.paid_amount, 0)
         AS paid_amount,
       pay.payment_types,
       pay.payment_accounts,
       s.shipping_charge,
       (SELECT SUM(sl.total_cost) FROM acct_sales_lines sl
         WHERE sl.legal_business_id = s.legal_business_id AND sl.sale_id = s.id) AS cost_sum,
       (SELECT COUNT(*) FROM acct_sales_lines sl
         WHERE sl.legal_business_id = s.legal_business_id AND sl.sale_id = s.id
           AND sl.total_cost IS NULL) AS cost_missing,
       (SELECT COALESCE(SUM(d.amount), 0) FROM acct_sales_payments d
         WHERE d.legal_business_id = s.legal_business_id AND d.sale_id = s.id
           AND d.status = 'RECORDED' AND d.payment_method = 'DISCOUNT') AS late_discount

     FROM acct_sales_headers s

     JOIN acct_branches b
       ON b.legal_business_id = s.legal_business_id
      AND b.division_id = s.division_id
      AND b.id = s.branch_id

     LEFT JOIN (
       SELECT
         pay.legal_business_id,
         pay.division_id,
         pay.sale_id,
         SUM(pay.amount) AS paid_amount,
         GROUP_CONCAT(
           DISTINCT pay.payment_method
           ORDER BY pay.payment_method
           SEPARATOR ', '
         ) AS payment_types,
         GROUP_CONCAT(
           DISTINCT
           CASE
             WHEN pay.bank_account_id IS NOT NULL
               THEN CONCAT(
                 bank.bank_name,
                 ' ••••',
                 bank.account_number_last4
               )
             WHEN pay.cash_account_id IS NOT NULL
               THEN cash.cash_name
             WHEN pay.payment_method = 'DISCOUNT' THEN 'Discount'
             WHEN pay.payment_method = 'SET_OFF' THEN 'Set off against supplier bill'
             WHEN pay.payment_method = 'EXCHANGE' THEN 'Exchange credit'
             WHEN pay.payment_method = 'CREDIT' THEN 'Customer credit'
             ELSE 'Not allocated'
           END
           SEPARATOR ', '
         ) AS payment_accounts
       FROM acct_sales_payments pay
       LEFT JOIN acct_bank_accounts bank
         ON bank.legal_business_id = pay.legal_business_id
        AND bank.id = pay.bank_account_id
       LEFT JOIN acct_cash_accounts cash
         ON cash.legal_business_id = pay.legal_business_id
        AND cash.id = pay.cash_account_id
       WHERE pay.status = 'RECORDED'
       GROUP BY
         pay.legal_business_id,
         pay.division_id,
         pay.sale_id
     ) pay
       ON pay.legal_business_id = s.legal_business_id
      AND pay.division_id = s.division_id
      AND pay.sale_id = s.id

     WHERE s.legal_business_id = ?${mine.sql}
       AND ${tab === "estimates" ? "(s.is_estimate = 1 AND s.status <> 'POSTED')" : "NOT (s.is_estimate = 1 AND s.status <> 'POSTED')"}
       ${q ? "AND (s.invoice_no LIKE ? OR s.estimate_no LIKE ? OR s.customer_name LIKE ? OR s.customer_phone LIKE ?)" : ""}

     ORDER BY s.invoice_date DESC, s.id DESC
     LIMIT 500`,
    [businessId, ...mine.params, ...(q ? [like, like, like, like] : [])]
  );

  // How many are in each tab, for the tab labels.
  const [countRows] = await db.execute<RowDataPacket[]>(
    `SELECT SUM(NOT (s.is_estimate = 1 AND s.status <> 'POSTED')) AS inv,
            SUM(s.is_estimate = 1 AND s.status <> 'POSTED') AS est
       FROM acct_sales_headers s WHERE s.legal_business_id = ?${mine.sql}`,
    [businessId, ...mine.params]
  );
  const invCount = Number(countRows[0]?.inv ?? 0), estCount = Number(countRows[0]?.est ?? 0);
  const tabLink = (t: Tab) => `/accounting/invoices?tab=${t}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const tabStyle = (on: boolean): React.CSSProperties => ({
    padding: "12px 20px", fontSize: 16, fontWeight: 600, textDecoration: "none", borderRadius: "10px 10px 0 0",
    border: "1px solid #cbd5e1", borderBottom: on ? "3px solid #4f46e5" : "1px solid #cbd5e1",
    background: on ? "#eef2ff" : "#fff", color: on ? "#3730a3" : "#334155",
  });

  // People who are also our suppliers: what we owe them covers their unpaid bills (until a set-off is recorded).
  const covered = canAccess(user, "both_sides")
    ? await billsCoveredBySupplier(db, businessId, invoices.filter((i) => i.status === "POSTED").map((i) => Number(i.customer_id ?? 0)))
    : new Map();
  const coveredTotal = [...covered.values()].reduce((sum, c) => sum + Number(c.covered) / 100, 0);

  const totals = invoices.reduce(
    (acc, invoice) => {
      if (invoice.status !== "POSTED") return acc;

      const total = Number(invoice.grand_total);
      const paid = Number(invoice.paid_amount);

      acc.total += total;
      acc.paid += paid;
      acc.pending += Math.max(0, total - paid);

      return acc;
    },
    { total: 0, paid: 0, pending: 0 }
  );

  return (
    <main style={{
      padding: 24,
      maxWidth: 1500,
      margin: "0 auto",
    }}>
      <h1>Invoices & Payments</h1>

      <p>
        View customer invoices, collected payments,
        outstanding amounts and payment methods.
      </p>

      <nav style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 18,
        marginBottom: 24,
      }}>
        <Link href="/accounting/sales">
          + New Invoice
        </Link>

        <Link href="/accounting/sales?estimate=1">
          + New Estimate
        </Link>

        <Link href="/accounting/returns">
          Customer returns
        </Link>
      </nav>

      <div role="tablist" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
        <Link role="tab" aria-selected={tab === "invoices"} href={tabLink("invoices")} style={tabStyle(tab === "invoices")}>
          Invoices ({invCount})
        </Link>
        <Link role="tab" aria-selected={tab === "estimates"} href={tabLink("estimates")} style={tabStyle(tab === "estimates")}>
          Estimates ({estCount})
        </Link>
      </div>

      <form method="GET" action="/accounting/invoices" style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "0 0 18px", maxWidth: 560 }}>
        <input type="hidden" name="tab" value={tab} />
        <input
          type="search" name="q" defaultValue={q} maxLength={60}
          placeholder={tab === "estimates" ? "Search estimates: number, name, mobile" : "Search invoices: number, name, mobile"}
          aria-label="Search"
          style={{ flex: "1 1 260px", padding: "11px 12px", fontSize: 16, borderRadius: 8, border: "1px solid #cbd5e1" }}
        />
        <button type="submit" style={{ padding: "11px 18px", fontSize: 16 }}>Search</button>
        {q && <Link className="btn-link" href={`/accounting/invoices?tab=${tab}`}>Clear</Link>}
      </form>

      {tab === "invoices" && <div style={{
        display: "grid",
        gridTemplateColumns:
          "repeat(auto-fit, minmax(190px, 1fr))",
        gap: 14,
        marginBottom: 28,
      }}>
        {[
          ["Total Sales", totals.total],
          ["Paid Amount", totals.paid],
          ["Pending Amount", totals.pending],
        ].map(([label, amount]) => (
          <div key={String(label)} style={{
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            padding: 18,
          }}>
            <div>{label}</div>
            <strong style={{ fontSize: 24 }}>
              ₹{inr(Number(amount))}
            </strong>
            {label === "Pending Amount" && coveredTotal > 0.004 && (
              <div style={{ color: "#1d4ed8", fontSize: 13, marginTop: 4 }}>
                ₹{inr(coveredTotal)} of this is covered by what we owe them as suppliers
              </div>
            )}
          </div>
        ))}
      </div>}

      <div style={{ overflowX: "auto" }}>
        <table style={{
          width: "100%",
          borderCollapse: "collapse",
          fontSize: 13,
        }}>
          <thead>
            <tr>
              {[
                "Inv No",
                "Inv Name",
                "Date",
                "Branch",
                "Inv Total",
                "Inv Paid Amount",
                "Inv Pending Amount",
                "Inv Paid Status",
                "Payment Types",
                "Payment Account",
                ...(showProfit ? ["Profit"] : []),
                "Action",
              ].map(title => (
                <th key={title} style={cell}>
                  {title}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {invoices.map(invoice => {
              const total = Number(invoice.grand_total);
              const paid = Number(invoice.paid_amount);
              const pending = Math.max(0, total - paid);
              const cover = invoice.status === "POSTED" ? covered.get(invoice.id) : undefined;
              const coverRupees = cover ? Number(cover.covered) / 100 : 0;
              const fullyCovered = cover !== undefined && coverRupees >= pending - 0.004;

              return (
                <tr key={invoice.id}>
                  <td style={cell}>
                    <strong>{Number(invoice.is_estimate) === 1 && invoice.status !== "POSTED" ? invoice.estimate_no : invoice.invoice_no}</strong>
                  </td>

                  <td style={cell}>
                    {invoice.customer_name || "Walk-in"}
                  </td>

                  <td style={cell}>{invoice.invoice_date}</td>

                  <td style={cell}>{invoice.branch_name}</td>

                  <td style={cell}>₹{inr(total)}</td>

                  <td style={cell}>₹{inr(paid)}</td>

                  <td style={cell}>
                    ₹{inr(invoice.status === "POSTED"
                      ? pending
                      : 0)}
                  </td>

                  <td style={cell}>
                    {Number(invoice.is_estimate) === 1 && invoice.status !== "POSTED"
                      ? (invoice.status === "VOID" ? "ESTIMATE (VOID)" : "ESTIMATE")
                      : cover
                        ? <>
                            <span style={{ color: "#1d4ed8", fontWeight: 600 }}>{fullyCovered ? "COVERED" : "PART COVERED"}</span>
                            <div style={{ color: "#1d4ed8", fontSize: 12, whiteSpace: "normal", maxWidth: 220 }}>
                              {fullyCovered ? "They don't owe us this: we owe them " : `₹${inr(coverRupees)} covered: we owe them `}
                              ₹{inr(Number(cover.weOweThem) / 100)} as a supplier.{" "}
                              <Link href={`/accounting/both-sides/${cover.supplierId}`}>Set off</Link>
                            </div>
                          </>
                        : paidStatus(invoice.status, total, paid)}
                  </td>

                  <td style={cell}>
                    {invoice.payment_types ?? "—"}
                  </td>

                  <td style={cell}>
                    {invoice.payment_accounts ?? "—"}
                  </td>

                  {showProfit && (
                    <td style={cell}>
                      {invoice.status !== "POSTED" ? "—" : (() => {
                        const p = invoiceProfit({
                          grandTotal: invoice.grand_total,
                          shippingCharge: invoice.shipping_charge,
                          lateDiscount: invoice.late_discount,
                          lineCosts: [invoice.cost_sum, ...(Number(invoice.cost_missing) > 0 ? [null] : [])],
                        });
                        return (
                          <span style={{ color: p.profit < 0 ? "#b91c1c" : undefined }}>
                            {p.percent !== null ? `${p.percent}%` : "—"}
                            {p.costMissing && " *"}
                          </span>
                        );
                      })()}
                    </td>
                  )}

                  <td style={cell}>
                    {invoice.status === "DRAFT" && (
                      <>
                        <Link
                          className="btn-link btn-link-small btn-link-primary"
                          href={`/accounting/sales?edit=${invoice.id}`}
                        >
                          {Number(invoice.is_estimate) === 1 ? "Convert to invoice" : "Confirm sale"}
                        </Link>
                        {" "}
                      </>
                    )}
                    {invoice.status === "POSTED" && pending > 0.004 && !fullyCovered && (
                      <>
                        <Link
                          className="btn-link btn-link-small btn-link-primary"
                          href={`/accounting/sales/${invoice.id}#take-payment`}
                        >
                          Take payment
                        </Link>
                        {" "}
                      </>
                    )}
                    <Link
                      className="btn-link btn-link-small"
                      href={`/accounting/sales/${invoice.id}`}
                    >
                      View
                    </Link>
                    {" "}
                    {(invoice.status === "POSTED" || (invoice.status === "DRAFT" && Number(invoice.is_estimate) !== 1)) && (
                      <>
                        <Link className="btn-link btn-link-small" href={`/accounting/sales?edit=${invoice.id}`}>
                          Edit
                        </Link>
                        {" "}
                      </>
                    )}
                    {invoice.status === "POSTED" ? (
                      <Link className="btn-link" href={`/accounting/returns?sale=${invoice.id}`}>
                        Return or exchange
                      </Link>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {showProfit && (
          <p style={{ fontSize: 12, color: "#64748b" }}>
            Profit % = (sale value without delivery − cost of items) ÷ sale value. A * means some items have no cost recorded.
          </p>
        )}
      </div>

      {invoices.length === 0 && (
        <p>{q ? "Nothing matches your search." : tab === "estimates" ? "There are no open estimates." : "No sales invoices have been recorded."}</p>
      )}

      <p style={{
        color: "#64748b",
        fontSize: 12,
        marginTop: 20,
      }}>
        Showing up to 500 latest {tab === "estimates" ? "estimates" : "invoices"}.
        {tab === "invoices" ? " Summary totals cover displayed posted invoices only." : " An estimate moves to the Invoices tab once you convert it."}
        Returns, refunds and exchanges are done from the Return or exchange link on each posted invoice.
      </p>
    </main>
  );
}

export default function InvoicesPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading invoices...</p>}>
      <InvoiceList {...props} />
    </Suspense>
  );
}
