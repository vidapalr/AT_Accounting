"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { botConfigured, sendWhatsAppTemplate } from "@/lib/bot/send";
import { shopBaseUrl } from "@/lib/shop-url";
import { audienceFor, getSettings, loadArrival } from "@/lib/broadcast-data";
import { createBroadcast, sendNext, type BatchResult } from "@/lib/broadcast-send";
export type { BatchResult } from "@/lib/broadcast-send";
import { eventKey, rupeesToPaise, whatsappDigits } from "@/lib/broadcast-math";

const BACK = "/accounting/catalogue/broadcast";

async function put(businessId: number, key: string, value: string, userId: number) {
  await db.execute(
    `INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value, updated_by) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
    [businessId, key, value, userId]);
}

/** Owner only: the approved template, its language, the daily maximum and what Meta charges per message. */
export async function saveBroadcastSettingsAction(form: FormData) {
  const user = await requireGroupOwner();
  const template = String(form.get("template") ?? "").trim().replace(/[^a-z0-9_]/gi, "").slice(0, 100);
  const language = String(form.get("language") ?? "en").trim().replace(/[^A-Za-z_]/g, "").slice(0, 12) || "en";
  const max = Math.min(1000, Math.max(0, Math.floor(Number(form.get("daily_max")) || 0)));
  const rate = rupeesToPaise(String(form.get("rate") ?? ""));
  await put(user.legal_business_id, "wa_broadcast_template", template, user.id);
  await put(user.legal_business_id, "wa_broadcast_language", language, user.id);
  await put(user.legal_business_id, "wa_broadcast_daily_max", String(max), user.id);
  await put(user.legal_business_id, "wa_broadcast_rate_paise", rate === null ? "" : String(rate), user.id);
  revalidatePath("/accounting/chatbot");
  redirect("/accounting/chatbot?result=broadcast");
}

function parseEvents(raw: string): number[] {
  return [...new Set(raw.split(",").map((s) => Number(s)).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, 100);
}

/** Owner only: make the list of customers for this arrival. Sending starts on the next page. */
export async function startBroadcastAction(form: FormData) {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;
  const events = String(form.get("events") ?? "");
  const back = `${BACK}?events=${encodeURIComponent(events)}`;
  const ids = parseEvents(events);
  if (form.get("confirm") !== "1") redirect(`${back}&error=confirm`);
  if (!botConfigured()) redirect(`${back}&error=keys`);
  const settings = await getSettings(businessId);
  const template = settings.wa_broadcast_template ?? "";
  if (!template) redirect(`${back}&error=template`);
  const arrival = await loadArrival(businessId, ids);
  if ("error" in arrival) redirect(`${back}&error=arrival`);
  if (!arrival.imageId) redirect(`${back}&error=photo`);
  if (!arrival.shopOn) redirect(`${back}&error=shop`);
  // Author: Ravi Shanker Vidapalapati. Change (21 Dec 2026, one-click new stock): several products in one message.
  // The page sends only the arrivals that can go; if one became unsendable since (photo removed, taken off the shop,
  // announced by someone else), stop and show the page again rather than send a different set than was shown.
  if (arrival.leftOut.length > 0 || eventKey(arrival.eventIds) !== eventKey(ids)) redirect(`${BACK}?events=${encodeURIComponent(arrival.eventIds.join(","))}&error=changed`);
  // Author: Ravi Shanker Vidapalapati. Change (21 Dec 2026, review D30-01): Before: the list was made without a lock,
  // so two presses (or two people) made two paid sends. Now: createBroadcast makes it once, under the company lock;
  // a second press is taken to the send already open for the same arrivals.
  const made = await createBroadcast(db, {
    businessId, userId: user.id, arrival, template, language: settings.wa_broadcast_language || "en",
    expectedCount: Number(form.get("count")), audience: (conn, biz, key) => audienceFor(biz, key, conn),
  });
  if (!made.ok && made.why === "open") redirect(`${BACK}/${made.id}?go=1`);
  if (!made.ok) redirect(`${back}&error=${made.why}`);
  const broadcastId = made.id;
  redirect(`${BACK}/${broadcastId}?go=1`);
}

/** Owner only: one test message to a number you type, to see how it looks. Not part of any list. */
export async function sendBroadcastTestAction(form: FormData) {
  const user = await requireGroupOwner();
  const events = String(form.get("events") ?? "");
  const back = `${BACK}?events=${encodeURIComponent(events)}`;
  const digits = whatsappDigits(String(form.get("phone") ?? "").replace(/\D/g, "").slice(-10));
  if (!digits) redirect(`${back}&test=${encodeURIComponent("Type a 10 digit mobile number.")}`);
  const settings = await getSettings(user.legal_business_id);
  const arrival = await loadArrival(user.legal_business_id, parseEvents(events));
  if (!settings.wa_broadcast_template || "error" in arrival || !arrival.imageId) redirect(`${back}&test=${encodeURIComponent("Set the template and make sure the product has a JPEG or PNG photo first.")}`);
  const r = await sendWhatsAppTemplate(
    digits, settings.wa_broadcast_template, settings.wa_broadcast_language || "en",
    ["Test", arrival.label, arrival.many ? `${shopBaseUrl()}/shop` : `${shopBaseUrl()}/shop/${arrival.productId}`],
    `${shopBaseUrl()}/api/shop/media/${arrival.imageId}`);
  redirect(`${back}&test=${encodeURIComponent(r.ok ? "Test sent. Check that phone." : `Not sent: ${r.reason ?? "unknown reason"}`)}`);
}

/**
 * Owner only: sends the next few messages of a list. The page calls this again and again until it is done.
 * Author: Ravi Shanker Vidapalapati
 * Change (21 Dec 2026, review D30-02, 03, 04, 07): the sending rules moved to broadcast-send.ts (sendNext): daily
 * limit counted under the company lock per message, inactive or removed customers skipped, a lost WhatsApp answer
 * kept as "May have been sent" (never repeated), and a list with failures ends as "Finished with problems".
 */
export async function sendNextBatchAction(broadcastId: number): Promise<BatchResult> {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;
  const settings = await getSettings(businessId);
  const result = await sendNext(db, {
    businessId, broadcastId: Number(broadcastId), dailyMax: Number(settings.wa_broadcast_daily_max ?? 0), shopBase: shopBaseUrl(),
    send: (digits, template, language, params, image) => sendWhatsAppTemplate(digits, template, language, params, image), pauseMs: 250,
  });
  if (result.state === "done") revalidatePath("/accounting/catalogue/new-stock");
  return result;
}
