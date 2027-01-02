/**
 * Author: Ravi Shanker Vidapalapati
 * Created (19 Dec 2026, tracker 1.74): reads the books lines for "money held by the group" (rules in held-by-place.ts).
 * The group's own money accounts are the books accounts of its business bank accounts and of its cash drawers (an
 * investor's own bank is never one). Every posted entry dated up to the date, reversals included, as the books show it.
 * Change (20 Dec 2026, review D25-08): before, an entry that was reversed was left out on every date, even dates
 * before its reversal, so a past date's figure changed after a later correction. Now: the entry counts up to its
 * reversal's date and the reversal (an entry of its own) takes it off from then on. Also counts records not yet in the books, so the screen can say the figure is not complete.
 */
import "server-only";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import type { HeldLine } from "@/lib/held-by-place";

type Row = RowDataPacket & Record<string, string | number | null>;
const paise = (v: unknown): bigint => {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(v ?? "0"));
  if (!m) throw new Error(`Unreadable amount in the books: ${String(v)}`); // never taken as zero
  const p = BigInt(m[2]) * 100n + BigInt((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -p : p;
};

export async function loadHeldLines(businessId: number, to: string, q: Pick<typeof db, "execute"> = db): Promise<HeldLine[]> {
  const [rows] = await q.execute<Row[]>(
    // A reversal carries the kind of the entry it reverses, so it takes the amount off the same column.
    `SELECT l.division_id, l.branch_id, COALESCE(o.source_type, j.source_type) AS source_type, (o.id IS NOT NULL) AS is_reversal,
            CAST(SUM(l.debit) AS CHAR) AS debit, CAST(SUM(l.credit) AS CHAR) AS credit
       FROM acct_journal_lines l
       JOIN acct_journal_entries j ON j.id = l.journal_entry_id AND j.legal_business_id = l.legal_business_id
       LEFT JOIN acct_journal_reversals r ON r.reversal_journal_id = j.id AND r.legal_business_id = j.legal_business_id
       LEFT JOIN acct_journal_entries o ON o.id = r.original_journal_id AND o.legal_business_id = r.legal_business_id
      WHERE l.legal_business_id = ? AND j.status = 'POSTED' AND j.entry_date <= ?
        AND l.account_id IN (
          SELECT gl_account_id FROM acct_bank_accounts WHERE legal_business_id = ? AND ownership_type <> 'INVESTOR' AND gl_account_id IS NOT NULL
          UNION
          SELECT gl_account_id FROM acct_cash_accounts WHERE legal_business_id = ? AND gl_account_id IS NOT NULL)
      GROUP BY l.division_id, l.branch_id, COALESCE(o.source_type, j.source_type), (o.id IS NOT NULL)`,
    [businessId, to, businessId, businessId]
  );
  return rows.map((r) => ({
    divisionId: r.division_id === null ? null : Number(r.division_id),
    branchId: r.branch_id === null ? null : Number(r.branch_id),
    sourceType: r.source_type === null ? null : String(r.source_type),
    reversal: Number(r.is_reversal) === 1,
    debit: paise(r.debit), credit: paise(r.credit),
  }));
}


/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 13:31): the books lines of each of the group's own bank accounts and cash drawers, by
 * division, dated up to `to` (posted entries; a reversal is an entry of its own and takes its amount off from its
 * date). Rules in bank-by-division.ts. An unreadable amount stops the page (never taken as zero).
 * Change (2 Jan 2027, owner 17:15 "the pages are not loading"): Before: the bank and drawer names were joined in one
 * SQL UNION; the live database keeps those two tables in different text collations, and MariaDB refuses such a UNION
 * ("Illegal mix of collations"), so the division dashboard and Bank balance by division failed on live. Now: the names
 * are read in two separate queries and joined here; the lines are read by books account id only (numbers, no text).
 * A books account used by both a bank and a drawer is still counted once.
 */
export async function loadBankByDivision(businessId: number, to: string, q: Pick<typeof db, "execute"> = db) {
  const [banks] = await q.execute<Row[]>(
    `SELECT gl_account_id AS id, bank_name, account_number_last4, account_label
       FROM acct_bank_accounts WHERE legal_business_id = ? AND ownership_type <> 'INVESTOR' AND gl_account_id IS NOT NULL ORDER BY id`,
    [businessId]
  );
  const [drawers] = await q.execute<Row[]>(
    `SELECT gl_account_id AS id, cash_name FROM acct_cash_accounts WHERE legal_business_id = ? AND gl_account_id IS NOT NULL ORDER BY id`,
    [businessId]
  );
  const names = new Map<number, string>();
  for (const b of banks) {
    const name = `${String(b.bank_name ?? "").trim()} ${b.account_number_last4 ? `…${String(b.account_number_last4)}` : String(b.account_label ?? "")}`.trim();
    if (!names.has(Number(b.id))) names.set(Number(b.id), name);
  }
  for (const d of drawers) if (!names.has(Number(d.id))) names.set(Number(d.id), `Cash: ${String(d.cash_name ?? "").trim()}`);
  const ids = [...names.keys()];
  const [dv] = await q.execute<Row[]>(`SELECT id, name FROM acct_divisions WHERE legal_business_id = ?`, [businessId]);
  const divisionNames = new Map(dv.map((d) => [Number(d.id), String(d.name)]));
  if (ids.length === 0) return { lines: [], divisionNames };
  const [rows] = await q.execute<Row[]>(
    `SELECT l.account_id, l.division_id, CAST(SUM(l.debit) AS CHAR) AS debit, CAST(SUM(l.credit) AS CHAR) AS credit
       FROM acct_journal_lines l
       JOIN acct_journal_entries j ON j.id = l.journal_entry_id AND j.legal_business_id = l.legal_business_id
      WHERE l.legal_business_id = ? AND j.status = 'POSTED' AND j.entry_date <= ?
        AND l.account_id IN (${ids.map(() => "?").join(", ")})
      GROUP BY l.account_id, l.division_id`,
    [businessId, to, ...ids]
  );
  return {
    lines: rows.map((r) => ({
      accountId: Number(r.account_id), accountName: names.get(Number(r.account_id)) ?? `Account ${String(r.account_id)}`,
      divisionId: r.division_id === null ? null : Number(r.division_id), debit: paise(r.debit), credit: paise(r.credit),
    })),
    divisionNames,
  };
}
