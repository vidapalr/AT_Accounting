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

