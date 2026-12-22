/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D30): the paid new-stock send, made safe before the first large send (about 1,600
 * customers). Moved out of broadcast-actions.ts so it runs on any connection and can be tested with a fake WhatsApp.
 *
 * Making the list (createBroadcast), under the company lock in one transaction:
 * - D30-01: two presses or two people at once make ONE send: the second finds the open send of the same arrivals and
 *   is taken to it; the list of customers is made inside the lock, so nobody is listed twice.
 *
 * Sending (sendNext), one message at a time:
 * - D30-02: each message is claimed under the company lock after counting today's messages (sent, being sent, and
 *   may-have-been-sent), so two pages sending at once never pass the daily limit.
 * - D30-03: just before sending, the customer is read again: no longer on file, inactive, no longer agreeing, or a
 *   different number = not sent ("Skipped", with the reason).
 * - D30-04: when WhatsApp's answer is lost, the message is "May have been sent" (UNKNOWN): never sent again by itself,
 *   counted against the daily limit, and kept out of later sends of the same arrivals. A message left "being sent"
 *   for over two minutes (the page or server stopped) becomes UNKNOWN the same way.
 * - D30-07: a deleted customer no longer stops the list (it is skipped, not left waiting forever); a send with any
 *   "Not sent" or "May have been sent" ends as "Finished with problems" (PROBLEMS), not "Done", and the arrivals stay
 *   on New stock so a later send reaches the ones not reached (never those that may have got it).
 */
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { eventKey, firstName, isBlockingCode, whatsappDigits } from "./broadcast-math.ts";
import type { SendResult } from "./bot/send.ts";
import type { CardValues } from "./bot/template-shape.ts";

type Row = RowDataPacket & Record<string, string | number | null>;
type Queryable = Pool | PoolConnection;

export const ALL_ARRIVALS = "NEW_STOCK_ALL";
/** A send as swipeable cards: one card per product (owner 22 Dec 2026). */
export const CARDS = "NEW_STOCK_CARDS";
export const STALE_MINUTES = 2;
export const UNKNOWN_REASON = "No answer from WhatsApp: it may have been sent, so it is not sent again";

export type Arrival = { productId: number; label: string; imageId: number | null; many: boolean; eventIds: number[] };
export type Audience = (conn: PoolConnection, businessId: number, eventIds: number[]) => Promise<{ todo: { id: number; name: string; phone: string }[]; alreadyGot: number }>;

export type CreateResult = { ok: true; id: number } | { ok: false; why: "nobody" | "changed" } | { ok: false; why: "open"; id: number };

/** Makes the list for these arrivals, once. expectedCount: the number the owner saw and confirmed. */
export async function createBroadcast(pool: Pool, o: {
  businessId: number; userId: number; arrival: Arrival; template: string; language: string; expectedCount: number; audience: Audience;
  /** true: swipeable cards (kind NEW_STOCK_CARDS). Added 22 Dec 2026. */
  cards?: boolean;
}): Promise<CreateResult> {
  const key = eventKey(o.arrival.eventIds);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [o.businessId]);
    const [open] = await conn.execute<Row[]>(
      `SELECT id FROM acct_wa_broadcasts WHERE legal_business_id = ? AND event_key = ? AND status = 'SENDING' ORDER BY id DESC LIMIT 1`, [o.businessId, key]);
    if (open[0]) { await conn.commit(); return { ok: false, why: "open", id: Number(open[0].id) }; }
    const aud = await o.audience(conn, o.businessId, o.arrival.eventIds);
    if (aud.todo.length === 0) { await conn.commit(); return { ok: false, why: "nobody" }; }
    if (aud.todo.length !== o.expectedCount) { await conn.commit(); return { ok: false, why: "changed" }; }
    const [res] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_wa_broadcasts (legal_business_id, kind, product_id, event_ids, event_key, template_name, language_code, image_media_id, product_label, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [o.businessId, o.cards ? CARDS : o.arrival.many ? ALL_ARRIVALS : "NEW_STOCK", o.arrival.productId, o.arrival.eventIds.join(","), key, o.template, o.language,
        o.arrival.imageId, o.arrival.label.slice(0, 200), o.userId]);
    const id = res.insertId;
    for (let i = 0; i < aud.todo.length; i += 300) {
      const part = aud.todo.slice(i, i + 300);
      const [ins] = await conn.execute<ResultSetHeader>(
        `INSERT INTO acct_wa_broadcast_recipients (broadcast_id, legal_business_id, customer_id, event_key, phone) VALUES ${part.map(() => "(?, ?, ?, ?, ?)").join(", ")}`,
        part.flatMap((c) => [id, o.businessId, c.id, key, c.phone]));
      if (ins.affectedRows !== part.length) throw new Error(`Listed ${ins.affectedRows} of ${part.length} customers`);
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'WA_BROADCAST_STARTED', 'BROADCAST', ?, ?)`,
      [o.businessId, o.userId, id, JSON.stringify({ customers: aud.todo.length, template: o.template })]);
    await conn.commit();
    return { ok: true, id };
  } catch (error) {
    await conn.rollback().catch(() => undefined);
    throw error;
  } finally {
    conn.release();
  }
}

export type BatchResult = { state: "more" | "done" | "limit" | "stopped"; sent: number; failed: number; unknown: number; left: number; message?: string };
/**
 * Sends one message. values: what goes into the template's fill-ins (filled as the approved template asks, see
 * template-shape.ts). stop: nothing was sent and the list must stop (for example the template cannot be read or filled):
 * the person goes back to waiting, not "Not sent". (21 Dec 2026, owner's error #132012.)
 */
export type Sender = (digits: string, template: string, language: string, values: { firstName: string; products: string; link: string; location?: string; cards?: CardValues[] }, imageUrl: string) => Promise<SendResult & { stop?: boolean }>;

/*
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, owner: photos as swipeable cards): the products of a send's arrivals, newest first, each with
 * its photo and its own shop link; only products on the online shop with a JPEG or PNG photo (the same rule as when the
 * send was made). Read once per batch so every customer of the batch gets the same cards.
 */
export async function arrivalCards(q: Queryable, businessId: number, eventIds: number[], shopBase: string): Promise<CardValues[]> {
  if (eventIds.length === 0) return [];
  const [rows] = await q.execute<Row[]>(
    `SELECT p.id, p.product_name,
            (SELECT m.id FROM acct_product_media m WHERE m.legal_business_id = p.legal_business_id AND m.product_id = p.id AND m.status = 'ACTIVE'
                AND m.media_type = 'IMAGE' AND m.mime_type IN ('image/jpeg','image/png') ORDER BY m.is_cover DESC, m.sort_order, m.id LIMIT 1) AS image_id,
            MAX(e.id) AS newest
       FROM acct_stock_events e JOIN acct_products p ON p.legal_business_id = e.legal_business_id AND p.id = e.product_id
      WHERE e.legal_business_id = ? AND e.id IN (${eventIds.map(() => "?").join(",")}) AND p.show_in_shop = 1
      GROUP BY p.id, p.product_name ORDER BY newest DESC`, [businessId, ...eventIds]);
  return rows.filter((r) => r.image_id != null).map((r) => ({
    productName: String(r.product_name), link: `${shopBase}/shop/${Number(r.id)}`, imageUrl: `${shopBase}/api/shop/media/${Number(r.image_id)}`,
  }));
}

/** Gives a time to "May have been sent" rows that have none (made by release 2026-12-21-g), so they count today. */
async function giveTimes(q: Queryable, businessId: number): Promise<void> {
  await q.execute(`UPDATE acct_wa_broadcast_recipients SET sent_at = NOW() WHERE legal_business_id = ? AND status = 'UNKNOWN' AND sent_at IS NULL`, [businessId]);
}

/** Today's messages that count against the daily limit: sent, being sent, and may-have-been-sent. */
/*
 * Change (22 Dec 2026, review D31-03 retest): a message made "May have been sent" from an old row with no sending time
 * now gets the time it was found (sent_at = COALESCE(sent_at, NOW())), so it counts against that day's limit. Before:
 * with no time it was never counted. Rows already made so (by release 2026-12-21-g) are given that time by settle and
 * sendNext.
 */
export async function countedToday(q: Queryable, businessId: number): Promise<number> {
  const [r] = await q.execute<Row[]>(
    `SELECT COUNT(*) AS n FROM acct_wa_broadcast_recipients
      WHERE legal_business_id = ? AND status IN ('SENT','SENDING','UNKNOWN') AND sent_at >= CURDATE()`, [businessId]);
  return Number(r[0]?.n ?? 0);
}

async function leftOf(q: Queryable, broadcastId: number): Promise<number> {
  const [r] = await q.execute<Row[]>(`SELECT COUNT(*) AS n FROM acct_wa_broadcast_recipients WHERE broadcast_id = ? AND status IN ('QUEUED','SENDING')`, [broadcastId]);
  return Number(r[0].n);
}

/** Claims the next message under the company lock, if today's limit allows. */
async function claim(pool: Pool, businessId: number, broadcastId: number, dailyMax: number): Promise<{ id: number; customerId: number; phone: string } | "limit" | null> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    // Review D31-02 (21 Dec 2026): first whether anyone is waiting, then the limit. Before: the limit came first, so a
    // list whose last message used the day's last place stayed "not finished" with nobody waiting.
    const [next] = await conn.execute<Row[]>(
      `SELECT id, customer_id, phone FROM acct_wa_broadcast_recipients WHERE broadcast_id = ? AND legal_business_id = ? AND status = 'QUEUED' ORDER BY id LIMIT 1 FOR UPDATE`,
      [broadcastId, businessId]);
    if (!next[0]) { await conn.commit(); return null; }
    if (dailyMax <= 0 || (await countedToday(conn, businessId)) >= dailyMax) { await conn.commit(); return "limit"; }
    await conn.execute(`UPDATE acct_wa_broadcast_recipients SET status = 'SENDING', sent_at = NOW() WHERE id = ? AND status = 'QUEUED'`, [Number(next[0].id)]);
    await conn.commit();
    return { id: Number(next[0].id), customerId: Number(next[0].customer_id), phone: String(next[0].phone) };
  } catch (error) {
    await conn.rollback().catch(() => undefined);
    throw error;
  } finally {
    conn.release();
  }
}

/** Sends up to `batch` messages of one list. The page calls it again while the state is "more". */
export async function sendNext(pool: Pool, o: {
  businessId: number; broadcastId: number; dailyMax: number; shopBase: string; send: Sender; batch?: number; pauseMs?: number;
  /** The shop's place and map link (Set-up > Brand), for a template's location fill-in. Added 22 Dec 2026. */
  location?: string;
}): Promise<BatchResult> {
  const [bc] = await pool.execute<Row[]>(
    `SELECT id, kind, product_id, event_ids, template_name, language_code, image_media_id, product_label, status
       FROM acct_wa_broadcasts WHERE legal_business_id = ? AND id = ?`, [o.businessId, o.broadcastId]);
  if (!bc[0]) return { state: "stopped", sent: 0, failed: 0, unknown: 0, left: 0, message: "List not found." };
  // A message left "being sent" for a while: the page or server stopped after claiming it. It may have gone out.
  await pool.execute(
    `UPDATE acct_wa_broadcast_recipients SET status = 'UNKNOWN', error_reason = ?, sent_at = COALESCE(sent_at, NOW())
      WHERE broadcast_id = ? AND status = 'SENDING' AND (sent_at IS NULL OR sent_at < NOW() - INTERVAL ${STALE_MINUTES} MINUTE)`,
    [UNKNOWN_REASON, o.broadcastId]);
  await giveTimes(pool, o.businessId);
  // Review D31-03 (21 Dec 2026): the earlier version claimed a message ("SENDING") without a time; such a row left by an
  // interrupted send now becomes "May have been sent" too (above: sent_at IS NULL), never sent again by itself.

  const b = bc[0];
  const link = String(b.kind) === ALL_ARRIVALS || String(b.kind) === CARDS ? `${o.shopBase}/shop` : `${o.shopBase}/shop/${Number(b.product_id)}`;
  const image = `${o.shopBase}/api/shop/media/${Number(b.image_media_id)}`;
  const cards = String(b.kind) === CARDS
    ? await arrivalCards(pool, o.businessId, String(b.event_ids).split(",").map(Number).filter((n) => n > 0), o.shopBase)
    : undefined;
  let sent = 0, failed = 0, unknown = 0;
  const skip = (id: number, why: string) =>
    pool.execute(`UPDATE acct_wa_broadcast_recipients SET status = 'SKIPPED', error_reason = ? WHERE id = ? AND status = 'SENDING'`, [why, id]);

  for (let i = 0; i < (o.batch ?? 8); i += 1) {
    const c = await claim(pool, o.businessId, o.broadcastId, o.dailyMax);
    if (c === "limit") {
      return { state: "limit", sent, failed, unknown, left: await leftOf(pool, o.broadcastId),
        message: o.dailyMax > 0 ? `Today's limit of ${o.dailyMax} messages is reached. Continue tomorrow from this page.` : "Set the daily limit on the Chatbot page first." };
    }
    if (c === null) break;
    const [cust] = await pool.execute<Row[]>(
      `SELECT full_name, phone, status, whatsapp_opt_in FROM acct_customers WHERE legal_business_id = ? AND id = ?`, [o.businessId, c.customerId]);
    const who = cust[0];
    const digits = whatsappDigits(c.phone);
    if (!who) { await skip(c.id, "Customer no longer on file"); continue; }
    if (String(who.status) !== "ACTIVE") { await skip(c.id, "Customer is inactive"); continue; }
    if (Number(who.whatsapp_opt_in) !== 1) { await skip(c.id, "No longer agreed to messages"); continue; }
    if (String(who.phone) !== c.phone || !digits) { await skip(c.id, "Mobile number changed since the list was made"); continue; }

    const r = await o.send(digits, String(b.template_name), String(b.language_code), { firstName: firstName(String(who.full_name)), products: String(b.product_label), link, location: o.location, cards }, image);
    if (r.stop) {
      await pool.execute(`UPDATE acct_wa_broadcast_recipients SET status = 'QUEUED', sent_at = NULL WHERE id = ? AND status = 'SENDING'`, [c.id]);
      return { state: "stopped", sent, failed, unknown, left: await leftOf(pool, o.broadcastId), message: `Nothing more was sent: ${r.reason ?? "the template could not be used"}` };
    }
    if (r.ok) {
      sent += 1;
      await pool.execute(`UPDATE acct_wa_broadcast_recipients SET status = 'SENT', wa_message_id = ?, sent_at = NOW(), error_reason = NULL WHERE id = ? AND status IN ('SENDING','UNKNOWN')`, [r.id ?? null, c.id]);
    } else if (r.uncertain) {
      unknown += 1;
      await pool.execute(`UPDATE acct_wa_broadcast_recipients SET status = 'UNKNOWN', error_reason = ?, sent_at = COALESCE(sent_at, NOW()) WHERE id = ? AND status = 'SENDING'`, [UNKNOWN_REASON, c.id]);
    } else {
      failed += 1;
      await pool.execute(`UPDATE acct_wa_broadcast_recipients SET status = 'FAILED', error_code = ?, error_reason = ? WHERE id = ? AND status = 'SENDING'`,
        [r.code ?? null, (r.reason ?? "Not sent").slice(0, 300), c.id]);
      if (isBlockingCode(r.code)) {
        return { state: "stopped", sent, failed, unknown, left: await leftOf(pool, o.broadcastId), message: `WhatsApp refused: ${r.reason ?? "check the template and keys"}. Nothing more was sent.` };
      }
    }
    if (o.pauseMs) await new Promise((res) => setTimeout(res, o.pauseMs));
  }

  const left = await leftOf(pool, o.broadcastId);
  if (left > 0) return { state: "more", sent, failed, unknown, left };
  return finish(pool, o.businessId, o.broadcastId, { sent, failed, unknown });
}

/**
 * Review D31-02 and D31-03 (21 Dec 2026): a list still "sending" with nobody waiting (stuck at exactly the daily limit
 * by the earlier version, or with old rows "being sent" left by an interruption) is closed when its page is opened:
 * old interrupted rows become "May have been sent", then Done or Finished with problems. Nothing is sent here.
 */
export async function settle(pool: Pool, businessId: number, broadcastId: number): Promise<void> {
  const [bc] = await pool.execute<Row[]>(`SELECT status FROM acct_wa_broadcasts WHERE legal_business_id = ? AND id = ?`, [businessId, broadcastId]);
  await giveTimes(pool, businessId);
  if (!bc[0] || String(bc[0].status) !== "SENDING") return;
  await pool.execute(
    `UPDATE acct_wa_broadcast_recipients SET status = 'UNKNOWN', error_reason = ?, sent_at = COALESCE(sent_at, NOW())
      WHERE broadcast_id = ? AND legal_business_id = ? AND status = 'SENDING' AND (sent_at IS NULL OR sent_at < NOW() - INTERVAL ${STALE_MINUTES} MINUTE)`,
    [UNKNOWN_REASON, broadcastId, businessId]);
  if ((await leftOf(pool, broadcastId)) === 0) await finish(pool, businessId, broadcastId, { sent: 0, failed: 0, unknown: 0 });
}

/** Closes a list with nothing left: Done only when nothing failed and nothing may have been sent. */
async function finish(pool: Pool, businessId: number, broadcastId: number, run: { sent: number; failed: number; unknown: number }): Promise<BatchResult> {
  const [t] = await pool.execute<Row[]>(
    `SELECT SUM(status = 'SENT') AS sent, SUM(status = 'FAILED') AS failed, SUM(status = 'UNKNOWN') AS unknown
       FROM acct_wa_broadcast_recipients WHERE broadcast_id = ?`, [broadcastId]);
  const all = { sent: Number(t[0].sent ?? 0), failed: Number(t[0].failed ?? 0), unknown: Number(t[0].unknown ?? 0) };
  const clean = all.failed === 0 && all.unknown === 0;
  await pool.execute(`UPDATE acct_wa_broadcasts SET status = ? WHERE id = ? AND legal_business_id = ?`, [clean ? "DONE" : "PROBLEMS", broadcastId, businessId]);
  if (clean && all.sent > 0) {
    const [bc] = await pool.execute<Row[]>(`SELECT event_ids FROM acct_wa_broadcasts WHERE id = ?`, [broadcastId]);
    const ids = String(bc[0]?.event_ids ?? "").split(",").map(Number).filter((n) => n > 0);
    if (ids.length) {
      await pool.execute(`UPDATE acct_stock_events SET status = 'SHARED', shared_at = NOW() WHERE legal_business_id = ? AND status = 'NEW' AND id IN (${ids.map(() => "?").join(",")})`, [businessId, ...ids]);
    }
  }
  return {
    state: "done", ...run, left: 0,
    message: clean ? undefined : `Finished with problems: ${all.failed} not sent, ${all.unknown} may have been sent. The new arrivals stay on New stock; a later send goes only to those not reached.`,
  };
}

export type Summary = { total: number; waiting: number; sent: number; delivered: number; failed: number; unknown: number; skipped: number };

/** Counts of one list over every person on it (review D30-08: never from a limited page of rows). */
export async function broadcastSummary(q: Queryable, businessId: number, broadcastId: number): Promise<Summary> {
  const [[t]] = await q.execute<Row[]>(
    `SELECT COUNT(*) AS total, SUM(r.status IN ('QUEUED','SENDING')) AS waiting, SUM(r.status = 'SENT') AS sent,
            SUM(r.status = 'SENT' AND d.status IN ('delivered','read')) AS delivered,
            SUM(r.status = 'FAILED' OR (r.status = 'SENT' AND d.status = 'failed')) AS failed,
            SUM(r.status = 'UNKNOWN') AS unknown, SUM(r.status = 'SKIPPED') AS skipped
       FROM acct_wa_broadcast_recipients r LEFT JOIN acct_wa_delivery d ON d.wa_message_id = r.wa_message_id
      WHERE r.broadcast_id = ? AND r.legal_business_id = ?`, [broadcastId, businessId]);
  const n = (v: unknown) => Number(v ?? 0);
  return { total: n(t.total), waiting: n(t.waiting), sent: n(t.sent), delivered: n(t.delivered), failed: n(t.failed), unknown: n(t.unknown), skipped: n(t.skipped) };
}
