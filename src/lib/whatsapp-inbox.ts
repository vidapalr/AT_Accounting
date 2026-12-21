/**
 * Author: Ravi Shanker Vidapalapati
 * Created (20 Dec 2026, review D25: AI-02 / D25-04 and D25-09): every incoming WhatsApp message is recorded once by
 * WhatsApp's own message id, under the company it belongs to (migration 143).
 * Change (21 Dec 2026, review D25-F02): a message is never lost after a failure (migration 144).
 * Before: the first delivery recorded the id, and a later delivery of the same id was always skipped, so a message
 * whose handling failed part way (the assistant could not be reached, the database dropped) was never done.
 * Now: each delivery is an attempt with a number.
 *  - claimMessage: the first delivery is "new"; a later delivery is a "retry" when the earlier attempt FAILED or has
 *    been running for longer than STUCK_MINUTES (a timeout does not prove it stopped, so only then), up to
 *    MAX_ATTEMPTS; otherwise it is a "repeat" and skipped. The message itself is kept, so it can be tried again
 *    from the screen "Incoming WhatsApp messages".
 *  - finishMessage / failMessage: change the status only for the attempt that is still the current one, so an older
 *    attempt that ends after a newer one began changes nothing.
 *  - every status change is written to the history in the same statement batch as the change.
 * Retrying is safe because each thing a message can do is itself done once: drafts by their key and source
 * (work-tools.ts), stock reports by the message id, letters by their status, attendance by employee and day, and
 * chatbot messages by the message id.
 * Before migration 144 is run, claims fall back to 143 (no retries); before 143, "no-inbox" (handled as before).
 */
import "server-only";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { isMissingColumn, isMissingTable } from "@/lib/db-errors";

type Queryable = Pool | PoolConnection;
type Row = RowDataPacket & Record<string, unknown>;
export type Claim = "new" | "retry" | "repeat" | "held" | "no-inbox";
export type ClaimResult = { claim: Claim; attempt: number };
/** Why a message is held: the company could not be looked up at that moment, or the number is linked to no company. */
export type HoldReason = "LOOKUP_FAILED" | "UNLINKED";

/** How many times a message is tried by WhatsApp's own deliveries before it waits for a person. */
export const MAX_ATTEMPTS = 3;
/** An attempt still running after this long is taken as stopped, and the next delivery may try again. */
export const STUCK_MINUTES = 5;

const cut = (v: string | null | undefined, n: number) => (v == null ? null : String(v).slice(0, n));
const digits = (v: string | null | undefined) => (v == null ? null : v.replace(/\D/g, "").slice(-20));

/** Runs `work` in one transaction (a change and its history line are saved together, or neither). */
async function together<T>(db: Queryable, work: (c: Queryable) => Promise<T>): Promise<T> {
  if (!("getConnection" in db)) return work(db); // already the caller's connection (and transaction)
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const out = await work(c);
    await c.commit();
    return out;
  } catch (e) {
    await c.rollback().catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

async function history(db: Queryable, providerId: string, attempt: number, status: string, note: string | null, by: number | null) {
  await db.execute(
    `INSERT INTO acct_whatsapp_inbox_history (inbox_id, attempt, status, note, changed_by)
     SELECT id, ?, ?, ?, ? FROM acct_whatsapp_inbox WHERE provider_message_id = ?`,
    [attempt, status, cut(note, 300), by, cut(providerId, 128)]).catch((e) => { if (!isMissingTable(e)) throw e; });
}

export async function claimMessage(
  db: Queryable,
  m: { businessId: number | null; providerId: string; phoneNumberId: string | null; from: string | null; note?: string; payload?: unknown; contactName?: string | null; holdReason?: HoldReason }
): Promise<ClaimResult> {
  const id = cut(m.providerId, 128) as string;
  const status = m.businessId === null ? "HELD" : "RECEIVED";
  try {
    return await together(db, (c) => claimIn(c, m, id, status));
  } catch (e) {
    if (isMissingTable(e)) return { claim: "no-inbox", attempt: 0 };
    throw e;
  }
}

async function claimIn(
  db: Queryable,
  m: { businessId: number | null; providerId: string; phoneNumberId: string | null; from: string | null; note?: string; payload?: unknown; contactName?: string | null; holdReason?: HoldReason },
  id: string, status: string
): Promise<ClaimResult> {
  {
    let r: ResultSetHeader;
    try {
      [r] = await db.execute<ResultSetHeader>(
        `INSERT IGNORE INTO acct_whatsapp_inbox (provider_message_id, legal_business_id, phone_number_id, from_phone, status, note, payload_json, contact_name, attempts, claimed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NOW())`,
        [id, m.businessId, cut(m.phoneNumberId, 64), digits(m.from), status, cut(m.note, 300),
          m.payload === undefined ? null : JSON.stringify(m.payload), cut(m.contactName, 120)]);
    } catch (e) {
      if (!isMissingColumn(e)) throw e;
      // Migration 144 not run yet: recorded as 143 did (no retries).
      [r] = await db.execute<ResultSetHeader>(
        `INSERT IGNORE INTO acct_whatsapp_inbox (provider_message_id, legal_business_id, phone_number_id, from_phone, status, note) VALUES (?, ?, ?, ?, ?, ?)`,
        [id, m.businessId, cut(m.phoneNumberId, 64), digits(m.from), status, cut(m.note, 300)]);
      return { claim: r.affectedRows === 0 ? "repeat" : m.businessId === null ? "held" : "new", attempt: 1 };
    }
    if (r.affectedRows === 1) {
      if (m.businessId === null) {
        await db.execute(`UPDATE acct_whatsapp_inbox SET hold_reason = ? WHERE provider_message_id = ?`, [m.holdReason ?? "UNLINKED", id])
          .catch((e) => { if (!isMissingColumn(e)) throw e; }); // before 145: the note says why
      }
      await history(db, id, 1, status, m.note ?? null, null);
      return { claim: m.businessId === null ? "held" : "new", attempt: 1 };
    }
    if (m.businessId === null) return { claim: "repeat", attempt: 0 };
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (21 Dec 2026, review D26-03): a message held only because the company could not be looked up at that
     * moment is taken by its company when it is delivered again and the company is now known, from the same WhatsApp
     * number it came to. Before: it stayed held and every later delivery was skipped as a repeat. A message to a number
     * linked to no company (UNLINKED) is never taken this way: only the server operator can assign it
     * (scripts/assign-held-message.mjs).
     */
    const adopted = await db.execute<ResultSetHeader>(
      `UPDATE acct_whatsapp_inbox SET status = 'RECEIVED', legal_business_id = ?, hold_reason = NULL, attempts = attempts + 1, claimed_at = NOW()
        WHERE provider_message_id = ? AND legal_business_id IS NULL AND status = 'HELD' AND phone_number_id <=> ?
          AND (hold_reason = 'LOOKUP_FAILED' OR (hold_reason IS NULL AND note = 'company lookup failed'))`,
      [m.businessId, id, cut(m.phoneNumberId, 64)]).then(([x]) => x.affectedRows).catch((e) => { if (isMissingColumn(e)) return 0; throw e; });
    if (adopted === 1) {
      const attempt = await currentAttempt(db, id);
      await history(db, id, attempt, "RECEIVED", "company now known: handled after being held", null);
      return { claim: "retry", attempt };
    }
    // Already recorded: try again only when the earlier attempt failed or is stuck, for the same company.
    const [u] = await db.execute<ResultSetHeader>(
      `UPDATE acct_whatsapp_inbox SET status = 'RECEIVED', attempts = attempts + 1, claimed_at = NOW()
        WHERE provider_message_id = ? AND legal_business_id = ? AND attempts < ?
          AND (status = 'FAILED' OR (status = 'RECEIVED' AND claimed_at < NOW() - INTERVAL ${STUCK_MINUTES} MINUTE))`,
      [id, m.businessId, MAX_ATTEMPTS]);
    if (u.affectedRows === 0) return { claim: "repeat", attempt: 0 };
    const attempt = await currentAttempt(db, id);
    await history(db, id, attempt, "RECEIVED", "delivered again by WhatsApp: trying again", null);
    return { claim: "retry", attempt };
  }
}

async function currentAttempt(db: Queryable, id: string): Promise<number> {
  const [rows] = await db.execute<Row[]>(`SELECT attempts FROM acct_whatsapp_inbox WHERE provider_message_id = ?`, [id]);
  return Number(rows[0]?.attempts ?? 1);
}

/** Marks the message done, only if `attempt` is still its current attempt. Returns whether it changed. */
export async function finishMessage(db: Queryable, providerId: string, attempt = 1): Promise<boolean> {
  const id = cut(providerId, 128) as string;
  try {
    return await together(db, async (c) => {
      const [r] = await c.execute<ResultSetHeader>(
        `UPDATE acct_whatsapp_inbox SET status = 'DONE', done_at = NOW(), last_error = NULL
          WHERE provider_message_id = ? AND status = 'RECEIVED' AND attempts = ?`, [id, attempt]);
      if (r.affectedRows === 1) await history(c, id, attempt, "DONE", null, null);
      return r.affectedRows === 1;
    });
  } catch (e) {
    if (isMissingTable(e)) return false;
    if (!isMissingColumn(e)) throw e;
    const [r] = await db.execute<ResultSetHeader>(
      `UPDATE acct_whatsapp_inbox SET status = 'DONE', done_at = NOW() WHERE provider_message_id = ? AND status = 'RECEIVED'`, [id]);
    return r.affectedRows === 1;
  }
}

/** Marks the current attempt failed with its error (only if it is still the current attempt). */
export async function failMessage(db: Queryable, providerId: string, attempt: number, error: unknown): Promise<void> {
  const id = cut(providerId, 128) as string;
  const why = cut(error instanceof Error ? error.message : String(error), 300);
  try {
    await together(db, async (c) => {
      const [r] = await c.execute<ResultSetHeader>(
        `UPDATE acct_whatsapp_inbox SET status = 'FAILED', last_error = ? WHERE provider_message_id = ? AND status = 'RECEIVED' AND attempts = ?`,
        [why, id, attempt]);
      if (r.affectedRows === 1) await history(c, id, attempt, "FAILED", why, null);
    });
  } catch (e) {
    // Before 144 there is no FAILED: the message stays RECEIVED, as with 143.
    if (!isMissingTable(e) && !isMissingColumn(e) && (e as { code?: string }).code !== "WARN_DATA_TRUNCATED" && (e as { code?: string }).code !== "ER_TRUNCATED_WRONG_VALUE_FOR_FIELD") throw e;
  }
}

/**
 * The company a message belongs to: only the one whose linked WhatsApp number it came to (setting wa_phone_number_id).
 * Change (21 Dec 2026, review D27-03): before, a message to a number linked to no company went to the default company
 * when the server held one company. Now: no link, no company: it is held (a passing lookup failure is delivered again;
 * an unlinked number waits for the owner to link it on a one-company server, or for the server operator).
 * The last two arguments are kept so older callers still compile; they no longer change the answer.
 */
export function companyForMessage(linked: number | null, lookupFailed: boolean, _companies?: number, _fallback?: number): number | null {
  void _companies; void _fallback;
  if (lookupFailed) return null;
  return linked;
}

export type InboxProblem = {
  providerId: string; from: string | null; name: string | null; text: string | null; status: string;
  attempts: number; lastError: string | null; receivedAt: string; stuck: boolean;
  /** Review D26-04: the work is saved and only the reply is still to send. */
  workDone: boolean;
};

/**
 * This company's messages that need a person: failed, or an attempt running longer than STUCK_MINUTES. Never another
 * company's. The time is shown in Indian time whatever clock the database server keeps (its own offset is taken off).
 */
export async function inboxProblems(db: Queryable, businessId: number): Promise<InboxProblem[] | "needs-144"> {
  const select = (extra: string) => db.execute<Row[]>(
    `SELECT provider_message_id, from_phone, contact_name, payload_json, status, attempts, last_error${extra},
            DATE_FORMAT(received_at - INTERVAL TIMESTAMPDIFF(MINUTE, UTC_TIMESTAMP(), NOW()) MINUTE + INTERVAL 330 MINUTE, '%d %b %Y %H:%i') AS received,
            (status = 'RECEIVED' AND claimed_at < NOW() - INTERVAL ${STUCK_MINUTES} MINUTE) AS stuck
       FROM acct_whatsapp_inbox
      WHERE legal_business_id = ? AND (status = 'FAILED' OR (status = 'RECEIVED' AND claimed_at < NOW() - INTERVAL ${STUCK_MINUTES} MINUTE))
      ORDER BY id DESC`,
    [businessId]);
  try {
    let rows: Row[];
    try {
      [rows] = await select(", work_done");
    } catch (e) {
      if (!isMissingColumn(e)) throw e;
      [rows] = await select(""); // before 145
    }
    return rows.map((r) => ({
      providerId: String(r.provider_message_id), from: r.from_phone == null ? null : String(r.from_phone),
      name: r.contact_name == null ? null : String(r.contact_name), text: messageText(r.payload_json),
      status: String(r.status), attempts: Number(r.attempts), lastError: r.last_error == null ? null : String(r.last_error),
      receivedAt: String(r.received), stuck: Number(r.stuck) === 1, workDone: Number(r.work_done ?? 0) === 1,
    }));
  } catch (e) {
    if (isMissingTable(e) || isMissingColumn(e)) return "needs-144";
    throw e;
  }
}

/** The words of a stored message, for the screen. */
export function messageText(payload: unknown): string | null {
  if (payload == null) return null;
  try {
    const m = JSON.parse(String(payload)) as { text?: { body?: string }; button?: { text?: string }; interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } }; type?: string };
    return m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? (m.type ? `(${m.type})` : null);
  } catch {
    return null;
  }
}

/**
 * A person asks to try a message again: takes the next attempt (any number of times) when it failed or is stuck,
 * for this company only. Returns the stored message and the attempt, or null when it is not waiting any more
 * (done meanwhile, closed, or not this company's).
 */
export async function retryByPerson(db: Queryable, businessId: number, providerId: string, userId: number): Promise<{ attempt: number; payload: unknown; contactName: string | null } | null> {
  const id = cut(providerId, 128) as string;
  return together(db, async (c) => {
    const [u] = await c.execute<ResultSetHeader>(
      `UPDATE acct_whatsapp_inbox SET status = 'RECEIVED', attempts = attempts + 1, claimed_at = NOW()
        WHERE provider_message_id = ? AND legal_business_id = ?
          AND (status = 'FAILED' OR (status = 'RECEIVED' AND claimed_at < NOW() - INTERVAL ${STUCK_MINUTES} MINUTE))`,
      [id, businessId]);
    if (u.affectedRows === 0) return null;
    const [rows] = await c.execute<Row[]>(`SELECT attempts, payload_json, contact_name FROM acct_whatsapp_inbox WHERE provider_message_id = ?`, [id]);
    const attempt = Number(rows[0].attempts);
    await history(c, id, attempt, "RECEIVED", "tried again by a person", userId);
    return { attempt, payload: rows[0].payload_json == null ? null : JSON.parse(String(rows[0].payload_json)), contactName: rows[0].contact_name == null ? null : String(rows[0].contact_name) };
  });
}

/** A person decides a waiting message needs nothing more (dealt with by hand). Kept, with who and why. */
export async function closeByPerson(db: Queryable, businessId: number, providerId: string, userId: number, note: string): Promise<boolean> {
  const id = cut(providerId, 128) as string;
  return together(db, async (c) => {
    const [u] = await c.execute<ResultSetHeader>(
      `UPDATE acct_whatsapp_inbox SET status = 'CLOSED', closed_by = ?, done_at = NOW(), note = ?
        WHERE provider_message_id = ? AND legal_business_id = ?
          AND (status = 'FAILED' OR (status = 'RECEIVED' AND claimed_at < NOW() - INTERVAL ${STUCK_MINUTES} MINUTE))`,
      [userId, cut(note, 300), id, businessId]);
    if (u.affectedRows === 1) await history(c, id, await currentAttempt(c, id), "CLOSED", note, userId);
    return u.affectedRows === 1;
  });
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D27-03): whether this company's WhatsApp number is linked, for the screen.
 * serverNumber is the WhatsApp number this server sends from (its setting WHATSAPP_PHONE_NUMBER_ID).
 */
export async function numberLink(db: Queryable, businessId: number, serverNumber: string | null, companies: number): Promise<{
  linked: string | null; serverNumber: string | null; takenByOther: boolean; canLink: boolean; held: number;
}> {
  const [mine] = await db.execute<Row[]>(`SELECT setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key = 'wa_phone_number_id'`, [businessId]);
  const linked = mine[0]?.setting_value ? String(mine[0].setting_value) : null;
  let takenByOther = false;
  let held = 0;
  if (serverNumber) {
    const [other] = await db.execute<Row[]>(`SELECT COUNT(*) AS n FROM acct_business_settings WHERE setting_key = 'wa_phone_number_id' AND setting_value = ? AND legal_business_id <> ?`, [serverNumber, businessId]);
    takenByOther = Number(other[0]?.n ?? 0) > 0;
    if (companies === 1) {
      const [h] = await db.execute<Row[]>(`SELECT COUNT(*) AS n FROM acct_whatsapp_inbox WHERE status = 'HELD' AND legal_business_id IS NULL AND phone_number_id = ?`, [serverNumber])
        .catch((e) => { if (isMissingTable(e)) return [[{ n: 0 }]] as unknown as [Row[]]; throw e; });
      held = Number(h[0]?.n ?? 0);
    }
  }
  return { linked, serverNumber, takenByOther, canLink: Boolean(serverNumber) && !linked && !takenByOther && companies === 1, held };
}

/**
 * Links this server's WhatsApp number to the company, on a server holding only that company (with several companies
 * only the server operator links numbers). Messages held because that number was not linked are given to the company as
 * FAILED (with their history line), so the owner can press Try again: none is lost. All in one transaction, under the
 * company lock. Returns how many held messages were given, or a reason it was not done.
 */
export async function linkServerNumber(db: Pool, businessId: number, serverNumber: string, userId: number): Promise<{ released: number } | { refused: string }> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [count] = await conn.execute<Row[]>(`SELECT COUNT(*) AS n FROM acct_legal_businesses`);
    if (Number(count[0].n) !== 1) { await conn.rollback(); return { refused: "This server holds more than one company, so only the server operator can link WhatsApp numbers." }; }
    const [taken] = await conn.execute<Row[]>(`SELECT legal_business_id FROM acct_business_settings WHERE setting_key = 'wa_phone_number_id' AND setting_value = ? FOR UPDATE`, [serverNumber]);
    if (taken.some((r) => Number(r.legal_business_id) !== businessId)) { await conn.rollback(); return { refused: "That WhatsApp number is already linked to another company." }; }
    await conn.execute(
      `INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value, updated_by) VALUES (?, 'wa_phone_number_id', ?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`, [businessId, serverNumber, userId]);
    const [ids] = await conn.execute<Row[]>(
      `SELECT id, attempts FROM acct_whatsapp_inbox WHERE status = 'HELD' AND legal_business_id IS NULL AND phone_number_id = ? FOR UPDATE`, [serverNumber])
      .catch((e) => { if (isMissingTable(e)) return [[]] as unknown as [Row[]]; throw e; });
    for (const r of ids) {
      await conn.execute(`UPDATE acct_whatsapp_inbox SET legal_business_id = ?, status = 'FAILED', last_error = 'Held until this WhatsApp number was linked to the company. Press Try again.' WHERE id = ?`, [businessId, r.id]);
      await conn.execute(`INSERT INTO acct_whatsapp_inbox_history (inbox_id, attempt, status, note, changed_by) VALUES (?, ?, 'FAILED', 'given to the company when its owner linked the number', ?)`, [r.id, r.attempts, userId]);
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'WHATSAPP_NUMBER_LINKED', 'BUSINESS', ?, ?)`,
      [businessId, userId, businessId, JSON.stringify({ phoneNumberId: serverNumber, heldMessagesGiven: ids.length })]);
    await conn.commit();
    return { released: ids.length };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}
