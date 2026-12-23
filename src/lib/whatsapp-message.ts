/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D25-F02): what one incoming WhatsApp message does, moved here from the webhook so the
 * webhook and the "Try again" button on the screen "Incoming WhatsApp messages" run exactly the same steps.
 * Before: the steps lived inside the webhook only, and a message that failed could not be run again.
 * Now: handleWhatsAppMessage(businessId, message, contactName, attempt) runs them and throws when one fails, so the
 * caller records the attempt as FAILED; on a later attempt (attempt > 1) every step is one that does its work once
 * (see whatsapp-inbox.ts), so nothing is made twice.
 */
import "server-only";

import { db } from "@/lib/db";
import { findReporterByPhone, saveStockDrafts } from "@/lib/stock-drafts";
import { handleIncoming } from "@/lib/bot/handle";
import { botConfigured, sendWhatsAppReply } from "@/lib/bot/send";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { optWord } from "@/lib/broadcast-math";
import { loadBrand } from "@/lib/brand";
import { recordWhatsAppPunch } from "@/lib/attendance-data";
import { staffMessageToDraft } from "@/lib/ai/staff-whatsapp";
import { acceptLetterOnWhatsApp } from "@/lib/letter-send";
import { handleEcho } from "@/lib/bot/handle";
import { businessIdForWhatsAppNumber } from "@/lib/tenant";
import { claimMessage, companyForMessage, failMessage, finishMessage, MAX_ATTEMPTS, type ClaimResult } from "@/lib/whatsapp-inbox";

export type IncomingMessage = {
  id?: string;
  from?: string;
  type?: string;
  timestamp?: string;
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: { type?: string; button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
};

/*
 * Author: Ravi Shanker Vidapalapati
 * Change (21 Dec 2026, review D26-04): the work a message asks for and the reply to it are tracked apart. Before: each
 * step sent its own reply and ignored WhatsApp refusing it, so a message counted as done even when the staff member was
 * never told. Now: the step returns its reply; once the work is saved the inbox records it (work_done, reply_text,
 * migration 145); then the reply is sent, and a refusal throws, so the attempt is FAILED and the next attempt only sends
 * the kept reply again: the expense, attendance or acceptance is not done twice. The customer chatbot keeps its own
 * conversation and replies (not covered here).
 */
export async function handleWhatsAppMessage(BUSINESS_ID: number, message: IncomingMessage & { from: string }, contactName: string | null, attempt = 1,
  options: { forceReply?: boolean } = {}): Promise<void> {
  // Read the words whether the person typed them or tapped a quick-reply/list option, so IN and
  // OUT are recognised in every case. A photo or voice note still has no text.
  const text =
    message.type === "text"
      ? (message.text?.body ?? null)
      : message.type === "button"
        ? (message.button?.text ?? message.button?.payload ?? null)
        : message.type === "interactive"
          ? (message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title ?? null)
          : null;
  // Keep the last message received, so the Attendance register can show what actually arrived.
  await noteLastIncoming(BUSINESS_ID, message.from, message.type ?? "?", text).catch(() => {});
  const earlier = message.id && attempt > 1 ? await workAlreadyDone(BUSINESS_ID, message.id) : null;
  let reply: string | null;
  if (earlier) {
    // The work was saved on an earlier attempt: only its reply may still be to send (never twice: see sendReply).
    if (earlier.repliedAt) return;
    reply = earlier.reply;
  } else {
    const outcome = await doWork(BUSINESS_ID, message, text, contactName, attempt);
    if (outcome === "chatbot") return;
    reply = outcome.reply;
    if (message.id) await markWorkDone(BUSINESS_ID, message.id, reply);
  }
  if (reply) await sendReply(BUSINESS_ID, message.from, reply, message.id ?? null, options.forceReply === true, attempt);
}

/** Does what the message asks and returns the reply to send (null: none), or "chatbot" when the chatbot answered it. */
async function doWork(BUSINESS_ID: number, message: IncomingMessage & { from: string }, text: string | null, contactName: string | null, attempt: number): Promise<{ reply: string | null } | "chatbot"> {
  // What a tapped button sends back (I accept on a staff letter carries LACCEPT:<id>).
  const replyId =
    message.type === "button" ? (message.button?.payload ?? null)
    : message.type === "interactive" ? (message.interactive?.button_reply?.id ?? message.interactive?.list_reply?.id ?? null)
    : null;
  // A staff member accepting a letter sent to them (button or "I accept").
  const accepted = await acceptLetterOnWhatsApp(BUSINESS_ID, message.from, replyId, text, message.id ?? null);
  if (accepted) return { reply: accepted };
  // STOP / START about offer messages work even when the bot is off.
  const word = optWord(text);
  if (word) return { reply: await handleOptWord(BUSINESS_ID, message.from, word) };
  // Staff attendance: IN / OUT from the WhatsApp number saved on the staff record.
  const punchReply = await recordWhatsAppPunch(BUSINESS_ID, message.from, text, message.timestamp ? Number(message.timestamp) : null);
  if (punchReply) return { reply: punchReply };
  const reporter = text ? await findReporterByPhone(db, BUSINESS_ID, message.from) : null;
  if (reporter && text) {
    await saveStockDrafts({
      businessId: BUSINESS_ID,
      source: "WHATSAPP",
      reporter,
      text,
      waMessageId: message.id ?? null,
    });
    return { reply: null };
  }
  // Staff writing in plain words ("received 10 Kanchi sarees from Ravi Silks", "spent 200 on auto"):
  // the assistant turns it into a draft for the owner to approve, and replies in a line.
  if (text) {
    const staffReply = await staffMessageToDraft(BUSINESS_ID, message.from, text, message.id ?? null, attempt);
    if (staffReply) return { reply: staffReply };
  }
  await handleIncoming(BUSINESS_ID, { from: message.from, text, id: message.id ?? null, name: contactName, attempt });
  return "chatbot";
}

/** The work of this message saved on an earlier attempt, with the reply kept for it (null: not done yet, or before 145). */
async function workAlreadyDone(businessId: number, providerId: string): Promise<{ reply: string | null; repliedAt: unknown; sendingAt: unknown } | null> {
  const read = (cols: string) => db.execute<import("mysql2").RowDataPacket[]>(
    `SELECT work_done, reply_text, ${cols} FROM acct_whatsapp_inbox WHERE provider_message_id = ? AND legal_business_id = ?`, [providerId.slice(0, 128), businessId]);
  try {
    let rows: import("mysql2").RowDataPacket[];
    try { [rows] = await read("replied_at, reply_sending_at"); }
    catch (e) { if (!isMissingColumn(e)) throw e; [rows] = await read("replied_at, NULL AS reply_sending_at"); } // before 147
    return rows[0] && Number(rows[0].work_done) === 1
      ? { reply: rows[0].reply_text == null ? null : String(rows[0].reply_text), repliedAt: rows[0].replied_at ?? null, sendingAt: rows[0].reply_sending_at ?? null }
      : null;
  } catch (e) {
    if (isMissingColumn(e) || isMissingTable(e)) return null;
    throw e;
  }
}

async function markWorkDone(businessId: number, providerId: string, reply: string | null): Promise<void> {
  await db.execute(
    // Review D29-03 retest (21 Dec 2026): the first saved work's reply stands; a later (older) attempt does not overwrite it.
    `UPDATE acct_whatsapp_inbox SET work_done = 1, reply_text = ? WHERE provider_message_id = ? AND legal_business_id = ? AND COALESCE(work_done, 0) = 0`,
    [reply, providerId.slice(0, 128), businessId]).catch((e) => { if (!isMissingColumn(e) && !isMissingTable(e)) throw e; });
}

/**
 * Sends the reply, once.
 * Change (21 Dec 2026, review D27-02): before sending, the message is marked "sending" (reply_sending_at, migration
 * 147), only if it was neither sent nor being sent. Before: a reply WhatsApp had accepted was sent again when the app
 * stopped before the message was marked done. Now:
 *  - already accepted (replied_at): nothing is sent again;
 *  - marked "sending" by an earlier attempt that never learnt the outcome: it is not known whether it went, so it is
 *    not sent again by itself: the attempt fails with that reason, and the owner decides with "Send the reply again"
 *    (force), after checking with the person;
 *  - WhatsApp refused it (certainly not sent): the mark is taken off and the next attempt sends it;
 *  - WhatsApp could not be reached or did not answer in time: uncertain, handled as the second case.
 * Before migration 147 there is no mark and the reply is sent as with 145.
 */
/*
 * Author: Ravi Shanker Vidapalapati
 * Change (21 Dec 2026, review D29-03): only the attempt that still owns an open message may reply. Before: the
 * "sending" mark was taken whatever the message's state, so an older, slow attempt could send its reply after the owner
 * had closed the message (or after a newer attempt took it over). Now: the mark is taken only while the message is
 * still being handled (RECEIVED) by this same attempt; a closed, finished or taken-over message is not replied to by
 * this attempt (it ends quietly: the owner's close, or the newer attempt, stands). A message not in the inbox at all
 * (older flows) is replied to as before.
 */
export class SupersededAttempt extends Error {}
async function sendReply(businessId: number, to: string, reply: string, providerId: string | null, force = false, attempt: number | null = null): Promise<void> {
  // Sending not set up on this server: the reply cannot go, so the message is not called done (it says why on the screen).
  if (!botConfigured()) throw new Error("WhatsApp sending is not set up on this server, so the reply could not be sent. The work itself is saved.");
  const id = providerId?.slice(0, 128) ?? null;
  let marked = false;
  if (id) {
    try {
      const [r] = await db.execute<import("mysql2").ResultSetHeader>(
        `UPDATE acct_whatsapp_inbox SET reply_sending_at = NOW() WHERE provider_message_id = ? AND legal_business_id = ? AND replied_at IS NULL AND ${force ? "1 = 1" : "reply_sending_at IS NULL"}
            AND status = 'RECEIVED'${attempt !== null ? " AND attempts = ?" : ""}`,
        attempt !== null ? [id, businessId, attempt] : [id, businessId]);
      if (r.affectedRows === 1) marked = true;
      else {
        const [rows] = await db.execute<import("mysql2").RowDataPacket[]>(
          `SELECT replied_at, reply_sending_at, status, attempts FROM acct_whatsapp_inbox WHERE provider_message_id = ? AND legal_business_id = ?`, [id, businessId]);
        if (Array.isArray(rows) && rows[0]?.replied_at) return; // already accepted by WhatsApp
        if (Array.isArray(rows) && rows[0] && (String(rows[0].status) !== "RECEIVED" || (attempt !== null && Number(rows[0].attempts) !== attempt))) {
          throw new SupersededAttempt("This message was closed or taken over by a newer attempt; this attempt sends nothing.");
        }
        if (Array.isArray(rows) && rows[0]?.reply_sending_at) throw new Error(REPLY_UNKNOWN);
        // No row at all (a message not in the inbox): sent without a mark, as before 147.
      }
    } catch (e) {
      if (!isMissingColumn(e) && !isMissingTable(e)) throw e; // before 147: no mark
    }
  }
  const sent = await sendWhatsAppReply(to, reply);
  if (!sent.ok) {
    if (sent.uncertain) throw new Error(REPLY_UNKNOWN);
    // Review D29-03 retest (21 Dec 2026): only this attempt's own mark is cleared, and only while it still owns the
    // message. Before: an older attempt's refusal cleared the "sending" mark of a newer attempt that was sending.
    if (id && marked) {
      await db.execute(
        `UPDATE acct_whatsapp_inbox SET reply_sending_at = NULL WHERE provider_message_id = ? AND legal_business_id = ? AND replied_at IS NULL AND status = 'RECEIVED'${attempt !== null ? " AND attempts = ?" : ""}`,
        attempt !== null ? [id, businessId, attempt] : [id, businessId]).catch(() => {});
    }
    throw new Error("WhatsApp did not accept the reply. The work itself is saved; only the reply will be sent again.");
  }
  if (id) {
    await db.execute(`UPDATE acct_whatsapp_inbox SET replied_at = NOW() WHERE provider_message_id = ? AND legal_business_id = ?`, [id, businessId])
      .catch((e) => { if (!isMissingColumn(e) && !isMissingTable(e)) throw e; });
  }
}

/** Shown on "Incoming WhatsApp messages" when it is not known whether the reply went. */
export const REPLY_UNKNOWN = "The reply may already have been sent (the app stopped, or WhatsApp did not answer, while sending). Check with the person; press Send the reply again only if they did not get it.";

/**
 * Remember the last message a company received: who from, what kind, and the words in it. Shown on the
 * Attendance register so the owner can see exactly what a staff member's IN or OUT arrived as. Kept in
 * the settings table, so no database change is needed.
 */
async function noteLastIncoming(businessId: number, from: string, type: string, text: string | null) {
  const phone = from.replace(/\D/g, "").slice(-10);
  const when = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " ");
  const value = `${when}|${phone}|${type}|${(text ?? "").slice(0, 60)}`;
  await db.execute(
    `INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value, updated_by)
     VALUES (?, 'wa_last_incoming', ?, NULL) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [businessId, value]
  );
}

/** A customer replied STOP or START: change their offers tick; returns the answer to send (sent by sendReply). */
async function handleOptWord(BUSINESS_ID: number, from: string, word: "STOP" | "START"): Promise<string | null> {
  const shop = (await loadBrand(BUSINESS_ID)).shopName;
  const phone = from.replace(/\D/g, "").slice(-10);
  if (phone.length !== 10) return null;
  const [found] = await db.execute<import("mysql2").RowDataPacket[]>(
    `SELECT id FROM acct_customers WHERE legal_business_id = ? AND phone = ?`, [BUSINESS_ID, phone]);
  if (word === "STOP") {
    try {
      await db.execute(`UPDATE acct_customers SET whatsapp_opt_in = 0, whatsapp_opted_out_at = NOW() WHERE legal_business_id = ? AND phone = ?`, [BUSINESS_ID, phone]);
    } catch {
      await db.execute(`UPDATE acct_customers SET whatsapp_opt_in = 0 WHERE legal_business_id = ? AND phone = ?`, [BUSINESS_ID, phone]);
    }
    return `You will not get offer messages from ${shop} any more. Reply START if you want them again.`;
  } else if (found.length) {
    try {
      await db.execute(`UPDATE acct_customers SET whatsapp_opt_in = 1, whatsapp_opted_out_at = NULL WHERE legal_business_id = ? AND phone = ?`, [BUSINESS_ID, phone]);
    } catch {
      await db.execute(`UPDATE acct_customers SET whatsapp_opt_in = 1 WHERE legal_business_id = ? AND phone = ?`, [BUSINESS_ID, phone]);
    }
    return `Thank you. You will get new-stock messages from ${shop}. Reply STOP any time to stop them.`;
  }
  return null;
}

export type Incoming = {
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
        messages?: IncomingMessage[];
        message_echoes?: Array<{ to?: string }>;
        statuses?: Array<{ id?: string; status?: string; errors?: Array<{ code?: number; title?: string; message?: string }> }>;
      };
    }>;
  }>;
};

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (21 Dec 2026, review D25-F02): the webhook's loop over one delivery from WhatsApp, moved here from the route
 * unchanged in its steps so it can be tested through the real database routines. Returns true when WhatsApp should be
 * asked to deliver again (a message could not be recorded, or failed below the attempt limit).
 */
export async function processWebhook(body: Incoming): Promise<boolean> {
  let askAgain = false;
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (20 Dec 2026, review D25-09): the company comes from the WhatsApp number the message came to. Before: when
       * that link was missing or could not be read, the message went to the default company. Now: the default is used
       * only when the server holds one company; otherwise the messages are recorded as held and not handled.
       * Change (21 Dec 2026, review D27-03): no default at all: only a linked number decides (companyForMessage). An
       * unlinked number's messages are held until the owner links it (one-company server) or the operator assigns them.
       */
      const phoneNumberId = change.value?.metadata?.phone_number_id ?? null;
      let lookupFailed = false;
      const linked = await businessIdForWhatsAppNumber(phoneNumberId).catch((e) => { console.error("WhatsApp company lookup failed:", e); lookupFailed = true; return null; });
      const company = companyForMessage(linked, lookupFailed);
      if (company === null) {
        for (const message of change.value?.messages ?? []) {
          // Review D26-03 (21 Dec 2026): held for a passing failure, WhatsApp is asked to deliver it again (it is then
          // handled once the company is known); held because the number is linked to no company, it waits for the operator.
          const passing = lookupFailed;
          if (message.id) await claimMessage(db, { businessId: null, providerId: message.id, phoneNumberId, from: message.from ?? null, payload: message,
            note: passing ? "company lookup failed" : "no company linked to this WhatsApp number", holdReason: passing ? "LOOKUP_FAILED" : "UNLINKED" })
            .catch((e) => { console.error("Held message not recorded:", e); askAgain = true; });
          if (passing) askAgain = true;
        }
        continue;
      }
      const BUSINESS_ID = company;
      for (const echo of change.value?.message_echoes ?? []) {
        // A person answered from the phone: the bot steps back.
        if (!echo.to) continue;
        try { await handleEcho(BUSINESS_ID, echo.to); } catch (error) { console.error("Echo failed:", error); }
      }
      for (const st of change.value?.statuses ?? []) {
        if (!st.id || !st.status) continue;
        try { await saveDelivery(st.id, st.status, st.errors?.[0]); } catch (error) { console.error("Delivery status failed:", error); }
      }
      for (const message of change.value?.messages ?? []) {
        if (!message.from) continue;
        /*
         * Author: Ravi Shanker Vidapalapati
         * Change (20 Dec 2026, review D25: AI-02 / D25-04): each message is recorded once by its WhatsApp id before it is
         * handled; a repeat delivery is skipped.
         * Change (21 Dec 2026, review D25-F02): the message itself is kept with it, and a delivery of a message whose
         * earlier attempt failed (or is stuck) is a new attempt, not a repeat. Before: a failed message was skipped for
         * ever, and a message that could not be recorded still got "200 OK", so WhatsApp never sent it again.
         * Now: a message that cannot be recorded, or fails below the attempt limit, makes this answer an error (500), so
         * WhatsApp delivers it again; after the limit it waits on "Incoming WhatsApp messages" for a person.
         */
        const contactName = change.value?.contacts?.find((c) => c.wa_id === message.from)?.profile?.name ?? null;
        let claimed: ClaimResult = { claim: "no-inbox", attempt: 1 };
        if (message.id) {
          try { claimed = await claimMessage(db, { businessId: BUSINESS_ID, providerId: message.id, phoneNumberId, from: message.from, payload: message, contactName }); }
          catch (e) { console.error("WhatsApp message not recorded, asking WhatsApp to deliver it again:", e); askAgain = true; continue; }
          if (claimed.claim === "repeat") continue;
          if (claimed.claim === "no-inbox") claimed = { claim: "no-inbox", attempt: 1 };
        }
        try {
          await handleWhatsAppMessage(BUSINESS_ID, { ...message, from: message.from }, contactName, claimed.attempt);
          if (message.id) await finishMessage(db, message.id, claimed.attempt).catch((e) => console.error("Inbox finish failed:", e));
        } catch (error) {
          // Review D29-03: an attempt that lost the message (closed by the owner, or a newer attempt) ends quietly.
          if (error instanceof SupersededAttempt) continue;
          console.error("WhatsApp message failed:", error);
          if (message.id) {
            await failMessage(db, message.id, claimed.attempt, error).catch((e) => { console.error("Inbox fail not recorded:", e); askAgain = true; });
            // Not yet at the limit: answer WhatsApp with an error, so it delivers the message again (a controlled retry).
            if (claimed.attempt < MAX_ATTEMPTS) askAgain = true;
          }
        }
      }
    }
  }

  return askAgain;
}

const RANK = ["sent", "delivered", "read", "failed"];

/** Meta tells us afterwards whether a message was delivered, read or failed. Remember the furthest state reached. */
async function saveDelivery(id: string, status: string, error?: { code?: number; title?: string; message?: string }) {
  if (!RANK.includes(status)) return;
  const reason = status === "failed" ? String(error?.message ?? error?.title ?? "Not delivered").slice(0, 300) : null;
  // A running record of every step, so the message log can show where a message stopped (migration 077).
  try {
    await db.execute(
      `INSERT INTO acct_wa_status_log (wa_message_id, status, error_code, error_reason) VALUES (?, ?, ?, ?)`,
      [id, status, status === "failed" ? (error?.code ?? null) : null, reason]
    );
  } catch { /* before migration 077 */ }
  await db.execute(
    `INSERT INTO acct_wa_delivery (wa_message_id, status, error_code, error_reason) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       error_code = IF(VALUES(status) = 'failed', VALUES(error_code), error_code),
       error_reason = IF(VALUES(status) = 'failed', VALUES(error_reason), error_reason),
       status = IF(FIELD(VALUES(status), 'sent','delivered','read','failed') >= FIELD(status, 'sent','delivered','read','failed'), VALUES(status), status)`,
    [id, status, status === "failed" ? (error?.code ?? null) : null, reason]
  );
}

