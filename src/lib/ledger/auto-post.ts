/**
 * Automatic posting. Switched OFF until the owner turns it on (Reports page).
 *
 * Safety rules:
 *  - only records that have NEVER had a journal are posted; anything that was posted and then
 *    reversed or changed is left for a person to decide. The one exception: a journal the app
 *    reversed itself because the record was edited (reason starts "Edited:") is posted again with the new values;
 *  - each record is posted on its own, so one problem record never blocks the others;
 *  - a record with any problem (closed period, missing account, no bank/cash recorded) is skipped;
 *  - the journals are marked LEDGER_AUTO_POSTED in the audit trail.
 */
import type { Pool, RowDataPacket } from "mysql2/promise";

import { postDrafts } from "./post-drafts.ts";
import { buildLedgerDrafts } from "./source-events.ts";
import type { JournalDraft } from "./posting-rules.ts";
import { isMissingTable } from "../db-errors.ts";

type Row = RowDataPacket & Record<string, unknown>;

export const AUTO_POST_KEY = "auto_post_ledger";
/** Records posted per run while the company lock is held (review D16-03); the rest go in the next run. */
export const MAX_PER_RUN = 300;
const THROTTLE_MS = 45_000;
const lastRun = new Map<number, number>();

/** remaining: records that could be posted but were left for the next run (over MAX_PER_RUN), review D16b. */
export type AutoPostSummary = { enabled: boolean; posted: number; skipped: number; ran: boolean; failed?: number; busy?: boolean; remaining?: number };

/*
 * Author: Ravi Shanker Vidapalapati
 * Change (16 Dec 2026, tracker 1.61 review D16b): fair order. Before: every run took the first 300 records again, so
 * 300 records that kept failing (a closed month, an account not mapped) stopped every record after them from ever
 * being posted. Now: records that have never failed go first (in date order); records that failed before go last,
 * the one tried longest ago first, so each run moves on, failures take turns, and a failing record never blocks a
 * good one. Pure, so it is tested without a database.
 */
/**
 * Change (16 Dec 2026, tracker 1.61 review D16c): part of each run is kept for records that failed before. Before:
 * failed records went after ALL new ones, so with new records arriving all the time a failed record (whose reason was
 * since fixed) might never be tried again. Now: when both kinds wait, at most MAX_PER_RUN - RETRY_SHARE new ones are
 * taken and at least RETRY_SHARE places go to earlier failures (longest ago first); unused places go to the other kind.
 */
export const RETRY_SHARE = 30;
export function pickRun(eligible: JournalDraft[], lastFailed: Map<string, number>, max = MAX_PER_RUN): JournalDraft[] {
  const ordered = fairOrder(eligible, lastFailed);
  const fresh = ordered.filter((d) => !lastFailed.has(`${d.sourceType}#${d.sourceId}`));
  const retry = ordered.filter((d) => lastFailed.has(`${d.sourceType}#${d.sourceId}`));
  const retryPlaces = Math.min(retry.length, Math.max(RETRY_SHARE, max - fresh.length));
  const freshPlaces = Math.min(fresh.length, max - retryPlaces);
  return [...fresh.slice(0, freshPlaces), ...retry.slice(0, max - freshPlaces)];
}

export function fairOrder(eligible: JournalDraft[], lastFailed: Map<string, number>): JournalDraft[] {
  const key = (d: JournalDraft) => `${d.sourceType}#${d.sourceId}`;
  const fresh = eligible.filter((d) => !lastFailed.has(key(d)));
  const retry = eligible.filter((d) => lastFailed.has(key(d))).sort((a, b) => lastFailed.get(key(a))! - lastFailed.get(key(b))!);
  return [...fresh, ...retry];
}

/** Remember why a record could not be posted (ignored before migration 051). */
async function noteFailure(pool: Pool, businessId: number, d: JournalDraft, reason: string) {
  await pool.execute(
    `INSERT INTO acct_posting_failures (legal_business_id, source_type, source_id, reason)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE reason = VALUES(reason), attempts = attempts + 1, last_failed_at = CURRENT_TIMESTAMP, resolved_at = NULL`,
    [businessId, d.sourceType, d.sourceId, reason.slice(0, 400)]
  ).catch((e) => { if (!isMissingTable(e)) throw e; }); // review D16b: only a missing table (before 051) is ignored
}

async function noteSuccess(pool: Pool, businessId: number, d: JournalDraft) {
  await pool.execute(
    `UPDATE acct_posting_failures SET resolved_at = CURRENT_TIMESTAMP
      WHERE legal_business_id = ? AND source_type = ? AND source_id = ? AND resolved_at IS NULL`,
    [businessId, d.sourceType, d.sourceId]
  ).catch((e) => { if (!isMissingTable(e)) throw e; });
}

export async function isAutoPostOn(pool: Pool, businessId: number): Promise<boolean> {
  const [rows] = await pool.execute<Row[]>(
    `SELECT setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key = ?`,
    [businessId, AUTO_POST_KEY]
  );
  return rows[0]?.setting_value === "ON";
}

/** Drafts that may be auto-posted: not flagged as a problem and never journalled before. */
export function pickAutoPostable(drafts: JournalDraft[], problems: string[], everJournalled: Set<string>): JournalDraft[] {
  return drafts.filter((d) => {
    if (d.sourceType === "OPENING_BALANCE") return false;
    if (everJournalled.has(`${d.sourceType}#${d.sourceId}`)) return false;
    const tag = `${d.sourceType} ${d.sourceId} `;
    return !problems.some((p) => p.startsWith(tag));
  });
}

/**
 * `manual` = the owner pressed a button: run even when the automatic switch is off.
 * Only one run at a time across the whole server (a database lock), so a page visit, the timed call
 * and a button press can never post the same records together.
 */
export async function autoPostPending(pool: Pool, businessId: number, opts: { force?: boolean; manual?: boolean } = {}): Promise<AutoPostSummary> {
  if (!opts.manual && !(await isAutoPostOn(pool, businessId))) return { enabled: false, posted: 0, skipped: 0, ran: false };
  const now = Date.now();
  if (!opts.force && !opts.manual && now - (lastRun.get(businessId) ?? 0) < THROTTLE_MS) {
    return { enabled: true, posted: 0, skipped: 0, ran: false };
  }
  lastRun.set(businessId, now);

  const [owners] = await pool.execute<Row[]>(
    `SELECT u.id FROM acct_app_users u JOIN acct_user_access a ON a.user_id = u.id
      WHERE a.legal_business_id = ? AND a.role = 'GROUP_OWNER' ORDER BY u.id LIMIT 1`,
    [businessId]
  );
  if (owners.length === 0) return { enabled: true, posted: 0, skipped: 0, ran: false };
  const ownerId = Number(owners[0].id);

  const conn = await pool.getConnection();
  let posted = 0;
  let skipped = 0;
  let failed = 0;
  let remaining = 0;
  const lockName = `autopost_${businessId}`;
  let locked = false;
  try {
    const [got] = await conn.query<Row[]>("SELECT GET_LOCK(?, 0) AS ok", [lockName]);
    locked = Number(got[0]?.ok) === 1;
    if (!locked) return { enabled: true, posted: 0, skipped: 0, ran: false, busy: true };
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (16 Dec 2026, tracker 1.61 review D16-03): the whole run holds the company lock, and each record is
     * posted inside its own savepoint. Before: the records were read with no lock, then posted one by one in separate
     * transactions; a record cancelled in between (a tax payment, a sale, a deposit: every cancel takes the company
     * lock and reverses what is posted) could still be posted from the earlier reading, and then stay in the books.
     * Now: cancelling and posting take turns on the same lock, so either the posting comes first (and the cancel
     * reverses it) or the cancel comes first (and the record is no longer read). At most MAX_PER_RUN records are
     * posted per run, so the lock is held briefly; the rest are posted by the next run.
     */
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const built = await buildLedgerDrafts(conn, businessId);
    const [done] = await conn.execute<Row[]>(
      `SELECT DISTINCT j.source_type, j.source_id FROM acct_journal_entries j
        WHERE j.legal_business_id = ? AND j.source_type IS NOT NULL AND j.status = 'POSTED'
          AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r
                           WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id
                             AND r.reversal_reason LIKE 'Edited:%')`,
      [businessId]
    );
    const everJournalled = new Set(done.map((r) => `${r.source_type}#${r.source_id}`));
    const eligible = pickAutoPostable(built.drafts, built.problems, everJournalled);
    const lastFailed = new Map<string, number>();
    try {
      const [f] = await conn.execute<Row[]>(
        `SELECT source_type, source_id, UNIX_TIMESTAMP(last_failed_at) AS t FROM acct_posting_failures
          WHERE legal_business_id = ? AND resolved_at IS NULL`, [businessId]);
      for (const r of f) lastFailed.set(`${r.source_type}#${r.source_id}`, Number(r.t));
    } catch (e) { if (!isMissingTable(e)) throw e; }
    const todo = pickRun(eligible, lastFailed);
    remaining = eligible.length - todo.length;
    skipped = built.drafts.filter((d) => d.sourceType !== "OPENING_BALANCE").length - todo.length;

    const failures: Array<{ draft: JournalDraft; reason: string }> = [];
    const successes: JournalDraft[] = [];
    for (const [n, draft] of todo.entries()) {
      const point = `p${n}`;
      await conn.query(`SAVEPOINT ${point}`);
      try {
        const r = await postDrafts(conn, {
          businessId, userId: ownerId, drafts: [draft], chart: built.chart, auditAction: "LEDGER_AUTO_POSTED",
        });
        await conn.query(`RELEASE SAVEPOINT ${point}`);
        posted += r.posted.length;
        successes.push(draft);
      } catch (error) {
        await conn.query(`ROLLBACK TO SAVEPOINT ${point}`);
        skipped += 1; // closed period, missing account, etc. stays pending for a person to look at
        failed += 1;
        failures.push({ draft, reason: error instanceof Error ? error.message : "Could not be posted." });
      }
    }
    await conn.commit();
    // The failure notes are written after the commit (another connection), so they never hold the lock.
    for (const d of successes) await noteSuccess(pool, businessId, d);
    for (const f of failures) await noteFailure(pool, businessId, f.draft, f.reason);
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    if (locked) await conn.query("SELECT RELEASE_LOCK(?)", [lockName]).catch(() => undefined);
    conn.release();
  }
  return { enabled: true, posted, skipped, ran: true, failed, remaining };
}
