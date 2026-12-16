/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61, "Books integrity check"): reads, for ONE company, everything the integrity
 * rules need (integrity-rules.ts) and returns the report. Read-only. Every query is limited to the company.
 *
 * Failure handling (owner's standards, 16 Dec 2026): any query that fails throws; nothing is ever read as "none" or
 * zero, so a check that could not be made is never shown as passed. The record-by-record comparison (waiting,
 * changed after posting, cancelled after posting) is the existing getSyncStatus(), reused, not rewritten.
 */
import type { RowDataPacket } from "mysql2/promise";

import { parseMoney } from "./posting-rules.ts";
import { isMissingColumn, isMissingTable } from "../db-errors.ts";
import { getSyncStatus, type SyncStatus } from "./sync-status.ts";
import type { Queryable } from "./source-events.ts";
import { checkBooks, type IntegrityReport, type EntryRow, type MirrorProblem, type DraftRow, type CounterRow, type AccountTotal, type WaitingRow } from "./integrity-rules.ts";

type Row = RowDataPacket & Record<string, unknown>;
const q = async (c: Queryable, sql: string, v: unknown[]): Promise<Row[]> =>
  ((await (c as { query: (s: string, v: unknown[]) => Promise<[Row[], unknown]> }).query(sql, v))[0]);
/** Decimal text from the database to paise; a negative amount keeps its sign (a bad line must still be counted). */
const paise = (v: unknown): bigint => {
  const s = String(v ?? "0");
  return s.startsWith("-") ? -parseMoney(s.slice(1)) : parseMoney(s);
};
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export type BooksIntegrity = IntegrityReport & { sync: SyncStatus };

export async function getBooksIntegrity(conn: Queryable, businessId: number, today: string): Promise<BooksIntegrity> {
  // Every posted entry with its totals, line problems, year and month.
  const entryRows = await q(conn,
    `SELECT j.id, j.journal_no, DATE_FORMAT(j.entry_date, '%Y-%m-%d') AS d, j.source_type, j.source_id,
            COUNT(l.id) AS line_count,
            CAST(COALESCE(SUM(l.debit), 0) AS CHAR) AS deb, CAST(COALESCE(SUM(l.credit), 0) AS CHAR) AS cred,
            COALESCE(SUM(l.debit < 0 OR l.credit < 0 OR (l.debit > 0 AND l.credit > 0) OR (l.debit = 0 AND l.credit = 0)), 0) AS bad,
            COALESCE(SUM(l.id IS NOT NULL AND (a.id IS NULL OR a.is_posting_account = 0)), 0) AS heading,
            DATE_FORMAT(y.starts_on, '%Y-%m-%d') AS ys, DATE_FORMAT(y.ends_on, '%Y-%m-%d') AS ye,
            DATE_FORMAT(p.start_date, '%Y-%m-%d') AS ps, DATE_FORMAT(p.end_date, '%Y-%m-%d') AS pe,
            EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id) AS reversed
       FROM acct_journal_entries j
       LEFT JOIN acct_journal_lines l ON l.journal_entry_id = j.id AND l.legal_business_id = j.legal_business_id
       LEFT JOIN acct_chart_of_accounts a ON a.id = l.account_id AND a.legal_business_id = l.legal_business_id
       LEFT JOIN acct_financial_years y ON y.id = j.financial_year_id AND y.legal_business_id = j.legal_business_id
       LEFT JOIN acct_accounting_periods p ON p.id = j.accounting_period_id AND p.legal_business_id = j.legal_business_id
      WHERE j.legal_business_id = ? AND j.status = 'POSTED'
      GROUP BY j.id ORDER BY j.id`, [businessId]);
  const entries: EntryRow[] = entryRows.map((r) => ({
    id: Number(r.id), journalNo: String(r.journal_no), entryDate: String(r.d),
    sourceType: str(r.source_type), sourceId: r.source_id === null ? null : Number(r.source_id),
    lines: Number(r.line_count), debitPaise: paise(r.deb), creditPaise: paise(r.cred),
    badLines: Number(r.bad), closedAccountLines: Number(r.heading),
    yearStart: str(r.ys), yearEnd: str(r.ye), periodStart: str(r.ps), periodEnd: str(r.pe), reversed: Number(r.reversed) === 1,
  }));

  // Reversals that are not the exact mirror: a different date, a reversal not posted, or any account / division /
  // branch where the two entries do not add up to zero.
  const mirrorRows = await q(conn,
    `SELECT o.journal_no AS o_no, v.journal_no AS v_no, 'date' AS why
       FROM acct_journal_reversals r
       JOIN acct_journal_entries o ON o.id = r.original_journal_id AND o.legal_business_id = r.legal_business_id
       JOIN acct_journal_entries v ON v.id = r.reversal_journal_id AND v.legal_business_id = r.legal_business_id
      WHERE r.legal_business_id = ? AND (o.entry_date <> v.entry_date)
     UNION
     SELECT o.journal_no, v.journal_no, 'amounts'
       FROM acct_journal_reversals r
       JOIN acct_journal_entries o ON o.id = r.original_journal_id AND o.legal_business_id = r.legal_business_id
       JOIN acct_journal_entries v ON v.id = r.reversal_journal_id AND v.legal_business_id = r.legal_business_id
      WHERE r.legal_business_id = ? AND v.status <> 'POSTED'
     UNION
     SELECT o.journal_no, v.journal_no, 'amounts'
       FROM (SELECT r.id FROM acct_journal_reversals r
               JOIN acct_journal_lines l ON l.legal_business_id = r.legal_business_id
                AND l.journal_entry_id IN (r.original_journal_id, r.reversal_journal_id)
              WHERE r.legal_business_id = ?
              GROUP BY r.id, l.account_id, l.division_id, l.branch_id
             HAVING SUM(l.debit - l.credit) <> 0) bad
       JOIN acct_journal_reversals r ON r.id = bad.id
       JOIN acct_journal_entries o ON o.id = r.original_journal_id AND o.legal_business_id = r.legal_business_id
       JOIN acct_journal_entries v ON v.id = r.reversal_journal_id AND v.legal_business_id = r.legal_business_id`,
    [businessId, businessId, businessId]);
  const mirrors: MirrorProblem[] = mirrorRows.map((r) => ({ originalNo: String(r.o_no), reversalNo: String(r.v_no), why: r.why === "date" ? "date" : "amounts" }));

  const draftRows = await q(conn,
    `SELECT id, journal_no, DATE_FORMAT(entry_date, '%Y-%m-%d') AS d, description,
            TIMESTAMPDIFF(HOUR, created_at, CURRENT_TIMESTAMP) AS age
       FROM acct_journal_entries WHERE legal_business_id = ? AND status = 'DRAFT' ORDER BY id`, [businessId]);
  const drafts: DraftRow[] = draftRows.map((r) => ({ id: Number(r.id), draftNo: String(r.journal_no), entryDate: String(r.d), ageHours: Number(r.age), description: String(r.description) }));

  // The year's counter against the highest posted number of that year (numbers end in six digits).
  const counterRows = await q(conn,
    `SELECT y.label, s.last_number,
            (SELECT MAX(CAST(SUBSTRING_INDEX(j.journal_no, '-', -1) AS UNSIGNED)) FROM acct_journal_entries j
              WHERE j.legal_business_id = s.legal_business_id AND j.financial_year_id = s.financial_year_id
                AND j.status = 'POSTED' AND j.journal_no REGEXP '-[0-9]{6}$') AS highest
       FROM acct_journal_post_sequences s
       JOIN acct_financial_years y ON y.id = s.financial_year_id AND y.legal_business_id = s.legal_business_id
      WHERE s.legal_business_id = ?`, [businessId]);
  const counters: CounterRow[] = counterRows.map((r) => ({ yearLabel: String(r.label), counter: Number(r.last_number), highest: r.highest === null ? 0 : Number(r.highest) }));

  // Account totals of every posted entry (a reversed entry and its reversal both count, and cancel each other).
  const totalRows = await q(conn,
    `SELECT a.account_code, CAST(SUM(l.debit) AS CHAR) AS deb, CAST(SUM(l.credit) AS CHAR) AS cred
       FROM acct_journal_lines l
       JOIN acct_journal_entries j ON j.id = l.journal_entry_id AND j.legal_business_id = l.legal_business_id
       LEFT JOIN acct_chart_of_accounts a ON a.id = l.account_id AND a.legal_business_id = l.legal_business_id
      WHERE l.legal_business_id = ? AND j.status = 'POSTED'
      GROUP BY a.account_code`, [businessId]);
  const totals: AccountTotal[] = totalRows.map((r) => ({
    // A line whose account is missing is counted under "?" (an asset-side unknown), never dropped.
    accountCode: r.account_code === null ? "?" : String(r.account_code), debit: paise(r.deb), credit: paise(r.cred),
  }));

  // Records waiting to be posted (the existing comparison), and which of them were reversed by hand.
  const sync = await getSyncStatus(conn, businessId);
  const handRows = await q(conn,
    `SELECT DISTINCT o.source_type, o.source_id
       FROM acct_journal_reversals r
       JOIN acct_journal_entries o ON o.id = r.original_journal_id AND o.legal_business_id = r.legal_business_id
      WHERE r.legal_business_id = ? AND o.source_type IS NOT NULL AND r.reversal_reason NOT LIKE 'Edited:%'`, [businessId]);
  const byHand = new Set(handRows.map((r) => `${r.source_type}#${r.source_id}`));
  const waiting: WaitingRow[] = sync.pending.map((d) => ({
    sourceType: d.sourceType, sourceId: d.sourceId, description: d.description, entryDate: d.entryDate,
    reversedByHand: byHand.has(`${d.sourceType}#${d.sourceId}`),
  }));

  /*
   * Income tax payments with no "paid from" (tracker 1.61 part C). No tax table yet (089 not run): none. Column not
   * there yet (137 not run): every active payment is "not recorded". Any other failure stops the check.
   */
  let taxRows: Row[] = [];
  const taxSql = (where: string) =>
    `SELECT c.id, DATE_FORMAT(c.paid_on, '%Y-%m-%d') AS d, CAST(c.amount AS CHAR) AS amt,
            (SELECT o.entry_no FROM acct_owner_money o WHERE o.legal_business_id = c.legal_business_id AND o.direction = 'OUT'
                AND o.entry_date = c.paid_on AND o.amount = c.amount ORDER BY o.id LIMIT 1) AS owner_entry
       FROM acct_tax_challans c WHERE c.legal_business_id = ? AND c.status = 'ACTIVE' ${where} ORDER BY c.paid_on, c.id`;
  try {
    taxRows = await q(conn, taxSql("AND c.paid_from IS NULL"), [businessId]);
  } catch (e) {
    if (isMissingTable(e)) taxRows = [];
    else if (isMissingColumn(e)) taxRows = await q(conn, taxSql(""), [businessId]);
    else throw e;
  }
  const taxUnrecorded = taxRows.map((r) => ({ id: Number(r.id), paidOn: String(r.d), amountPaise: paise(r.amt), ownerMoneyEntry: str(r.owner_entry) }));

  const stale = sync.stale.map((x) => ({ journalNo: x.journalNo, sourceType: x.sourceType, sourceId: x.sourceId, changed: x.changed }));
  return { ...checkBooks({ today, entries, mirrors, drafts, counters, totals, waiting, stale, problems: sync.problems, taxUnrecorded }), sync };
}
