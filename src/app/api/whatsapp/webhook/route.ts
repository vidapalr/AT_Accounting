import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { processWebhook, type Incoming } from "@/lib/whatsapp-message";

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

  // Review D27-03 (21 Dec 2026): the company comes only from the linked WhatsApp number (no default company).
  const askAgain = await processWebhook(body);
  // 200 when every message was recorded and handled (or is waiting for a person); otherwise an error, so WhatsApp
  // delivers the batch again: messages already done are then skipped as repeats (review D25-F02).
  return askAgain ? new NextResponse("retry", { status: 500 }) : new NextResponse("ok", { status: 200 });
}


/** A trace of when WhatsApp's server last reached us, and whether we refused it (shown on the message log; needs migration 077). */
async function noteWebhook(kind: "badsig" | "hook_ok") {
  try {
    await db.execute(`INSERT INTO acct_wa_status_log (wa_message_id, status) VALUES ('_webhook', ?)`, [kind]);
    await db.execute(`DELETE FROM acct_wa_status_log WHERE wa_message_id = '_webhook' AND created_at < (NOW() - INTERVAL 30 DAY)`);
  } catch { /* before migration 077 */ }
}

