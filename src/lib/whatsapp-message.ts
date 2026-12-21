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
import { botConfigured, sendWhatsAppText } from "@/lib/bot/send";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { optWord } from "@/lib/broadcast-math";
import { loadBrand } from "@/lib/brand";
import { recordWhatsAppPunch } from "@/lib/attendance-data";
import { staffMessageToDraft } from "@/lib/ai/staff-whatsapp";
import { acceptLetterOnWhatsApp } from "@/lib/letter-send";
import { handleEcho } from "@/lib/bot/handle";
import { businessIdForWhatsAppNumber } from "@/lib/tenant";
import { claimMessage, companyForMessage, failMessage, finishMessage, MAX_ATTEMPTS, type ClaimResult } from "@/lib/whatsapp-inbox";
import { companyCount } from "@/lib/backup-dump";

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
export async function handleWhatsAppMessage(BUSINESS_ID: number, message: IncomingMessage & { from: string }, contactName: string | null, attempt = 1): Promise<void> {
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
    reply = earlier.reply; // the work was saved on an earlier attempt: only its reply is still to send
  } else {
    const outcome = await doWork(BUSINESS_ID, message, text, contactName, attempt);
    if (outcome === "chatbot") return;
    reply = outcome.reply;
    if (message.id) await markWorkDone(BUSINESS_ID, message.id, reply);
  }
  if (reply) await sendReply(BUSINESS_ID, message.from, reply, message.id ?? null);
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
  await handleIncoming(BUSINESS_ID, { from: message.from, text, id: message.id ?? null, name: contactName });
  return "chatbot";
}

/** The work of this message saved on an earlier attempt, with the reply kept for it (null: not done yet, or before 145). */
async function workAlreadyDone(businessId: number, providerId: string): Promise<{ reply: string | null } | null> {
  try {
    const [rows] = await db.execute<import("mysql2").RowDataPacket[]>(
      `SELECT work_done, reply_text FROM acct_whatsapp_inbox WHERE provider_message_id = ? AND legal_business_id = ?`, [providerId.slice(0, 128), businessId]);
    return rows[0] && Number(rows[0].work_done) === 1 ? { reply: rows[0].reply_text == null ? null : String(rows[0].reply_text) } : null;
  } catch (e) {
    if (isMissingColumn(e) || isMissingTable(e)) return null;
    throw e;
  }
}

async function markWorkDone(businessId: number, providerId: string, reply: string | null): Promise<void> {
  await db.execute(
    `UPDATE acct_whatsapp_inbox SET work_done = 1, reply_text = ? WHERE provider_message_id = ? AND legal_business_id = ?`,
    [reply, providerId.slice(0, 128), businessId]).catch((e) => { if (!isMissingColumn(e) && !isMissingTable(e)) throw e; });
}

/** Sends the reply; a refusal by WhatsApp throws (the work stays saved; the next attempt sends only the reply). */
async function sendReply(businessId: number, to: string, reply: string, providerId: string | null): Promise<void> {
  // Sending not set up on this server: the reply cannot go, so the message is not called done (it says why on the screen).
  if (!botConfigured()) throw new Error("WhatsApp sending is not set up on this server, so the reply could not be sent. The work itself is saved.");
  const ok = await sendWhatsAppText(to, reply);
  if (!ok) throw new Error("WhatsApp did not accept the reply. The work itself is saved; only the reply will be sent again.");
  if (providerId) {
    await db.execute(`UPDATE acct_whatsapp_inbox SET replied_at = NOW() WHERE provider_message_id = ? AND legal_business_id = ?`, [providerId.slice(0, 128), businessId])
      .catch((e) => { if (!isMissingColumn(e) && !isMissingTable(e)) throw e; });
  }
}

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
export async function processWebhook(body: Incoming, fallbackBusiness: number): Promise<boolean> {
  let countFailed = false;
  const companies = await companyCount(db).catch(() => { countFailed = true; return 2; }); // unknown count: treated as several (fail closed)
  let askAgain = false;
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (20 Dec 2026, review D25-09): the company comes from the WhatsApp number the message came to. Before: when
       * that link was missing or could not be read, the message went to the default company. Now: the default is used
       * only when the server holds one company; otherwise the messages are recorded as held and not handled.
       */
      const phoneNumberId = change.value?.metadata?.phone_number_id ?? null;
      let lookupFailed = false;
      const linked = await businessIdForWhatsAppNumber(phoneNumberId).catch((e) => { console.error("WhatsApp company lookup failed:", e); lookupFailed = true; return null; });
      const company = companyForMessage(linked, lookupFailed, companies, fallbackBusiness);
      if (company === null) {
        for (const message of change.value?.messages ?? []) {
          // Review D26-03 (21 Dec 2026): held for a passing failure, WhatsApp is asked to deliver it again (it is then
          // handled once the company is known); held because the number is linked to no company, it waits for the operator.
          const passing = lookupFailed || (countFailed && linked === null);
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

