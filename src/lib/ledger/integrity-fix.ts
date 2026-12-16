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
 * Fixes:
 *  - reverse-entry       reverse the entry (a duplicate, or an entry whose record was cancelled);
 *  - reverse-and-repost  reverse with an "Edited:" reason, then post the record again from its current figures
 *                        (an entry that does not balance, is outside its year, uses a heading account, or whose record
 *                        changed); a hand-made entry is only reversed;
 *  - remove-draft        delete a draft entry left behind (a draft was never in the books; the database allows
 *                        deleting drafts only);
 *  - post-now            post a record that is waiting or was reversed by hand;
 *  - counter             move the year's journal counter up to the highest number used.
 * Not fixed automatically: reversals that are not mirrors, and records that cannot be posted (they need a person).
 */
import "server-only";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { audit } from "@/lib/audit";
import { buildLedgerDrafts } from "./source-events";
import { postDrafts } from "./post-drafts";
import { autoReverseForEdit, reverseJournalInTx } from "./reverse-in-tx";
import { getBooksIntegrity } from "./integrity";
import type { Finding } from "./integrity-rules";

type Row = RowDataPacket & Record<string, unknown>;
export type FixSummary = { fixed: number; already: number; closed: string[]; failed: string[] };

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

/** Posts one record from its current figures. "already" when it is already in the books. */
async function postRecord(conn: PoolConnection, businessId: number, userId: number, sourceType: string, sourceId: number): Promise<"posted" | "already" | string> {
  const built = await buildLedgerDrafts(conn, businessId);
  const draft = built.drafts.find((d) => d.sourceType === sourceType && d.sourceId === sourceId);
  if (!draft) return "the record cannot be posted as it is (see 'Every record can be posted')";
  const r = await postDrafts(conn, { businessId, userId, drafts: [draft], chart: built.chart, auditAction: "LEDGER_INTEGRITY_POSTED" });
  return r.posted.length === 1 ? "posted" : "already";
}

class Refused extends Error { constructor(readonly kind: "closed" | "failed" | "already", m: string) { super(m); } }

async function fixOne(conn: PoolConnection, businessId: number, userId: number, checkTitle: string, f: Finding): Promise<void> {
  const reason = (edited: boolean) => `${edited ? "Edited: " : ""}integrity fix (${checkTitle})`;
  const reversed = (r: { ok: boolean; reason?: string; journalNo?: string }) => {
    if (r.ok) return;
    if (r.reason === "not-live") throw new Refused("already", f.ref);
    if (r.reason === "period-closed") throw new Refused("closed", r.journalNo ?? f.ref);
    throw new Refused("failed", `${f.ref}: could not be reversed`);
  };
  const post = async (sourceType: string, sourceId: number) => {
    const p = await postRecord(conn, businessId, userId, sourceType, sourceId);
    if (p === "already") throw new Refused("already", f.ref);
    if (p !== "posted") throw new Refused("failed", `${f.ref}: ${p}`);
  };
  switch (f.fix) {
    case "reverse-entry":
      if (f.journalId) reversed(await reverseJournalInTx(conn, { businessId, userId, journalId: f.journalId, reason: reason(false) }));
      else if (f.sourceType && f.sourceId) {
        const r = await autoReverseForEdit(conn, { businessId, userId, sourceType: f.sourceType, sourceId: f.sourceId, reason: reason(false) });
        reversed(r);
        if (r.ok && r.reversed === 0) throw new Refused("already", f.ref);
      } else throw new Refused("failed", `${f.ref}: nothing to reverse`);
      break;
    case "reverse-and-repost":
      if (f.journalId) reversed(await reverseJournalInTx(conn, { businessId, userId, journalId: f.journalId, reason: reason(true) }));
      else if (f.sourceType && f.sourceId) {
        const r = await autoReverseForEdit(conn, { businessId, userId, sourceType: f.sourceType, sourceId: f.sourceId, reason: reason(true) });
        reversed(r);
        if (r.ok && r.reversed === 0) throw new Refused("already", f.ref);
      }
      // A hand-made entry has no record to post again; a record is posted from its current figures.
      if (f.sourceType && f.sourceId && f.sourceType !== "AUDITOR_ADJUSTMENT") {
        const p = await postRecord(conn, businessId, userId, f.sourceType, f.sourceId);
        // The reversal stands either way; a record that cannot post now shows under "waiting" or "cannot be posted".
        if (p !== "posted" && p !== "already") console.warn(`Integrity fix: ${f.ref} reversed; not posted again: ${p}`);
      }
      break;
    case "post-now":
      if (!f.sourceType || !f.sourceId) throw new Refused("failed", `${f.ref}: no record`);
      await post(f.sourceType, f.sourceId);
      break;
    case "remove-draft": {
      if (!f.journalId) throw new Refused("failed", `${f.ref}: no draft`);
      const [d] = await conn.execute<Row[]>(`SELECT id, journal_no, description FROM acct_journal_entries WHERE id = ? AND legal_business_id = ? AND status = 'DRAFT' FOR UPDATE`, [f.journalId, businessId]);
      if (!d[0]) throw new Refused("already", f.ref);
      await conn.execute(`DELETE FROM acct_journal_lines WHERE journal_entry_id = ? AND legal_business_id = ?`, [f.journalId, businessId]);
      await conn.execute(`DELETE FROM acct_journal_entries WHERE id = ? AND legal_business_id = ? AND status = 'DRAFT'`, [f.journalId, businessId]);
      await audit(conn, { businessId, userId, action: "JOURNAL_DRAFT_REMOVED", subject: "JOURNAL", subjectId: f.journalId, details: { draft: d[0].journal_no, description: d[0].description, why: "left behind (integrity check)" } });
      break;
    }
    case "counter": {
      const [u] = await conn.execute(
        `UPDATE acct_journal_post_sequences s
           JOIN acct_financial_years y ON y.id = s.financial_year_id AND y.legal_business_id = s.legal_business_id
            SET s.last_number = GREATEST(s.last_number, (SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(j.journal_no, '-', -1) AS UNSIGNED)), 0)
                  FROM acct_journal_entries j WHERE j.legal_business_id = s.legal_business_id AND j.financial_year_id = s.financial_year_id
                   AND j.status = 'POSTED' AND j.journal_no REGEXP '-[0-9]{6}$'))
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
export async function fixCheck(pool: Pool, actor: { id: number; legal_business_id: number }, checkKey: string, today: string): Promise<FixSummary> {
  const summary: FixSummary = { fixed: 0, already: 0, closed: [], failed: [] };
  if (!(FIXABLE_CHECKS as readonly string[]).includes(checkKey)) { summary.failed.push("This check has no automatic fix."); return summary; }
  const report = await getBooksIntegrity(pool, actor.legal_business_id, today);
  const check = report.checks.find((c) => c.key === checkKey);
  if (!check || check.ok) return summary;
  for (const f of check.findings) {
    if (!f.fix) continue; // e.g. an entry with no lines: nothing in the books to undo
    try {
      await inLockedTx(pool, actor.legal_business_id, async (conn) => {
        await fixOne(conn, actor.legal_business_id, actor.id, check.title, f);
        await audit(conn, { businessId: actor.legal_business_id, userId: actor.id, action: "INTEGRITY_FIXED", subject: "JOURNAL", subjectId: f.journalId ?? 0, details: { check: checkKey, finding: f.text, fix: f.fix } });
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
