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

import { formatMoney, parseMoney } from "./posting-rules.ts";
import { journalMatchesSource, journalSignature, type SignatureLine } from "./journal-signature.ts";
import { isMissingColumn, isMissingTable } from "../db-errors.ts";
import { getSyncStatus, type SyncStatus } from "./sync-status.ts";
import { getStockTieOut } from "./stock-tieout.ts";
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
            EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id) AS reversed,
            -- Review D16-06: a month that is named but missing, or none named and none covering the date.
            ((j.accounting_period_id IS NOT NULL AND p.id IS NULL)
              OR (j.accounting_period_id IS NULL AND NOT EXISTS (SELECT 1 FROM acct_accounting_periods pp
                   WHERE pp.legal_business_id = j.legal_business_id AND j.entry_date BETWEEN pp.start_date AND pp.end_date))) AS month_missing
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
    monthMissing: Number(r.month_missing) === 1,
  }));

  /*
   * Reversals that are not the exact mirror (review D16-06, 16 Dec 2026): line for line, each line of the entry must
   * appear in the reversal with debit and credit swapped (same account, division and branch), the same number of
   * times; the reversal must be posted; it may not be dated BEFORE its entry (a later date is allowed, as the Reverse
   * screen allows). Before: same date required, and amounts compared only in total per account and place.
   */
  const mirrorRows = await q(conn,
    `SELECT o.journal_no AS o_no, v.journal_no AS v_no, 'date' AS why
       FROM acct_journal_reversals r
       JOIN acct_journal_entries o ON o.id = r.original_journal_id AND o.legal_business_id = r.legal_business_id
       JOIN acct_journal_entries v ON v.id = r.reversal_journal_id AND v.legal_business_id = r.legal_business_id
      WHERE r.legal_business_id = ? AND v.entry_date < o.entry_date
     UNION
     SELECT o.journal_no, v.journal_no, 'not-posted'
       FROM acct_journal_reversals r
       JOIN acct_journal_entries o ON o.id = r.original_journal_id AND o.legal_business_id = r.legal_business_id
       JOIN acct_journal_entries v ON v.id = r.reversal_journal_id AND v.legal_business_id = r.legal_business_id
      WHERE r.legal_business_id = ? AND v.status <> 'POSTED'
     UNION
     SELECT o.journal_no, v.journal_no, 'lines'
       FROM (SELECT x.rid FROM (
               SELECT r.id AS rid, l.account_id, l.division_id, l.branch_id, l.debit AS d, l.credit AS c, 1 AS side
                 FROM acct_journal_reversals r JOIN acct_journal_lines l ON l.legal_business_id = r.legal_business_id AND l.journal_entry_id = r.original_journal_id
                WHERE r.legal_business_id = ?
               UNION ALL
               SELECT r.id, l.account_id, l.division_id, l.branch_id, l.credit, l.debit, -1
                 FROM acct_journal_reversals r JOIN acct_journal_lines l ON l.legal_business_id = r.legal_business_id AND l.journal_entry_id = r.reversal_journal_id
                WHERE r.legal_business_id = ?) x
             GROUP BY x.rid, x.account_id, x.division_id, x.branch_id, x.d, x.c HAVING SUM(x.side) <> 0) bad
       JOIN acct_journal_reversals r ON r.id = bad.rid
       JOIN acct_journal_entries o ON o.id = r.original_journal_id AND o.legal_business_id = r.legal_business_id
       JOIN acct_journal_entries v ON v.id = r.reversal_journal_id AND v.legal_business_id = r.legal_business_id`,
    [businessId, businessId, businessId, businessId]);
  const mirrors: MirrorProblem[] = mirrorRows.map((r) => ({ originalNo: String(r.o_no), reversalNo: String(r.v_no), why: r.why === "date" ? "date" : r.why === "not-posted" ? "not-posted" : "lines" }));

  const draftRows = await q(conn,
    `SELECT j.id, j.journal_no, DATE_FORMAT(j.entry_date, '%Y-%m-%d') AS d, j.description, j.source_type,
            TIMESTAMPDIFF(MINUTE, j.created_at, CURRENT_TIMESTAMP) AS age,
            (SELECT p.status FROM acct_accounting_periods p WHERE p.legal_business_id = j.legal_business_id
              AND j.entry_date BETWEEN p.start_date AND p.end_date ORDER BY p.id LIMIT 1) AS period_status
       FROM acct_journal_entries j WHERE j.legal_business_id = ? AND j.status = 'DRAFT' ORDER BY j.id`, [businessId]);
  const drafts: DraftRow[] = draftRows.map((r) => ({
    id: Number(r.id), draftNo: String(r.journal_no), entryDate: String(r.d), ageMinutes: Number(r.age), description: String(r.description),
    system: r.source_type !== null, periodOpen: String(r.period_status ?? "") === "OPEN",
  }));

  // The year's counter against the highest posted number of that year (numbers end in six digits).
  const counterRows = await q(conn,
    /*
     * Change (16 Dec 2026, tracker 1.61 review D16c), Ravi Shanker Vidapalapati: starts from the YEARS (those with a
     * counter or with posted entries), then looks for the counter. Before: it started from the counters, so a year
     * whose counter row was missing was left out of the check. Now that year is reported (never renumbered).
     */
    `SELECT y.label, s.last_number, s.financial_year_id IS NULL AS no_counter
       FROM acct_financial_years y
       LEFT JOIN acct_journal_post_sequences s ON s.financial_year_id = y.id AND s.legal_business_id = y.legal_business_id
      WHERE y.legal_business_id = ?
        AND (s.financial_year_id IS NOT NULL OR EXISTS (SELECT 1 FROM acct_journal_entries j WHERE j.legal_business_id = y.legal_business_id AND j.financial_year_id = y.id AND j.status = 'POSTED'))`, [businessId]);
  /*
   * Every posted number per year (review D16-06; D16b, 16 Dec 2026): a number counts for gaps only when it carries
   * its own year's label; any other is listed under "numbers" (another year's label, or not the app's form).
   */
  const numberRows = await q(conn,
    `SELECT j.id, j.journal_no, y.label FROM acct_journal_entries j
       JOIN acct_financial_years y ON y.id = j.financial_year_id AND y.legal_business_id = j.legal_business_id
      WHERE j.legal_business_id = ? AND j.status = 'POSTED'`, [businessId]);
  const used = new Map<string, Set<number>>();
  const badNumbers: Array<{ id: number; journalNo: string; yearLabel: string; why: "year" | "format" }> = [];
  for (const r of numberRows) {
    const label = String(r.label), no = String(r.journal_no);
    const m = /^[A-Z]+-[A-Z]+-(\d{4}-\d{2})-(\d{6})$/i.exec(no);
    if (!m) { badNumbers.push({ id: Number(r.id), journalNo: no, yearLabel: label, why: "format" }); continue; }
    if (m[1] !== label) { badNumbers.push({ id: Number(r.id), journalNo: no, yearLabel: label, why: "year" }); continue; }
    if (!used.has(label)) used.set(label, new Set());
    used.get(label)!.add(Number(m[2]));
  }
  const counters: CounterRow[] = counterRows.map((r) => {
    const have = used.get(String(r.label)) ?? new Set<number>();
    const highest = have.size === 0 ? 0 : Math.max(...have);
    const missing: number[] = [];
    for (let n = 1; n <= highest; n++) if (!have.has(n)) missing.push(n);
    return { yearLabel: String(r.label), counter: Number(r.last_number ?? 0), highest, missing, noCounter: Number(r.no_counter) === 1 };
  });

  // Account totals of every posted entry (a reversed entry and its reversal both count, and cancel each other).
  const totalRows = await q(conn,
    `SELECT a.account_code, a.account_type, CAST(SUM(l.debit) AS CHAR) AS deb, CAST(SUM(l.credit) AS CHAR) AS cred
       FROM acct_journal_lines l
       JOIN acct_journal_entries j ON j.id = l.journal_entry_id AND j.legal_business_id = l.legal_business_id
       LEFT JOIN acct_chart_of_accounts a ON a.id = l.account_id AND a.legal_business_id = l.legal_business_id
      WHERE l.legal_business_id = ? AND j.status = 'POSTED'
      GROUP BY a.account_code, a.account_type`, [businessId]);
  const totals: AccountTotal[] = totalRows.map((r) => ({
    // A line whose account is missing is counted under "?" (an asset-side unknown), never dropped.
    accountCode: r.account_code === null ? "?" : String(r.account_code), debit: paise(r.deb), credit: paise(r.cred),
    accountType: r.account_type === null ? null : String(r.account_type),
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

  const stale = sync.stale.map((x) => ({ journalNo: x.journalNo, sourceType: x.sourceType, sourceId: x.sourceId, changed: x.changed, journalIds: x.journalIds, confirmed: x.confirmed }));

  /*
   * Duplicates (review D16-05B): for every record with more than one live entry, compare each entry with the record's
   * current figures (date, accounts, places and amounts), so the matching one is kept.
   */
  const groups = new Map<string, EntryRow[]>();
  for (const e of entries) {
    if (e.reversed || !e.sourceType || e.sourceType === "JOURNAL_REVERSAL" || e.sourceId === null) continue;
    const k = `${e.sourceType}#${e.sourceId}`;
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  const dupIds = [...groups.values()].filter((g) => g.length > 1).flat().map((e) => e.id);
  if (dupIds.length > 0) {
    const lineRows = await q(conn,
      `SELECT l.journal_entry_id AS jid, a.account_code, CAST(l.debit AS CHAR) AS debit, CAST(l.credit AS CHAR) AS credit, l.division_id, l.branch_id
         FROM acct_journal_lines l JOIN acct_chart_of_accounts a ON a.id = l.account_id AND a.legal_business_id = l.legal_business_id
        WHERE l.legal_business_id = ? AND l.journal_entry_id IN (?)`, [businessId, dupIds]);
    const linesOf = new Map<number, SignatureLine[]>();
    for (const r of lineRows) {
      const id = Number(r.jid);
      linesOf.set(id, [...(linesOf.get(id) ?? []), { code: String(r.account_code), debit: String(r.debit), credit: String(r.credit), divisionId: r.division_id == null ? null : Number(r.division_id), branchId: r.branch_id == null ? null : Number(r.branch_id) }]);
    }
    const draftOf = new Map(sync.drafts.map((d) => [`${d.sourceType}#${d.sourceId}`, d]));
    for (const e of entries) {
      if (!dupIds.includes(e.id)) continue;
      const d = draftOf.get(`${e.sourceType}#${e.sourceId}`);
      e.matchesRecord = !d ? null : journalMatchesSource(
        { entryDate: d.entryDate, lines: d.lines.map((l) => ({ code: l.accountCode, debit: formatMoney(l.debit), credit: formatMoney(l.credit), divisionId: l.divisionId, branchId: l.branchId })) },
        { entryDate: e.entryDate, lines: linesOf.get(e.id) ?? [] });
    }
  }
  // Review D16b: stock records against the books (the same comparison as the stock section of Health); a failure is an error.
  const tie = await getStockTieOut(conn, businessId);
  /*
   * Review D16c (16 Dec 2026): sorted into kinds. A movement whose record is still waiting to be posted (a current
   * draft with no live entry) is explained, so it is not "unposted". Opening stock booked without movements is
   * expected and only counted.
   */
  const waitingKeys = new Set(waiting.map((w) => `${w.sourceType}#${w.sourceId}`));
  const OPENING = new Set(["OPENING_BALANCE", "OPENING_STOCK"]);
  const div = (d: number | null) => (d === null ? "no division" : divNames.get(d) ?? `division ${d}`);
  const divNames = new Map((await q(conn, `SELECT id, name FROM acct_divisions WHERE legal_business_id = ?`, [businessId])).map((r) => [Number(r.id), String(r.name)]));
  const dupRows = await q(conn,
    `SELECT source_type, source_id, source_line_id, COUNT(*) AS n FROM acct_stock_movements
      WHERE legal_business_id = ? AND movement_type NOT IN ('TRANSFER_OUT','TRANSFER_IN')
      GROUP BY source_type, source_id, source_line_id, variant_id, batch_key, SIGN(quantity_change) HAVING COUNT(*) > 1`, [businessId]);
  const stock = {
    unposted: tie.differences.filter((d) => d.reason === "NOT_POSTED" && !waitingKeys.has(`${d.kind}#${d.id}`)).map((d) => ({ kind: d.kind, id: d.id, stockPaise: d.stockPaise })),
    booksOnly: tie.differences.filter((d) => d.reason === "BOOKS_ONLY" && !OPENING.has(d.kind)).map((d) => ({ kind: d.kind, id: d.id, booksPaise: d.booksPaise })),
    openingCount: tie.differences.filter((d) => d.reason === "BOOKS_ONLY" && OPENING.has(d.kind)).length,
    value: tie.differences.filter((d) => d.reason === "AMOUNT_DIFFERS" && d.stockPaise !== 0n).map((d) => ({ kind: d.kind, id: d.id, stockPaise: d.stockPaise, booksPaise: d.booksPaise })),
    cancelled: tie.differences.filter((d) => d.reason === "AMOUNT_DIFFERS" && d.stockPaise === 0n).map((d) => ({ kind: d.kind, id: d.id, booksPaise: d.booksPaise })),
    // Review D16e (16 Dec 2026): also the difference by division (books minus stock), for the investigation.
    division: tie.divisionDiffers.map((d) => ({ kind: d.kind, id: d.id, text: `stock records in ${d.stock.map(([x, v]) => `${div(x)} ${formatMoney(v)}`).join(", ")}; books in ${d.books.map(([x, v]) => `${div(x)} ${formatMoney(v)}`).join(", ")}; difference by division (books minus stock): ${d.diff.map(([x, v]) => `${div(x)} ${v > 0n ? "+" : ""}${formatMoney(v)}`).join(", ")}` })),
    duplicates: dupRows.map((r) => ({ kind: String(r.source_type), id: Number(r.source_id), line: Number(r.source_line_id), times: Number(r.n) })),
  };
  const report = checkBooks({ today, entries, mirrors, drafts, counters, totals, waiting, stale, problems: sync.problems, taxUnrecorded, badNumbers, stock });
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (16 Dec 2026, tracker 1.61 review D16c): every finding on a record carries the full set of the record's
   * live entries (the kept copy too) and the record's figures as the check saw them. Before: the fix compared only
   * the entries to reverse and their number, so a swapped kept copy or a record changed in between went unnoticed.
   */
  const liveByRecord = new Map<string, number[]>();
  for (const e of entries) {
    if (e.reversed || !e.sourceType || e.sourceType === "JOURNAL_REVERSAL" || e.sourceId === null) continue;
    const k = `${e.sourceType}#${e.sourceId}`;
    liveByRecord.set(k, [...(liveByRecord.get(k) ?? []), e.id]);
  }
  const sigByRecord = new Map(sync.drafts.map((d) => [`${d.sourceType}#${d.sourceId}`, draftSignature(d)]));
  for (const c of report.checks) for (const f of c.findings) {
    if (!f.fix || !f.sourceType || !f.sourceId) continue;
    const k = `${f.sourceType}#${f.sourceId}`;
    f.liveIds = [...(liveByRecord.get(k) ?? [])].sort((a, b) => a - b);
    f.recordSig = sigByRecord.get(k) ?? null;
  }
  return { ...report, sync };
}

/** The record's figures as one comparable text: date and every line (account, place, debit, credit). */
export function draftSignature(d: { entryDate: string; lines: Array<{ accountCode: string; debit: bigint; credit: bigint; divisionId: number | null; branchId: number | null }> }): string {
  return `${d.entryDate}|${journalSignature(d.lines.map((l) => ({ code: l.accountCode, debit: formatMoney(l.debit), credit: formatMoney(l.credit), divisionId: l.divisionId, branchId: l.branchId })))}`;
}
