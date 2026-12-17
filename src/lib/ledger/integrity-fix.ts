/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 part B; owner's decision Q5: "report and fix in 1.61"): puts right the findings
 * of ONE integrity check, the owner pressing a confirmed button per check. Every fix is a reversal or a posting,
 * never an edit of a posted entry (decided rule). Each finding is fixed in its own transaction holding the company
 * lock, so one closed month or failure never undoes the others, and two people pressing at once cannot fix the same
 * finding twice (the second finds it already put right).
 *
 * The findings are worked out again here, inside this run, from the database; nothing from the screen or the form
 * is trusted except which check to fix.
 *
 * Fixes (updated 16 Dec 2026 after review D16-04 / D16-05):
 *  - reverse-entry       reverse exactly the entries named (a duplicate that does not match its record; the entries
 *                        of a record whose cancellation is confirmed);
 *  - reverse-and-repost  reverse with an "Edited:" reason, then post the record again from its current figures and
 *                        check it; all or nothing (an entry that does not balance, is outside its year, uses a
 *                        heading account, or whose record changed); a hand-made entry is only reversed;
 *  - remove-draft        delete a SYSTEM draft left behind in an open month (a draft was never in the books; the
 *                        database allows deleting drafts only); a person's draft is never touched;
 *  - post-now            post a record that is waiting or was reversed by hand;
 *  - counter             move the year's journal counter up to the highest number used.
 * Not fixed automatically: reversals that are not mirrors, and records that cannot be posted (they need a person).
 */
import "server-only";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { audit } from "@/lib/audit";
import { buildLedgerDrafts } from "./source-events";
import { postDrafts } from "./post-drafts";
import { reverseJournalInTx } from "./reverse-in-tx";
import { formatMoney } from "./posting-rules";
import { journalMatchesSource } from "./journal-signature";
import { draftSignature, getBooksIntegrity } from "./integrity";
import { findingsStamp, type Finding } from "./integrity-rules";

type Row = RowDataPacket & Record<string, unknown>;
/** changed: the findings differ from what the owner reviewed (review D16d); nothing was done. */
export type FixSummary = { fixed: number; already: number; closed: string[]; failed: string[]; changed?: number };

/** Checks whose findings can be put right by pressing a button. */
export const FIXABLE_CHECKS = ["balanced", "lines", "accounts", "dates", "duplicates", "drafts", "counter", "waiting", "reversed", "changed", "cancelled"] as const;

async function inLockedTx<T>(pool: Pool, businessId: number, work: (c: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const out = await work(conn);
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

/**
 * Posts one record from its current figures and checks what was stored. "already" when it is already in the books.
 * Change (16 Dec 2026, tracker 1.61 review D16-04), Ravi Shanker Vidapalapati: the stored entry is read back and
 * compared with the record (date, accounts, places, amounts) before the fix counts as done.
 */
async function postRecord(conn: PoolConnection, businessId: number, userId: number, sourceType: string, sourceId: number): Promise<"posted" | "already" | string> {
  const built = await buildLedgerDrafts(conn, businessId);
  const draft = built.drafts.find((d) => d.sourceType === sourceType && d.sourceId === sourceId);
  if (!draft) {
    const why = built.problems.find((p) => p.includes(String(sourceId)));
    return `the record cannot be posted as it is${why ? ` (${why})` : " (see 'Every record can be posted')"}`;
  }
  // Same rule as automatic posting (pickAutoPostable): a record with a problem of its own (an account that is a
  // heading, inactive or missing; a place missing) is not posted. Found by the D16-04 test, 16 Dec 2026: before, the
  // fix posted the replacement onto a heading account.
  const own = built.problems.find((p) => p.startsWith(`${sourceType} ${sourceId} `));
  if (own) return `the record cannot be posted as it is (${own})`;
  const r = await postDrafts(conn, { businessId, userId, drafts: [draft], chart: built.chart, auditAction: "LEDGER_INTEGRITY_POSTED" });
  if (r.posted.length !== 1) return "already";
  const [rows] = await conn.execute<Row[]>(
    `SELECT a.account_code, CAST(l.debit AS CHAR) AS debit, CAST(l.credit AS CHAR) AS credit, l.division_id, l.branch_id, DATE_FORMAT(j.entry_date, '%Y-%m-%d') AS d
       FROM acct_journal_lines l JOIN acct_journal_entries j ON j.id = l.journal_entry_id
       JOIN acct_chart_of_accounts a ON a.id = l.account_id AND a.legal_business_id = l.legal_business_id
      WHERE l.journal_entry_id = ? AND l.legal_business_id = ?`, [r.posted[0].journalId, businessId]);
  const same = journalMatchesSource(
    { entryDate: draft.entryDate, lines: draft.lines.map((l) => ({ code: l.accountCode, debit: formatMoney(l.debit), credit: formatMoney(l.credit), divisionId: l.divisionId, branchId: l.branchId })) },
    { entryDate: String(rows[0]?.d ?? ""), lines: rows.map((x) => ({ code: String(x.account_code), debit: String(x.debit), credit: String(x.credit), divisionId: x.division_id == null ? null : Number(x.division_id), branchId: x.branch_id == null ? null : Number(x.branch_id) })) });
  return same ? "posted" : "the new entry did not match the record when read back";
}

class Refused extends Error { constructor(readonly kind: "closed" | "failed" | "already", m: string) { super(m); } }

/*
 * Change (16 Dec 2026, tracker 1.61 review D16-04 / D16-05), Ravi Shanker Vidapalapati:
 *  - only the entries the finding was judged on are reversed (by their ids). Before: a changed or cancelled record's
 *    entries were reversed by record, so a second owner pressing at the same moment could reverse the replacement the
 *    first one had just posted. Now the second finds them already reversed and changes nothing;
 *  - "reverse and post again" is all or nothing: if the record cannot be posted again (for example an account not
 *    mapped) or the new entry does not match the record, the whole fix is rolled back and the original entry stays.
 *    Before: the reversal was kept with only a warning, and the fix was counted as done.
 */
async function fixOne(conn: PoolConnection, businessId: number, userId: number, checkKey: string, checkTitle: string, f: Finding): Promise<void> {
  const reason = (edited: boolean) => `${edited ? "Edited: " : ""}integrity fix (${checkTitle})`;
  const ids = f.journalIds ?? (f.journalId ? [f.journalId] : []);
  /*
   * Change (16 Dec 2026, tracker 1.61 review D16b, then D16c), Ravi Shanker Vidapalapati: before changing anything
   * for a record, everything the check relied on is read again under the company lock and must be exactly as it was:
   *  1. the complete set of the record's live entries (the kept copy included), compared id by id with liveIds;
   *  2. the record itself, read again with the posting rules, compared with recordSig (date, accounts, places and
   *     amounts; a record that can no longer be read counts as changed);
   *  3. for a duplicate, the kept copy still matches the record, line by line.
   * Any difference: nothing is changed and the owner is asked to run the check again. Before (D16b): only the entries
   * to reverse and the count of live entries were compared, so a swapped kept copy or a record edited between the
   * check and the press went unnoticed.
   */
  const recheck = async () => {
    if (!f.sourceType || !f.sourceId || f.sourceType === "JOURNAL_REVERSAL") return;
    const [rows] = await conn.execute<Row[]>(
      `SELECT j.id FROM acct_journal_entries j
        WHERE j.legal_business_id = ? AND j.source_type = ? AND j.source_id = ? AND j.status = 'POSTED'
          AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id)
        ORDER BY j.id FOR UPDATE`, [businessId, f.sourceType, f.sourceId]);
    const now = rows.map((r) => Number(r.id));
    if (!ids.every((id) => now.includes(id)) && f.fix !== "post-now") throw new Refused("already", f.ref);
    const changedSince = (why: string) => new Refused("failed", `${f.ref}: ${why} since the check; nothing was changed. Run the check again.`);
    if (f.liveIds !== undefined) {
      if (now.join(",") !== f.liveIds.join(",")) throw changedSince(`the record's entries changed (then ${f.liveIds.join(", ") || "none"}, now ${now.join(", ") || "none"})`);
    } else {
      const expected = checkKey === "duplicates" ? ids.length + 1 : ids.length;
      if (now.length !== expected) throw changedSince(`the record's entries changed (now ${now.length} live)`);
    }
    if (f.recordSig !== undefined) {
      const built = await buildLedgerDrafts(conn, businessId);
      const d = built.drafts.find((x) => x.sourceType === f.sourceType && x.sourceId === f.sourceId);
      const sig = d ? draftSignature(d) : null;
      if (sig !== f.recordSig) throw changedSince(d ? "the record's figures changed" : (f.recordSig === null ? "the record can now be read" : "the record can no longer be read"));
      if (checkKey === "duplicates" && d) {
        const kept = now.filter((id) => !ids.includes(id));
        if (kept.length !== 1) throw changedSince("the copy to keep changed");
        const [lines] = await conn.execute<Row[]>(
          `SELECT a.account_code, CAST(l.debit AS CHAR) AS debit, CAST(l.credit AS CHAR) AS credit, l.division_id, l.branch_id, DATE_FORMAT(j.entry_date, '%Y-%m-%d') AS d
             FROM acct_journal_lines l JOIN acct_journal_entries j ON j.id = l.journal_entry_id
             JOIN acct_chart_of_accounts a ON a.id = l.account_id AND a.legal_business_id = l.legal_business_id
            WHERE l.journal_entry_id = ? AND l.legal_business_id = ?`, [kept[0], businessId]);
        const ok = journalMatchesSource(
          { entryDate: d.entryDate, lines: d.lines.map((l) => ({ code: l.accountCode, debit: formatMoney(l.debit), credit: formatMoney(l.credit), divisionId: l.divisionId, branchId: l.branchId })) },
          { entryDate: String(lines[0]?.d ?? ""), lines: lines.map((x) => ({ code: String(x.account_code), debit: String(x.debit), credit: String(x.credit), divisionId: x.division_id == null ? null : Number(x.division_id), branchId: x.branch_id == null ? null : Number(x.branch_id) })) });
        if (!ok) throw changedSince("the copy to keep no longer matches the record");
      }
    }
  };
  const reverseAll = async (edited: boolean) => {
    await recheck();
    if (ids.length === 0) throw new Refused("failed", `${f.ref}: no entry named`);
    for (const journalId of ids) {
      const r = await reverseJournalInTx(conn, { businessId, userId, journalId, reason: reason(edited) });
      if (r.ok) continue;
      if (r.reason === "not-live") throw new Refused("already", f.ref);
      if (r.reason === "period-closed") throw new Refused("closed", r.journalNo ?? f.ref);
      throw new Refused("failed", `${f.ref}: could not be reversed`);
    }
  };
  const post = async (sourceType: string, sourceId: number, after: string) => {
    const p = await postRecord(conn, businessId, userId, sourceType, sourceId);
    if (p === "already") throw new Refused("already", f.ref);
    if (p !== "posted") throw new Refused("failed", `${f.ref}: ${after}${p}; nothing was changed`);
  };
  switch (f.fix) {
    case "reverse-entry":
      await reverseAll(false);
      break;
    case "reverse-and-repost":
      await reverseAll(true);
      // A hand-made entry (or an auditor's adjustment) has no record to post again.
      if (f.sourceType && f.sourceId && f.sourceType !== "AUDITOR_ADJUSTMENT" && f.sourceType !== "JOURNAL_REVERSAL") {
        await post(f.sourceType, f.sourceId, "reversed, but it could not be posted again: ");
      }
      break;
    case "post-now":
      if (!f.sourceType || !f.sourceId) throw new Refused("failed", `${f.ref}: no record`);
      await recheck(); // D16c: the record and its (absent) entries are as the check saw them
      await post(f.sourceType, f.sourceId, "");
      break;
    case "remove-draft": {
      if (!f.journalId) throw new Refused("failed", `${f.ref}: no draft`);
      // Only a system draft (with a record type) in an open month; a person's draft is never removed (D16-05A).
      const [d] = await conn.execute<Row[]>(
        `SELECT j.id, j.journal_no, j.description FROM acct_journal_entries j
          WHERE j.id = ? AND j.legal_business_id = ? AND j.status = 'DRAFT' AND j.source_type IS NOT NULL
            AND EXISTS (SELECT 1 FROM acct_accounting_periods p WHERE p.legal_business_id = j.legal_business_id
                         AND j.entry_date BETWEEN p.start_date AND p.end_date AND p.status = 'OPEN')
          FOR UPDATE`, [f.journalId, businessId]);
      if (!d[0]) throw new Refused("already", f.ref);
      await conn.execute(`DELETE FROM acct_journal_lines WHERE journal_entry_id = ? AND legal_business_id = ?`, [f.journalId, businessId]);
      await conn.execute(`DELETE FROM acct_journal_entries WHERE id = ? AND legal_business_id = ? AND status = 'DRAFT'`, [f.journalId, businessId]);
      await audit(conn, { businessId, userId, action: "JOURNAL_DRAFT_REMOVED", subject: "JOURNAL", subjectId: f.journalId, details: { draft: d[0].journal_no, description: d[0].description, why: "system draft left behind (integrity check)" } });
      break;
    }
    case "counter": {
      const [u] = await conn.execute(
        `UPDATE acct_journal_post_sequences s
           JOIN acct_financial_years y ON y.id = s.financial_year_id AND y.legal_business_id = s.legal_business_id
            SET s.last_number = GREATEST(s.last_number, (SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(j.journal_no, '-', -1) AS UNSIGNED)), 0)
                  FROM acct_journal_entries j WHERE j.legal_business_id = s.legal_business_id AND j.financial_year_id = s.financial_year_id
                   AND j.status = 'POSTED' AND CONVERT(j.journal_no USING utf8mb4) COLLATE utf8mb4_unicode_ci REGEXP CONVERT(CONCAT('^[A-Z]+-[A-Z]+-', y.label, '-[0-9]{6}$') USING utf8mb4) COLLATE utf8mb4_unicode_ci))
          WHERE s.legal_business_id = ? AND y.label = ?`, [businessId, f.ref]);
      if ((u as { affectedRows?: number }).affectedRows !== 1) throw new Refused("already", f.ref);
      await audit(conn, { businessId, userId, action: "JOURNAL_COUNTER_RAISED", subject: "FINANCIAL_YEAR", subjectId: 0, details: { year: f.ref } });
      break;
    }
    default:
      throw new Refused("failed", `${f.ref}: no automatic fix`);
  }
}

/**
 * Fixes every finding of one check for one company. The owner rule is checked by the caller (server action).
 * Returns what happened; never throws for a single finding (it is counted), only when the books cannot be read.
 */
/**
 * `reviewed`: the stamp of the findings the owner saw on the screen (findingsStamp). Change (16 Dec 2026, tracker
 * 1.61 review D16d), Ravi Shanker Vidapalapati: when given and the findings now differ, nothing is put right and
 * `changed` says how many there are now. Before: the whole check was read again and everything in it put right,
 * including findings that appeared after the screen was opened.
 */
export async function fixCheck(pool: Pool, actor: { id: number; legal_business_id: number }, checkKey: string, today: string, reviewed?: string): Promise<FixSummary> {
  const summary: FixSummary = { fixed: 0, already: 0, closed: [], failed: [] };
  if (!(FIXABLE_CHECKS as readonly string[]).includes(checkKey)) { summary.failed.push("This check has no automatic fix."); return summary; }
  const report = await getBooksIntegrity(pool, actor.legal_business_id, today);
  const check = report.checks.find((c) => c.key === checkKey);
  if (reviewed !== undefined && findingsStamp(check?.findings ?? [], checkKey) !== reviewed) {
    return { ...summary, changed: (check?.findings ?? []).filter((f) => f.fix).length };
  }
  if (!check || check.ok) return summary;
  return fixFindings(pool, actor, check, check.findings);
}

/**
 * Puts right the given findings of one check (each in its own locked transaction, each re-checked under the lock).
 * Separate from fixCheck so the tests can change the books between the check and the press (review D16c).
 */
export async function fixFindings(pool: Pool, actor: { id: number; legal_business_id: number }, check: { key: string; title: string }, findings: Finding[]): Promise<FixSummary> {
  const summary: FixSummary = { fixed: 0, already: 0, closed: [], failed: [] };
  const checkKey = check.key;
  for (const f of findings) {
    if (!f.fix) continue; // e.g. an entry with no lines: nothing in the books to undo
    try {
      await inLockedTx(pool, actor.legal_business_id, async (conn) => {
        await fixOne(conn, actor.legal_business_id, actor.id, check.key, check.title, f);
        await audit(conn, { businessId: actor.legal_business_id, userId: actor.id, action: "INTEGRITY_FIXED", subject: "JOURNAL", subjectId: f.journalId ?? f.journalIds?.[0] ?? 0, details: { check: checkKey, finding: f.text, fix: f.fix, journalIds: f.journalIds ?? (f.journalId ? [f.journalId] : []) } });
      });
      summary.fixed += 1;
    } catch (e) {
      if (e instanceof Refused) {
        if (e.kind === "already") summary.already += 1;
        else if (e.kind === "closed") summary.closed.push(e.message);
        else summary.failed.push(e.message);
      } else {
        const msg = e instanceof Error ? e.message : String(e);
        if (/not open/i.test(msg)) summary.closed.push(f.ref);
        else { console.error("Integrity fix failed:", f.ref, e); summary.failed.push(`${f.ref}: ${msg.slice(0, 120)}`); }
      }
    }
  }
  return summary;
}
