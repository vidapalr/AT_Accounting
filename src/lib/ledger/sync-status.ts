/**
 * Compares the operational records with the posted ledger.
 * Read-only; takes any mysql2 connection or pool.
 */
import type { RowDataPacket } from "mysql2/promise";

import { formatMoney, type JournalDraft } from "./posting-rules.ts";
import { APP_POSTED_SOURCES } from "./reversible-sources.ts";
import { buildLedgerDrafts, type Queryable } from "./source-events.ts";
import { journalMatchesSource, type SignatureLine } from "./journal-signature.ts";

export type SyncStatus = {
  /** Records with no journal yet. */
  pending: JournalDraft[];
  /** Posted, but the record has since been changed. */
  changedAfterPosting: string[];
  /** Posted, but the record is no longer valid (voided, deleted, unposted). A reversed journal no longer counts as posted. */
  noLongerValid: string[];
  /**
   * The same two lists as records, so they can be put right in one press (reversed; a changed one then posts again).
   * Change (16 Dec 2026, tracker 1.61 review D16-04 / D16-05C), Ravi Shanker Vidapalapati: each also carries the ids
   * of the live entries it was judged on (so a fix reverses exactly those, never a replacement made since), and
   * whether a cancellation is CONFIRMED: a posted record with no draft counts as cancelled only when every record
   * could be read into the books; if any record could not (for example an account not mapped), that record may be
   * the one missing, so the cancellation is not confirmed and needs a person.
   */
  stale: Array<{ sourceType: string; sourceId: number; journalNo: string; changed: boolean; journalIds: number[]; confirmed: boolean }>;
  /** Every record's current entry as it would be posted now (for comparing duplicates with the record). */
  drafts: JournalDraft[];
  /** Records the ledger cannot understand yet. */
  problems: string[];
  warnings: string[];
  /** Older-database fallbacks used while reading the records (see LedgerBuild.compat). */
  compat: string[];
};

const OUR_SOURCES: readonly string[] = APP_POSTED_SOURCES;

type Row = RowDataPacket & Record<string, unknown>;

const keyOf = (type: string, id: number) => `${type}#${id}`;
export async function getSyncStatus(conn: Queryable, businessId: number): Promise<SyncStatus> {
  const built = await buildLedgerDrafts(conn, businessId);
  const drafts = built.drafts.filter((d) => d.sourceType !== "OPENING_BALANCE");

  const [rows] = await (conn as { query: (s: string, v: unknown[]) => Promise<[Row[], unknown]> }).query(
    `SELECT j.id, j.journal_no, j.source_type, j.source_id,
            DATE_FORMAT(j.entry_date, '%Y-%m-%d') AS entry_date,
            a.account_code, l.debit, l.credit, l.division_id, l.branch_id
     FROM acct_journal_entries j
     JOIN acct_journal_lines l ON l.journal_entry_id = j.id AND l.legal_business_id = j.legal_business_id
     JOIN acct_chart_of_accounts a ON a.id = l.account_id AND a.legal_business_id = l.legal_business_id
     WHERE j.legal_business_id = ? AND j.status = 'POSTED'
       AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r
                        WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id)
       AND j.source_type IN (${OUR_SOURCES.map(() => "?").join(",")})`,
    [businessId, ...OUR_SOURCES]
  );

  const posted = new Map<string, {
    journalNo: string; entryDate: string; journalIds: Set<number>; lines: SignatureLine[];
  }>();
  for (const r of rows) {
    const key = keyOf(String(r.source_type), Number(r.source_id));
    const entry = posted.get(key) ?? {
      journalNo: String(r.journal_no), entryDate: String(r.entry_date),
      journalIds: new Set<number>(), lines: [],
    };
    entry.journalIds.add(Number(r.id));
    entry.lines.push({
      code: String(r.account_code), debit: String(r.debit), credit: String(r.credit),
      divisionId: r.division_id == null ? null : Number(r.division_id),
      branchId: r.branch_id == null ? null : Number(r.branch_id),
    });
    posted.set(key, entry);
  }

  const status: SyncStatus = {
    pending: [], changedAfterPosting: [], noLongerValid: [], stale: [], drafts,
    problems: built.problems, warnings: built.warnings, compat: built.compat,
  };
  const seen = new Set<string>();

  for (const draft of drafts) {
    const key = keyOf(draft.sourceType, draft.sourceId);
    seen.add(key);
    const existing = posted.get(key);
    if (!existing) {
      status.pending.push(draft);
      continue;
    }
    // Date, financial lines and their division/branch scopes must all agree.
    const want = {
      entryDate: draft.entryDate,
      lines: draft.lines.map((l) => ({
        code: l.accountCode, debit: formatMoney(l.debit), credit: formatMoney(l.credit),
        divisionId: l.divisionId, branchId: l.branchId,
      })),
    };
    if (existing.journalIds.size > 1) {
      status.problems.push(`${existing.journalIds.size} active posted journals for ${key}; investigate duplicate posting`);
    }
    if (!journalMatchesSource(want, existing)) {
      status.changedAfterPosting.push(`${existing.journalNo}: ${draft.description}`);
      status.stale.push({ sourceType: draft.sourceType, sourceId: draft.sourceId, journalNo: existing.journalNo, changed: true, journalIds: [...existing.journalIds], confirmed: true });
    }
  }

  for (const [key, entry] of posted) {
    if (seen.has(key)) continue;
    status.noLongerValid.push(`${entry.journalNo} (${key})`);
    const [type, id] = key.split("#");
    status.stale.push({ sourceType: type, sourceId: Number(id), journalNo: entry.journalNo, changed: false, journalIds: [...entry.journalIds], confirmed: built.problems.length === 0 });
  }

  return status;
}
