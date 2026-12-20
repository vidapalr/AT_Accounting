/**
 * Author: Ravi Shanker Vidapalapati
 * Created (19 Dec 2026, tracker 1.74): reads the books lines for "money held by the group" (rules in held-by-place.ts).
 * The group's own money accounts are the books accounts of its business bank accounts and of its cash drawers (an
 * investor's own bank is never one). Posted entries up to the date; an entry that was reversed, and the reversal
 * itself, are left out. Also counts records not yet in the books, so the screen can say the figure is not complete.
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
    `SELECT l.division_id, l.branch_id, j.source_type, CAST(SUM(l.debit) AS CHAR) AS debit, CAST(SUM(l.credit) AS CHAR) AS credit
       FROM acct_journal_lines l
       JOIN acct_journal_entries j ON j.id = l.journal_entry_id AND j.legal_business_id = l.legal_business_id
      WHERE l.legal_business_id = ? AND j.status = 'POSTED' AND j.entry_date <= ?
        AND (j.source_type IS NULL OR j.source_type <> 'JOURNAL_REVERSAL')
        AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id)
        AND l.account_id IN (
          SELECT gl_account_id FROM acct_bank_accounts WHERE legal_business_id = ? AND ownership_type <> 'INVESTOR' AND gl_account_id IS NOT NULL
          UNION
          SELECT gl_account_id FROM acct_cash_accounts WHERE legal_business_id = ? AND gl_account_id IS NOT NULL)
      GROUP BY l.division_id, l.branch_id, j.source_type`,
    [businessId, to, businessId, businessId]
  );
  return rows.map((r) => ({
    divisionId: r.division_id === null ? null : Number(r.division_id),
    branchId: r.branch_id === null ? null : Number(r.branch_id),
    sourceType: r.source_type === null ? null : String(r.source_type),
    debit: paise(r.debit), credit: paise(r.credit),
  }));
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (20 Dec 2026, tracker 1.74 part 2): stock sent to and from each branch, at cost, up to the date (stock moves
 * between shops and the warehouse). Read from the stock movements of transfers (TRANSFER_IN at the receiving shop,
 * TRANSFER_OUT at the sending one), placed by the shop's own branch. An unreadable cost stops the page (never taken as
 * zero).
 */
export async function loadStockFlows(businessId: number, to: string, q: Pick<typeof db, "execute"> = db): Promise<Map<number, { inCost: bigint; outCost: bigint }>> {
  const [rows] = await q.execute<Row[]>(
    `SELECT loc.branch_id,
            CAST(COALESCE(SUM(CASE WHEN m.movement_type = 'TRANSFER_IN' THEN ABS(m.total_cost) ELSE 0 END), 0) AS CHAR) AS in_cost,
            CAST(COALESCE(SUM(CASE WHEN m.movement_type = 'TRANSFER_OUT' THEN ABS(m.total_cost) ELSE 0 END), 0) AS CHAR) AS out_cost
       FROM acct_stock_movements m
       JOIN acct_inventory_locations loc ON loc.id = m.location_id AND loc.legal_business_id = m.legal_business_id
      WHERE m.legal_business_id = ? AND m.movement_date <= ? AND m.movement_type IN ('TRANSFER_IN', 'TRANSFER_OUT') AND loc.branch_id IS NOT NULL
      GROUP BY loc.branch_id`,
    [businessId, to]
  );
  return new Map(rows.map((r) => [Number(r.branch_id), { inCost: paise(r.in_cost), outCost: paise(r.out_cost) }]));
}
