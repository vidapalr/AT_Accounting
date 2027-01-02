import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

import { loadAccountFlow } from "@/lib/reports/account-flow";
import { getAccountPositions } from "@/lib/reports/report-data";
import { todayInIndia } from "@/lib/reports/money";
import { compareCashFlow, traceCashDocs, type CashTieRow, type TracedDoc } from "@/lib/reports/cash-compare";

export type { CashTieRow, TracedDoc };
/**
 * Author: Ravi Shanker Vidapalapati
 * Change (31 Dec 2026, phase 1 financial integrity; owner 31 Dec 18:02 "accounts not matching, I don't know where
 * and how to fix them"): the comparison is traced record by record.
 * Before: Records (the Account Balances page) were compared with the books as two totals, and the books' kinds of
 * money the page does not list (cash taken to the bank, owner money, refunds, funding, corrections) were only named
 * underneath. So an account showed a "difference" even when every rupee was explained, and an unexplained part could
 * not be found. Now: the books are read entry by entry, each correction is counted with the record it corrected,
 * kinds the page does not list are set aside (shown as "The books also have"), and each record the page lists is
 * matched with its own entry in the books. "difference" is only what is left unexplained, and `docs` lists the
 * records whose amounts differ (or are on one side only), so each can be opened and fixed.
 */
export type CashTieRowWithWhy = CashTieRow & {
  /** Records minus books before setting aside what the page does not list (the old figure). */
  rawDifference: bigint;
  why: Array<{ label: string; amount: bigint }>;
  docs: TracedDoc[];
};

// Ledger kinds whose records the Account Balances page lists, and the record each points at.
const LISTED: Record<string, string> = {
  SALES_RECEIPT: "SALE", PURCHASE_PAYMENT: "PURCHASE", EXPENSE_PAYMENT: "EXPENSE",
  STAFF_ADVANCE: "ADV", FIXED_ASSET: "FA", ASSET_DISPOSAL: "FAS",
};
// The others, in plain words (any kind not named here is shown by its own name).
const NOT_LISTED: Record<string, string> = {
  SALES_REFUND: "Money refunded to customers",
  SUPPLIER_REFUND: "Money received back from suppliers",
  OWNER_MONEY: "Owner money put in or taken out",
  CASH_TAKEN: "Cash taken away at a closing",
  CASH_DEPOSIT: "Cash deposited to the bank (or drawn)",
  CHANGE_SETTLEMENT: "Change given another way (UPI)",
  FUNDING_RECEIPT: "Funding received",
  GST_PAYMENT: "GST paid to the government",
  TAX_CHALLAN: "Tax paid (challans)",
  CHIT_RECEIPT: "Chit payments received", // 1 Jan 2027, migration 159
  CHIT_LIFT: "Chit paid to the lifter",
  CHIT_HOLDER_PAYMENT: "Chit money transferred to the chit holder", // 2 Jan 2027, migration 161
  CHIT_REFUND: "Chit money returned to a member", // 2 Jan 2027, migration 162
  CUSTOMER_CREDIT_IN: "Customer advances received",
  CUSTOMER_CREDIT_REFUND: "Customer advances refunded",
  DEPOSIT_PAID: "Deposits paid",
  DEPOSIT_REFUND: "Deposits refunded",
  SALARY_PAYMENT: "Salaries paid",
  AUDITOR_ADJUSTMENT: "Auditor adjustments",
};

/** For each business bank and cash account: do the records and the books show the same money movement? */
export async function getCashTieOut(db: Pool, businessId: number): Promise<CashTieRowWithWhy[]> {
  const [flow, positions] = await Promise.all([
    loadAccountFlow(db, businessId),
    getAccountPositions(db, businessId, todayInIndia()),
  ]);
  const books = new Map<string, bigint>();
  for (const b of positions.banks) books.set(`BANK:${b.id}`, b.trading);
  for (const c of positions.cash) books.set(`CASH:${c.id}`, c.trading);
  const records = flow.accountSummaries
    .filter((a) => a.category === "GROUP_BANK" || a.category === "CASH")
    .map((a) => ({ key: a.key, name: a.name, net: a.net }));
  const rows = compareCashFlow(records, books);

  const glByKey = new Map<string, number>();
  const [bk] = await db.execute<RowDataPacket[]>(
    "SELECT id, gl_account_id FROM acct_bank_accounts WHERE legal_business_id = ? AND gl_account_id IS NOT NULL", [businessId]);
  const [ca] = await db.execute<RowDataPacket[]>(
    "SELECT id, gl_account_id FROM acct_cash_accounts WHERE legal_business_id = ? AND gl_account_id IS NOT NULL", [businessId]);
  for (const b of bk) glByKey.set(`BANK:${b.id}`, Number(b.gl_account_id));
  for (const c of ca) glByKey.set(`CASH:${c.id}`, Number(c.gl_account_id));
  const glIds = [...new Set(glByKey.values())];

  // Book entries per account and record: a correction (reversal) is counted with the record it reversed; the
  // opening balance is left out (as in the books figure above).
  const entries = new Map<number, Array<{ type: string; id: number; paise: bigint }>>();
  if (glIds.length > 0) {
    const [lines] = await db.execute<RowDataPacket[]>(
      `SELECT l.account_id AS a, COALESCE(o.source_type, j.source_type) AS t, COALESCE(o.source_id, j.source_id) AS s,
              CAST(ROUND(SUM(l.debit - l.credit) * 100) AS SIGNED) AS v
         FROM acct_journal_lines l
         JOIN acct_journal_entries j ON j.id = l.journal_entry_id AND j.legal_business_id = l.legal_business_id
         LEFT JOIN acct_journal_reversals r ON r.reversal_journal_id = j.id AND r.legal_business_id = j.legal_business_id
         LEFT JOIN acct_journal_entries o ON o.id = r.original_journal_id AND o.legal_business_id = r.legal_business_id
        WHERE l.legal_business_id = ? AND j.status = 'POSTED' AND j.source_type <> 'OPENING_BALANCE'
          AND l.account_id IN (${glIds.map(() => "?").join(",")})
        GROUP BY l.account_id, COALESCE(o.source_type, j.source_type), COALESCE(o.source_id, j.source_id)`,
      [businessId, ...glIds]);
    for (const r of lines) {
      const list = entries.get(Number(r.a)) ?? [];
      list.push({ type: String(r.t), id: Number(r.s), paise: BigInt(r.v) });
      entries.set(Number(r.a), list);
    }
  }

  return rows.map((r) => {
    const gl = glByKey.get(r.key);
    const mine = flow.movements.filter((m) => m.accountKey === r.key)
      .map((m) => ({ key: m.key, label: `${m.purpose} ${m.reference}`.trim(), paise: m.credit - m.debit }));
    const traced = traceCashDocs(mine, gl === undefined ? [] : entries.get(gl) ?? [], LISTED, NOT_LISTED);
    // What the books have beyond the traced entries (for example an entry with no record behind it in a kind the
    // page lists is already in docs; anything the line read could not see shows here as not traced).
    const tracedBooks = traced.docs.reduce((a, d) => a + d.books, 0n) + traced.why.reduce((a, w) => a + w.amount, 0n)
      + traced.matchedBooks;
    const untraced = r.booksNet - tracedBooks;
    const docs = untraced === 0n ? traced.docs : [...traced.docs, { key: "UNTRACED", label: "Books entries not traced to a record", records: 0n, books: untraced }];
    const difference = docs.reduce((a, d) => a + d.records - d.books, 0n);
    return { ...r, rawDifference: r.difference, difference, why: traced.why, docs };
  });
}
