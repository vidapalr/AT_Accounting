
import LedgerStatusNote from "@/components/LedgerStatusNote";
import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { linkInvestorPaidBillsAction } from "@/lib/investor-bill-link-actions";

type BalanceRow = RowDataPacket & {
  agreement_id: number;
  agreement_no: string;
  investor_name: string;
  funding_type: string;
  agreement_status: string;
  investment_amount: string;
  principal_returned: string;
  other_returns: string;
  remaining_balance: string;
};

type PurchaseFundingRow = RowDataPacket & {
  payment_id: number;
  purchase_id: number;
  payment_date: string;
  supplier_name: string;
  investor_name: string;
  amount: string;
  payment_source: string;
  funding_treatment: string;
  agreement_no: string | null;
  funding_party_id: number;
  funding_agreement_id: number | null;
  division_name: string | null;
  purchase_no: string;
};

function inr(value: string | number): string {
  return Number(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

const cell: React.CSSProperties = {
  padding: "11px 12px",
  textAlign: "left",
  whiteSpace: "nowrap",
  borderBottom: "1px solid #e2e8f0",
};

async function InvestmentAccountsContent({ searchParams }: { searchParams: Promise<{ linked?: string; error?: string }> }) {
  const user = await requireGroupOwner();
  const { linked, error } = await searchParams;
  const businessId = user.legal_business_id;

  const [balances] = await db.execute<BalanceRow[]>(
    `SELECT
       a.id AS agreement_id,
       a.agreement_no,
       p.full_name AS investor_name,
       a.funding_type,
       a.status AS agreement_status,

       COALESCE(SUM(
         CASE
           WHEN t.transaction_type = 'FUNDING_RECEIVED'
           THEN t.amount ELSE 0
         END
       ), 0) AS investment_amount,

       COALESCE(SUM(
         CASE
           WHEN t.transaction_type = 'PRINCIPAL_REPAID'
           THEN t.amount ELSE 0
         END
       ), 0) AS principal_returned,

       COALESCE(SUM(
         CASE
           WHEN t.transaction_type = 'RETURN_PAID'
           THEN t.amount ELSE 0
         END
       ), 0) AS other_returns,

       COALESCE(SUM(
         CASE
           WHEN t.transaction_type = 'FUNDING_RECEIVED'
           THEN t.amount
           WHEN t.transaction_type = 'PRINCIPAL_REPAID'
           THEN -t.amount
           ELSE 0
         END
       ), 0) AS remaining_balance

     FROM acct_funding_agreements a

     JOIN acct_funding_parties p
       ON p.legal_business_id = a.legal_business_id
      AND p.id = a.party_id

     LEFT JOIN acct_funding_transactions t
       ON t.legal_business_id = a.legal_business_id
      AND t.agreement_id = a.id
      AND t.status = 'VERIFIED'

     WHERE a.legal_business_id = ?

     GROUP BY
       a.id,
       a.agreement_no,
       p.full_name,
       a.funding_type,
       a.status

     ORDER BY p.full_name, a.agreement_no`,
    [businessId]
  );

  const [purchaseFunding] =
    await db.execute<PurchaseFundingRow[]>(
      `SELECT
         pp.id AS payment_id,
         pp.purchase_id,
         DATE_FORMAT(pp.payment_date, '%Y-%m-%d')
           AS payment_date,
         s.supplier_name,
         fp.full_name AS investor_name,
         pp.amount,
         pp.payment_source,
         pp.funding_treatment,
         a.agreement_no,
         pp.funding_party_id,
         pp.funding_agreement_id,
         ph.purchase_no,
         dv.name AS division_name

       FROM acct_purchase_payments pp

       JOIN acct_purchase_headers ph
         ON ph.id = pp.purchase_id
        AND ph.legal_business_id = pp.legal_business_id

       JOIN acct_suppliers s
         ON s.id = ph.supplier_id
        AND s.legal_business_id = ph.legal_business_id

       JOIN acct_funding_parties fp
         ON fp.id = pp.funding_party_id
        AND fp.legal_business_id = pp.legal_business_id

       LEFT JOIN acct_funding_agreements a
         ON a.id = pp.funding_agreement_id
        AND a.legal_business_id = pp.legal_business_id

       LEFT JOIN acct_divisions dv
         ON dv.id = pp.division_id
        AND dv.legal_business_id = pp.legal_business_id

       WHERE pp.legal_business_id = ?
         AND pp.status = 'VERIFIED'
         AND pp.payment_source IN (
           'INVESTOR_BANK',
           'INVESTOR_CASH'
         )

       ORDER BY pp.payment_date DESC, pp.id DESC`,
      [businessId]
    );

  // Agreements each investor can link a bill to (with the place it is for).
  const [agreementList] = await db.execute<RowDataPacket[]>(
    `SELECT a.id, a.agreement_no, a.party_id, a.division_id, d.name AS division_name, b.branch_name
       FROM acct_funding_agreements a
       LEFT JOIN acct_divisions d ON d.id = a.division_id AND d.legal_business_id = a.legal_business_id
       LEFT JOIN acct_branches b ON b.id = a.branch_id AND b.legal_business_id = a.legal_business_id
      WHERE a.legal_business_id = ? AND a.status IN ('ACTIVE','DRAFT') ORDER BY a.agreement_no`,
    [businessId]
  );
  const agreementsOf = (partyId: number) => agreementList.filter((a) => Number(a.party_id) === Number(partyId));
  const agreementText = (a: RowDataPacket) => `${a.agreement_no} (${a.branch_name ?? a.division_name ?? "whole group"})`;
  const unlinkedBy = new Map<number, { name: string; count: number; total: number }>();
  for (const r of purchaseFunding) {
    if (r.funding_treatment === "AGREEMENT" && r.funding_agreement_id !== null) continue;
    const u = unlinkedBy.get(Number(r.funding_party_id)) ?? { name: r.investor_name, count: 0, total: 0 };
    u.count += 1;
    u.total += Number(r.amount);
    unlinkedBy.set(Number(r.funding_party_id), u);
  }

  // Stock investors brought in with no bill (Opening stock, migration 122): counts as money they put in.
  let stockIn: RowDataPacket[] = [];
  try {
    [stockIn] = await db.execute<RowDataPacket[]>(
      `SELECT o.entry_no, DATE_FORMAT(o.entry_date, '%Y-%m-%d') AS d, CAST(o.total_cost AS CHAR) AS total,
              p.full_name, a.agreement_no, l.location_name
         FROM acct_opening_stock o
         JOIN acct_funding_parties p ON p.id = o.funding_party_id AND p.legal_business_id = o.legal_business_id
         LEFT JOIN acct_funding_agreements a ON a.id = o.funding_agreement_id
         JOIN acct_inventory_locations l ON l.id = o.location_id
        WHERE o.legal_business_id = ? AND o.status = 'POSTED' AND o.brought_by = 'INVESTOR'
        ORDER BY o.entry_date DESC, o.id DESC`,
      [businessId]
    );
  } catch (e) {
    if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e;
  }

  const totalInvested = balances.reduce(
    (sum, r) => sum + Number(r.investment_amount),
    0
  );

  const totalReturned = balances.reduce(
    (sum, r) => sum + Number(r.principal_returned),
    0
  );

  const totalBalance = balances.reduce(
    (sum, r) => sum + Number(r.remaining_balance),
    0
  );

  const pendingClassification = purchaseFunding
    .filter(p =>
      p.funding_treatment !== "AGREEMENT" ||
      p.agreement_no === null
    );

  const pendingAmount = pendingClassification.reduce(
    (sum, p) => sum + Number(p.amount),
    0
  );

  return (
    <main style={{
      padding: 24,
      maxWidth: 1450,
      margin: "0 auto",
    }}>
      <h1>Investment Account Balances</h1>
      <Suspense fallback={null}>
        <LedgerStatusNote businessId={businessId} />
      </Suspense>

      <p>
        Verified funding contributions,
        principal repayments and outstanding balances.
      </p>

      <nav style={{
        display: "flex",
        gap: 18,
        flexWrap: "wrap",
        marginBottom: 24,
      }}>
        <Link href="/accounting/purchase-management">
          Purchase Management
        </Link>
        <Link href="/accounting/product-profitability">
          Product Profitability
        </Link>
      </nav>

      <div style={{
        display: "grid",
        gridTemplateColumns:
          "repeat(auto-fit, minmax(190px, 1fr))",
        gap: 12,
        marginBottom: 28,
      }}>
        {[
          ["Verified Investment", totalInvested],
          ["Principal Returned", totalReturned],
          ["Outstanding Principal", totalBalance],
          ["Purchase Funding to Reconcile", pendingAmount],
        ].map(([label, amount]) => (
          <div key={String(label)} style={{
            border: "1px solid #cbd5e1",
            borderRadius: 10,
            padding: 18,
          }}>
            <div style={{ color: "#64748b" }}>
              {label}
            </div>

            <strong style={{ fontSize: 23 }}>
              ₹{inr(Number(amount))}
            </strong>
          </div>
        ))}
      </div>

      <h2>Agreement-wise Investment Balances</h2>

      <div style={{ overflowX: "auto" }}>
        <table style={{
          width: "100%",
          borderCollapse: "collapse",
        }}>
          <thead>
            <tr>
              {[
                "Account / Investor",
                "Agreement",
                "Funding Type",
                "Investment Amt",
                "Returned Amt",
                "Remaining Balance",
                "Status",
              ].map(heading => (
                <th key={heading} style={cell}>
                  {heading}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {balances.map(row => (
              <tr key={row.agreement_id}>
                <td style={cell}>{row.investor_name}</td>
                <td style={cell}>{row.agreement_no}</td>
                <td style={cell}>{row.funding_type}</td>

                <td style={cell}>
                  ₹{inr(row.investment_amount)}
                </td>

                <td style={cell}>
                  ₹{inr(row.principal_returned)}
                </td>

                <td style={{
                  ...cell,
                  fontWeight: 700,
                }}>
                  ₹{inr(row.remaining_balance)}
                </td>

                <td style={cell}>
                  {row.agreement_status}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p style={{
        marginTop: 10,
        fontSize: 12,
        color: "#64748b",
      }}>
        Balances above are calculated from VERIFIED
        funding transactions only. RETURN_PAID is
        tracked separately from principal repayments
        and is not deducted from principal.
      </p>

      <section style={{ marginTop: 36 }}>
        <h2 id="investor-bills">Supplier bills paid from an investor&rsquo;s money</h2>

        <p>
          Choose the agreement each payment belongs to, so it counts for the right branch and share
          (Money in each place, statements). &ldquo;Temporary advance&rdquo; means it is not part of any agreement yet.
          The books do not change: it is the investor&rsquo;s money either way.
        </p>
        {linked && <p style={{ color: "#166534", fontWeight: 600 }}>{linked.slice(0, 300)}</p>}
        {error && <p style={{ color: "#b91c1c", fontWeight: 600 }}>Not done: {error.slice(0, 300)}</p>}

        {[...unlinkedBy.entries()].map(([partyId, u]) => (
          <form key={partyId} action={linkInvestorPaidBillsAction} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", padding: 12, background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10, marginBottom: 10 }}>
            <input type="hidden" name="party_id" value={partyId} />
            <input type="hidden" name="all" value="1" />
            <span><strong>{u.name}</strong>: {u.count} payment(s), ₹{inr(u.total)} not linked. Link all to</span>
            <select name="agreement_id" required defaultValue="" style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1" }}>
              <option value="" disabled>Choose agreement</option>
              {agreementsOf(partyId).map((a) => <option key={String(a.id)} value={String(a.id)}>{agreementText(a)}</option>)}
            </select>
            <button type="submit" className="btn-link btn-link-primary">Link all</button>
            <span style={{ color: "#64748b", fontSize: 13 }}>Only bills in the agreement&rsquo;s division are linked.</span>
          </form>
        ))}

        <div style={{ overflowX: "auto" }}>
          <table style={{
            width: "100%",
            borderCollapse: "collapse",
          }}>
            <thead>
              <tr>
                {[
                  "Date",
                  "Investor",
                  "Supplier",
                  "Bill",
                  "Division",
                  "Amount",
                  "Agreement (choose and save)",
                ].map(heading => (
                  <th key={heading} style={cell}>
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {purchaseFunding.map(row => (
                <tr key={row.payment_id}>
                  <td style={cell}>{row.payment_date}</td>
                  <td style={cell}>{row.investor_name}</td>
                  <td style={cell}>{row.supplier_name}</td>
                  <td style={cell}><Link href={`/accounting/purchases/${row.purchase_id}`}>{row.purchase_no}</Link></td>
                  <td style={cell}>{row.division_name ?? ""}</td>
                  <td style={cell}>₹{inr(row.amount)}</td>
                  <td style={cell}>
                    <form action={linkInvestorPaidBillsAction} style={{ display: "flex", gap: 6 }}>
                      <input type="hidden" name="payment_id" value={row.payment_id} />
                      <select name="agreement_id" defaultValue={row.funding_treatment === "AGREEMENT" && row.funding_agreement_id !== null ? String(row.funding_agreement_id) : "ADVANCE"} aria-label={`Agreement for ${row.purchase_no}`} style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid #cbd5e1" }}>
                        <option value="ADVANCE">Temporary advance (not linked)</option>
                        {agreementsOf(row.funding_party_id).map((a) => <option key={String(a.id)} value={String(a.id)}>{agreementText(a)}</option>)}
                      </select>
                      <button type="submit" className="btn-link">Save</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {purchaseFunding.length === 0 && (
          <p>No verified investor-funded purchase payments.</p>
        )}
      </section>

      <p style={{
        marginTop: 20,
        fontSize: 12,
        color: "#64748b",
      }}>
        The summary does not combine supplier-funded
        purchases with agreement contributions, because
        doing so without transaction-level reconciliation
        could double-count investment principal.
        Investment returns and profit distributions
        are not interchangeable.
      </p>
      {stockIn.length > 0 && (
        <section style={{ marginTop: 28 }}>
          <h2>Stock brought in by investors (no bill)</h2>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr>{["Date", "Investor", "Agreement", "Place", "Entry", "Value"].map((h) => <th key={h} style={{ textAlign: "left", padding: 8, borderBottom: "1px solid #e2e8f0" }}>{h}</th>)}</tr></thead>
            <tbody>
              {stockIn.map((r) => (
                <tr key={String(r.entry_no)}>
                  {[r.d, r.full_name, r.agreement_no ?? "—", r.location_name, r.entry_no].map((v, k) => <td key={k} style={{ padding: 8, borderBottom: "1px solid #e2e8f0" }}>{String(v)}</td>)}
                  <td style={{ padding: 8, borderBottom: "1px solid #e2e8f0", textAlign: "right" }}>₹{inr(Number(r.total))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}

export default function InvestmentAccountsPage({ searchParams }: { searchParams: Promise<{ linked?: string; error?: string }> }) {
  return (
    <Suspense fallback={
      <p>Loading investment balances...</p>
    }>
      <InvestmentAccountsContent searchParams={searchParams} />
    </Suspense>
  );
}
