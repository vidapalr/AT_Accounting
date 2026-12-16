import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canRedoCashClosing } from "@/lib/access";
import { scopeSql } from "@/lib/scope";
import { todayInIndia } from "@/lib/format";
import { inr } from "@/lib/reports/money";
import { cell, box, field, muted, bigButton } from "@/lib/ui/styles";
import { EmptyState, Field, Notice, PageHeader, Section } from "@/components/ui";
import { cashInDrawer } from "@/lib/cash-deposit";
import { cancelCashDepositAction, depositCashAction } from "@/lib/cash-deposit-actions";

type Row = RowDataPacket & Record<string, string | number | null>;
type Props = { searchParams: Promise<{ account?: string; saved?: string; error?: string }> };
const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };

/**
 * Money > Deposit cash to bank (owner, 12 Dec 2026): cash taken from a drawer to a group bank account at any
 * time, not only at the closing. Works on a phone: one short form, big button.
 */
async function Content({ searchParams }: Props) {
  const user = await requireAccess("cash_closing");
  const businessId = user.legal_business_id;
  const q = await searchParams;
  const today = todayInIndia();
  const scope = scopeSql(user, "division_id", "branch_id");
  const [drawers] = await db.execute<Row[]>(
    `SELECT id, cash_name FROM acct_cash_accounts WHERE legal_business_id = ? AND status = 'ACTIVE'${scope.sql} ORDER BY cash_name`,
    [businessId, ...scope.params]
  );
  const accountId = drawers.some((d) => String(d.id) === q.account) ? Number(q.account) : Number(drawers[0]?.id ?? 0);
  const [banks] = await db.execute<Row[]>(
    `SELECT id, bank_name, account_label, account_number_last4 FROM acct_bank_accounts
      WHERE legal_business_id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE' ORDER BY bank_name, account_label`,
    [businessId]
  );
  let ready = true;
  let deposits: Row[] = [];
  try {
    [deposits] = await db.execute<Row[]>(
      `SELECT d.id, d.deposit_no, DATE_FORMAT(d.deposit_date, '%Y-%m-%d') AS dd, d.amount, d.reference, d.note, d.status, d.cancel_reason,
              c.cash_name, b.bank_name, b.account_number_last4, u.full_name
         FROM acct_cash_deposits d
         JOIN acct_cash_accounts c ON c.id = d.cash_account_id AND c.legal_business_id = d.legal_business_id
         JOIN acct_bank_accounts b ON b.id = d.bank_account_id AND b.legal_business_id = d.legal_business_id
         LEFT JOIN acct_app_users u ON u.id = d.created_by
        WHERE d.legal_business_id = ?${scopeSql(user, "c.division_id", "c.branch_id").sql}
        ORDER BY d.deposit_date DESC, d.id DESC LIMIT 60`,
      [businessId, ...scopeSql(user, "c.division_id", "c.branch_id").params]
    );
  } catch (e) {
    if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e;
    ready = false;
  }
  const have = accountId ? await cashInDrawer(db, businessId, accountId, today) : null;
  const canCancel = canRedoCashClosing(user.role);

  return (
    <main style={{ maxWidth: 900 }}>
      <PageHeader
        title="Deposit cash to bank"
        intro="Took cash from the drawer to the bank? Enter it here when you deposit it. The drawer then expects that much less at closing, and it goes into the books by itself."
      />
      {q.saved && <Notice tone="ok">{q.saved}</Notice>}
      {q.error && <Notice tone="error">Not done: {q.error}</Notice>}
      {!ready && <Notice tone="warn">Run database file 131_cash_deposits.sql in phpMyAdmin first.</Notice>}

      {drawers.length === 0 ? (
        <EmptyState>No cash drawer you can use.</EmptyState>
      ) : (
        <form action={depositCashAction} style={{ ...box, display: "grid", gap: 14, maxWidth: 520 }}>
          <input type="hidden" name="submit_token" value={randomUUID()} />{/* 1.70: one-time reference, a new one each time the page is shown */}
          <Field label="From cash drawer">
            <select name="cash_account_id" defaultValue={String(accountId)} style={field}>
              {drawers.map((d) => <option key={String(d.id)} value={String(d.id)}>{String(d.cash_name)}</option>)}
            </select>
          </Field>
          {have !== null && <p style={{ ...muted, margin: 0 }}>Should be in this drawer now: <strong>{inr(have)}</strong></p>}
          <Field label="To bank account">
            <select name="bank_account_id" required defaultValue={banks.length === 1 ? String(banks[0].id) : ""} style={field}>
              <option value="" disabled>Choose the bank</option>
              {banks.map((b) => <option key={String(b.id)} value={String(b.id)}>{String(b.bank_name)}{b.account_label ? ` ${b.account_label}` : ""}{b.account_number_last4 ? ` ••${b.account_number_last4}` : ""}</option>)}
            </select>
          </Field>
          <Field label="Amount (₹)"><input name="amount" inputMode="decimal" required placeholder="e.g. 100000" style={field} /></Field>
          <Field label="Day"><input type="date" name="deposit_date" required defaultValue={today} max={today} style={field} /></Field>
          <Field label="Deposit slip or UTR number (optional)"><input name="reference" maxLength={120} style={field} /></Field>
          <Field label="Note (optional)"><input name="note" maxLength={300} style={field} /></Field>
          <button type="submit" className="btn-link btn-link-primary" style={bigButton} disabled={!ready || banks.length === 0}>Save the deposit</button>
          <p style={{ ...muted, margin: 0 }}>Deposited at the end of the day instead? You can also enter it at <Link href="/accounting/cash-closing">Close the day</Link> under &ldquo;Cash taken away&rdquo;. Enter it in one place only.</p>
        </form>
      )}

      <Section title="Deposits">
        {deposits.length === 0 ? (
          <EmptyState>No deposits yet.</EmptyState>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 720 }}>
              <thead><tr><th style={cell}>Day</th><th style={cell}>No.</th><th style={cell}>Drawer</th><th style={cell}>Bank</th><th style={right}>Amount</th><th style={cell}>Slip / UTR</th><th style={cell}>By</th><th style={cell}></th></tr></thead>
              <tbody>
                {deposits.map((d) => (
                  <tr key={String(d.id)} style={{ opacity: d.status === "CANCELLED" ? 0.55 : 1 }}>
                    <td style={cell}>{String(d.dd)}</td>
                    <td style={cell}>{String(d.deposit_no)}</td>
                    <td style={cell}>{String(d.cash_name)}</td>
                    <td style={cell}>{String(d.bank_name)}{d.account_number_last4 ? ` ••${d.account_number_last4}` : ""}</td>
                    <td style={right}>{inr(BigInt(Math.round(Number(d.amount) * 100)))}</td>
                    <td style={cell}>{String(d.reference ?? "")}</td>
                    <td style={cell}>{String(d.full_name ?? "")}</td>
                    <td style={cell}>
                      {d.status === "CANCELLED" ? (
                        <span style={muted}>Cancelled: {String(d.cancel_reason ?? "")}</span>
                      ) : canCancel ? (
                        <form action={cancelCashDepositAction} style={{ display: "flex", gap: 6 }}>
                          <input type="hidden" name="deposit_id" value={String(d.id)} />
                          <input name="reason" required minLength={3} maxLength={300} placeholder="Why cancel" aria-label={`Why cancel ${d.deposit_no}`} style={{ ...field, width: 140 }} />
                          <button type="submit" className="btn-link">Cancel</button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </main>
  );
}

export default function CashDepositPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
