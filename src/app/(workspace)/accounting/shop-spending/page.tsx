import { Suspense } from "react";
import CashCounter from "@/components/accounting/CashCounter";
import { changeBanks } from "@/lib/cash-handover-data";
import { scopeSql } from "@/lib/scope";
import { shopMoneySources } from "@/lib/shop-money";
import { todayInIndia } from "@/lib/format";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { CASHIER_SPENDING_LIMIT } from "@/lib/access";
import { recordShopSpendingAction } from "@/lib/shop-spending-actions";
import { SPENDING_KINDS } from "@/lib/shop-spending-kinds";
import { randomUUID } from "node:crypto";
import SubmitButton from "@/components/SubmitButton";
import { box } from "@/lib/ui/styles";

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };
type Row = RowDataPacket & Record<string, string | number | null>;

const cell: React.CSSProperties = { padding: "10px", borderBottom: "1px solid #e2e8f0", textAlign: "left" };
const field: React.CSSProperties = { padding: "14px 12px", fontSize: 18, minWidth: 0, width: "100%" };
const inr = (v: string | number | null) =>
  `₹${Number(v ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function SpendingContent({ searchParams }: Props) {
  const user = await requireAccess("shop_spending");
  const businessId = user.legal_business_id;
  const query = await searchParams;

  const drawerScope = scopeSql(user, "division_id", "branch_id");
  const changeBankList = await changeBanks(db, businessId);
  const [drawers] = await db.execute<Row[]>(
    `SELECT id, cash_name, division_id, branch_id FROM acct_cash_accounts
     WHERE legal_business_id = ? AND status = 'ACTIVE'${drawerScope.sql} ORDER BY cash_type, cash_name`,
    [businessId, ...drawerScope.params]
  );
  // Investors' money for each place this person works in (manager, accountant, owner; not the cashier).
  const investorChoices: Array<{ value: string; label: string }> = [];
  if (user.role !== "CASHIER") {
    const places = new Map<string, { d: number; b: number | null; name: string }>();
    for (const d of drawers) {
      if (d.division_id === null) continue;
      const key = `${d.division_id}:${d.branch_id ?? ""}`;
      if (!places.has(key)) places.set(key, { d: Number(d.division_id), b: d.branch_id === null ? null : Number(d.branch_id), name: String(d.cash_name) });
    }
    for (const [key, pl] of places) {
      const money = await shopMoneySources(businessId, pl.d, pl.b, todayInIndia());
      const where = places.size > 1 ? ` (for ${pl.name.replace(/\s*cash.*$/i, "")})` : "";
      for (const i of money.investors) {
        for (const bk of i.banks) investorChoices.push({ value: `IBANK:${bk.id}:${i.partyId}@${key}`, label: `${i.name}'s bank: ${bk.label}${where}` });
        investorChoices.push({ value: `IDIRECT:${i.partyId}@${key}`, label: `${i.name} paid directly${where}` });
      }
    }
  }
  const spendScope = scopeSql(user, "e.division_id", "e.branch_id");
  const [recent] = await db.execute<Row[]>(
    `SELECT e.id, e.expense_no, e.description, e.amount,
            DATE_FORMAT(CONVERT_TZ(e.created_at, '+00:00', '+05:30'), '%d %b, %H:%i') AS at, u.full_name AS who
       FROM acct_expenses e
       JOIN acct_expense_payments p ON p.expense_id = e.id AND p.legal_business_id = e.legal_business_id
        AND p.payment_source IN ('BUSINESS_CASH','INVESTOR_BANK','INVESTOR_CASH') AND p.status = 'RECORDED'
       LEFT JOIN acct_app_users u ON u.id = e.created_by
      WHERE e.legal_business_id = ? AND e.status = 'CONFIRMED'${spendScope.sql}
        AND e.expense_date >= (CURDATE() - INTERVAL 6 DAY)
        AND EXISTS (SELECT 1 FROM acct_audit_events a WHERE a.legal_business_id = e.legal_business_id
                     AND a.action = 'SHOP_SPENDING_NOTED' AND a.subject_id = e.id)
      ORDER BY e.id DESC LIMIT 40`,
    [businessId, ...spendScope.params]
  );
  const [today] = await db.execute<Row[]>(
    `SELECT COALESCE(SUM(e.amount), 0) AS total
       FROM acct_expenses e
       JOIN acct_expense_payments p ON p.expense_id = e.id AND p.legal_business_id = e.legal_business_id
        AND p.payment_source = 'BUSINESS_CASH' AND p.status = 'RECORDED'
      WHERE e.legal_business_id = ? AND e.status = 'CONFIRMED' AND e.expense_date = CURDATE()${spendScope.sql}
        AND EXISTS (SELECT 1 FROM acct_audit_events a WHERE a.legal_business_id = e.legal_business_id
                     AND a.action = 'SHOP_SPENDING_NOTED' AND a.subject_id = e.id)`,
    [businessId, ...spendScope.params]
  );

  return (
    <main style={{ padding: 16, maxWidth: 640 }}>
      <h1>Shop spending</h1>
      <p style={{ color: "#64748b" }}>
        Paid for something for the shop? Note it here: from the shop cash (so the cash count adds up) or from an investor&apos;s money. Noted here today: <strong>{inr(today[0].total)}</strong>
      </p>
      {query.saved && <p style={{ color: "#166534", fontSize: 17 }}>{query.saved.slice(0, 300)}</p>}
      {query.error && <p style={{ color: "#b91c1c", fontSize: 17 }}>{query.error.slice(0, 300)}</p>}

      <form action={recordShopSpendingAction} style={{ ...box, display: "grid", gap: 14 }}>
        {/* Author: Ravi Shanker Vidapalapati (14 Dec 2026, tracker 1.55, review 07): one-time token per drawn form; a double tap sends the same token and is saved once. */}
        <input type="hidden" name="submit_token" value={randomUUID()} />
        <label>How much (₹)
          <input name="amount" inputMode="decimal" required placeholder="250" style={field} />
        </label>
        <label>What was it for
          <select name="kind" required defaultValue="" style={field}>
            <option value="" disabled>Choose…</option>
            {Object.entries(SPENDING_KINDS).map(([key, k]) => <option key={key} value={key}>{k.label}</option>)}
          </select>
        </label>
        <label>A few words
          <input name="note" required minLength={3} maxLength={200} placeholder="e.g. Auto for parcel to Uppal" style={field} />
        </label>
        <label>Paid to (name, if known)
          <input name="payee" maxLength={150} placeholder="e.g. auto driver, shop name" style={field} />
        </label>
        <label>Paid from
          <select name="paid_from" required defaultValue={drawers.length === 1 && investorChoices.length === 0 ? `CASH:${drawers[0].id}` : ""} style={field}>
            {(drawers.length !== 1 || investorChoices.length > 0) && <option value="" disabled>Choose…</option>}
            {drawers.map((d) => <option key={String(d.id)} value={`CASH:${d.id}`}>Shop cash: {d.cash_name}</option>)}
            {investorChoices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
        {investorChoices.length > 0 && (
          <label>How the investor paid
            <select name="payment_method" defaultValue="UPI" style={field}>
              <option value="UPI">UPI</option>
              <option value="BANK_TRANSFER">Bank transfer</option>
              <option value="CASH">Cash</option>
              <option value="CHEQUE">Cheque</option>
            </select>
          </label>
        )}
        <CashCounter direction="OUT" banks={changeBankList} amountField="amount" name="cash_notes" />
        <SubmitButton label="Note this spending" />
        {user.role === "CASHIER" && (
          <p style={{ color: "#64748b", margin: 0 }}>Up to ₹{CASHIER_SPENDING_LIMIT.toLocaleString("en-IN")} at a time. For more, ask the owner.</p>
        )}
      </form>

      <section style={box}>
        <h2>Last 7 days</h2>
        <table style={{ borderCollapse: "collapse", width: "100%" }}>
          <tbody>
            {recent.map((r) => (
              <tr key={String(r.id)}>
                <td style={cell}>{r.description}<br /><span style={{ color: "#64748b", fontSize: 13 }}>{r.at} · {r.who ?? "—"}</span></td>
                <td style={{ ...cell, textAlign: "right", whiteSpace: "nowrap" }}>{inr(r.amount)}</td>
              </tr>
            ))}
            {recent.length === 0 && <tr><td style={cell}>Nothing noted yet.</td></tr>}
          </tbody>
        </table>
      </section>
    </main>
  );
}

export default function ShopSpendingPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <SpendingContent {...props} />
    </Suspense>
  );
}
