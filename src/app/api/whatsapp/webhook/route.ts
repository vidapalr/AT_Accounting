import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { findReporterByPhone, saveStockDrafts } from "@/lib/stock-drafts";
import { handleEcho, handleIncoming } from "@/lib/bot/handle";
import { sendWhatsAppText } from "@/lib/bot/send";
import { optWord } from "@/lib/broadcast-math";
import { businessIdForWhatsAppNumber, currentBusinessId } from "@/lib/tenant";
import { loadBrand } from "@/lib/brand";
import { recordWhatsAppPunch } from "@/lib/attendance-data";
import { staffMessageToDraft } from "@/lib/ai/staff-whatsapp";
import { acceptLetterOnWhatsApp } from "@/lib/letter-send";
import { claimMessage, companyForMessage, finishMessage } from "@/lib/whatsapp-inbox";
import { companyCount } from "@/lib/backup-dump";

/**
 * Where WhatsApp (Meta Cloud API) delivers messages that employees send to the
 * business number. Needs on the server:
 *   WHATSAPP_VERIFY_TOKEN  any long secret you also type into Meta's webhook settings
 *   WHATSAPP_APP_SECRET    the app secret from Meta, used to check messages are genuine
 * Staff messages become stock drafts. Other messages go to the shop chatbot (when it is switched on).
 * The company is the one whose WhatsApp number received the message (setting wa_phone_number_id),
 * else the company of this web address.
 */

export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  if (token && p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === token) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

function validSignature(raw: string, header: string | null): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(raw).digest("hex");
  const given = header.slice(7);
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

type Incoming = {
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
        messages?: Array<{
          id?: string;
          from?: string;
          type?: string;
          timestamp?: string;
          text?: { body?: string };
          button?: { text?: string; payload?: string };
          interactive?: { type?: string; button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
        }>;
        message_echoes?: Array<{ to?: string }>;
        statuses?: Array<{ id?: string; status?: string; errors?: Array<{ code?: number; title?: string; message?: string }> }>;
      };
    }>;
  }>;
};

export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (!validSignature(raw, request.headers.get("x-hub-signature-256"))) {
    await noteWebhook("badsig");
    return new NextResponse("Forbidden", { status: 403 });
  }
  await noteWebhook("hook_ok");

  let body: Incoming;
  try {
    body = JSON.parse(raw) as Incoming;
  } catch {
    return new NextResponse("Bad request", { status: 400 });
  }

  const fallbackBusiness = await currentBusinessId();
  const companies = await companyCount(db).catch(() => 2); // unknown count: treated as several (fail closed)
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
          if (message.id) await claimMessage(db, { businessId: null, providerId: message.id, phoneNumberId, from: message.from ?? null, note: lookupFailed ? "company lookup failed" : "no company linked to this WhatsApp number" }).catch((e) => console.error("Held message not recorded:", e));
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
         * handled. Before: WhatsApp delivering the same message again ran it again (a second draft, punch or reply).
         * Now: a repeat is skipped; a message that could not be recorded is not handled (it will be delivered again).
         */
        if (message.id) {
          let claim: Awaited<ReturnType<typeof claimMessage>>;
          try { claim = await claimMessage(db, { businessId: BUSINESS_ID, providerId: message.id, phoneNumberId, from: message.from }); }
          catch (e) { console.error("WhatsApp message not recorded, left for WhatsApp to deliver again:", e); continue; }
          if (claim === "repeat") continue;
        }
        let failed = false;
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
        // What a tapped button sends back (I accept on a staff letter carries LACCEPT:<id>).
        const replyId =
          message.type === "button" ? (message.button?.payload ?? null)
          : message.type === "interactive" ? (message.interactive?.button_reply?.id ?? message.interactive?.list_reply?.id ?? null)
          : null;
        try {
          // A staff member accepting a letter sent to them (button or "I accept").
          const accepted = await acceptLetterOnWhatsApp(BUSINESS_ID, message.from, replyId, text, message.id ?? null);
          if (accepted) {
            await sendWhatsAppText(message.from, accepted).catch((e) => console.error("Acceptance reply failed:", e));
            continue;
          }
          // STOP / START about offer messages work even when the bot is off.
          const word = optWord(text);
          if (word) {
            await handleOptWord(BUSINESS_ID, message.from, word);
            continue;
          }
          // Staff attendance: IN / OUT from the WhatsApp number saved on the staff record.
          const punchReply = await recordWhatsAppPunch(BUSINESS_ID, message.from, text, message.timestamp ? Number(message.timestamp) : null);
          if (punchReply) {
            await sendWhatsAppText(message.from, punchReply).catch((e) => console.error("Attendance reply failed:", e));
            continue;
          }
          const reporter = text ? await findReporterByPhone(db, BUSINESS_ID, message.from) : null;
          if (reporter && text) {
            await saveStockDrafts({
              businessId: BUSINESS_ID,
              source: "WHATSAPP",
              reporter,
              text,
              waMessageId: message.id ?? null,
            });
            continue;
          }
          // Staff writing in plain words ("received 10 Kanchi sarees from Ravi Silks", "spent 200 on auto"):
          // the assistant turns it into a draft for the owner to approve, and replies in a line.
          if (text) {
            const staffReply = await staffMessageToDraft(BUSINESS_ID, message.from, text, message.id ?? null);
            if (staffReply) {
              await sendWhatsAppText(message.from, staffReply).catch((e) => console.error("Staff assistant reply failed:", e));
              continue;
            }
          }
          const name = change.value?.contacts?.find(c => c.wa_id === message.from)?.profile?.name ?? null;
          await handleIncoming(BUSINESS_ID, { from: message.from, text, id: message.id ?? null, name });
        } catch (error) {
          console.error("WhatsApp message failed:", error);
          failed = true; // stays RECEIVED in the inbox, so it can be found
        } finally {
          // Every way out of the handling above ("continue" included) passes here; only a failure is left RECEIVED.
          if (!failed && message.id) await finishMessage(db, message.id).catch((e) => console.error("Inbox finish failed:", e));
        }
      }
    }
  }

  // Always answer 200 quickly so WhatsApp does not keep retrying.
  return new NextResponse("ok", { status: 200 });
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

const RANK = ["sent", "delivered", "read", "failed"];

/** A trace of when WhatsApp's server last reached us, and whether we refused it (shown on the message log; needs migration 077). */
async function noteWebhook(kind: "badsig" | "hook_ok") {
  try {
    await db.execute(`INSERT INTO acct_wa_status_log (wa_message_id, status) VALUES ('_webhook', ?)`, [kind]);
    await db.execute(`DELETE FROM acct_wa_status_log WHERE wa_message_id = '_webhook' AND created_at < (NOW() - INTERVAL 30 DAY)`);
  } catch { /* before migration 077 */ }
}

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

/** A customer replied STOP or START: change their offers tick and answer. Free, because they just wrote to us. */
async function handleOptWord(BUSINESS_ID: number, from: string, word: "STOP" | "START") {
  const shop = (await loadBrand(BUSINESS_ID)).shopName;
  const phone = from.replace(/\D/g, "").slice(-10);
  if (phone.length !== 10) return;
  const [found] = await db.execute<import("mysql2").RowDataPacket[]>(
    `SELECT id FROM acct_customers WHERE legal_business_id = ? AND phone = ?`, [BUSINESS_ID, phone]);
  if (word === "STOP") {
    try {
      await db.execute(`UPDATE acct_customers SET whatsapp_opt_in = 0, whatsapp_opted_out_at = NOW() WHERE legal_business_id = ? AND phone = ?`, [BUSINESS_ID, phone]);
    } catch {
      await db.execute(`UPDATE acct_customers SET whatsapp_opt_in = 0 WHERE legal_business_id = ? AND phone = ?`, [BUSINESS_ID, phone]);
    }
    await sendWhatsAppText(from, `You will not get offer messages from ${shop} any more. Reply START if you want them again.`);
  } else if (found.length) {
    try {
      await db.execute(`UPDATE acct_customers SET whatsapp_opt_in = 1, whatsapp_opted_out_at = NULL WHERE legal_business_id = ? AND phone = ?`, [BUSINESS_ID, phone]);
    } catch {
      await db.execute(`UPDATE acct_customers SET whatsapp_opt_in = 1 WHERE legal_business_id = ? AND phone = ?`, [BUSINESS_ID, phone]);
    }
    await sendWhatsAppText(from, `Thank you. You will get new-stock messages from ${shop}. Reply STOP any time to stop them.`);
  }
}
