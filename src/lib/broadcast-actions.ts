"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { botConfigured, sendWhatsAppTemplateParts } from "@/lib/bot/send";
import { loadTemplate } from "@/lib/bot/wa-connection";
import { templateComponents, templateShape, type Shape } from "@/lib/bot/template-shape";
import { shopBaseUrl } from "@/lib/shop-url";
import { audienceFor, getSettings, loadArrival } from "@/lib/broadcast-data";
import { decide, readTemplates, shopLocation } from "@/lib/broadcast-template";
import { createBroadcast, sendNext, type BatchResult, type Sender } from "@/lib/broadcast-send";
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
  // Added 22 Dec 2026 (owner: photos as swipeable cards): the swipeable cards template's name.
  const cardsTemplate = String(form.get("cards_template") ?? "").trim().replace(/[^a-z0-9_]/gi, "").slice(0, 100);
  await put(user.legal_business_id, "wa_broadcast_cards_template", cardsTemplate, user.id);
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
  if (!settings.wa_broadcast_template && !settings.wa_broadcast_cards_template) redirect(`${back}&error=template`);
  const loaded = await loadArrival(businessId, ids);
  if ("error" in loaded) redirect(`${back}&error=arrival`);
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (22 Dec 2026, owner: photos as swipeable cards): the template is chosen as the page chose it (decide):
   * swipeable cards when there are enough products, else the single-photo template. The page sends its choice (mode);
   * if the choice differs now (a product changed), nothing is made and the page is shown again.
   * Before: always the single template (21 Dec: read from WhatsApp and checked first, owner's #132012).
   */
  const d = decide(loaded, await readTemplates(settings));
  const arrival = d.arrival;
  if (!d.template) redirect(`${back}&error=template`);
  if (!d.template.shape.ok) redirect(`${back}&error=template-shape`);
  if (String(form.get("mode") ?? "") !== d.mode) redirect(`${BACK}?events=${encodeURIComponent(arrival.eventIds.join(","))}&error=changed`);
  const template = d.template.name;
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
    businessId, userId: user.id, arrival, template, language: settings.wa_broadcast_language || "en", cards: d.mode === "cards",
    expectedCount: Number(form.get("count")), audience: (conn, biz, ids) => audienceFor(biz, ids, conn),
  });
  if (!made.ok && made.why === "open") redirect(`${BACK}/${made.id}?go=1`);
  if (!made.ok) redirect(`${back}&error=${made.why}`);
  const broadcastId = made.id;
  redirect(`${BACK}/${broadcastId}?go=1`);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, owner 18:40: "(#132012) Parameter format does not match format in the created template"):
 * a sender that reads the approved template from WhatsApp once and fills it as approved (template-shape.ts). A
 * template that cannot be read or filled stops the list before anything is sent (the person stays waiting).
 */
function templateSender(): Sender {
  const shapes = new Map<string, Promise<Shape | { ok: false; problem: string }>>();
  return async (digits, template, language, values, image) => {
    const key = `${template}|${language}`;
    if (!shapes.has(key)) shapes.set(key, loadTemplate(template, language).then((t) => (t.ok ? templateShape(t.template, shopBaseUrl()) : t)));
    const shape = await shapes.get(key)!;
    if (!shape.ok) return { ok: false, stop: true, reason: shape.problem };
    let parts: Record<string, unknown>[];
    try { parts = templateComponents(shape, values, image, values.cards ?? []); } catch (e) { return { ok: false, stop: true, reason: e instanceof Error ? e.message : "The link could not be made." }; }
    return sendWhatsAppTemplateParts(digits, template, language, parts);
  };
}

/** Owner only: one test message to a number you type, to see how it looks. Not part of any list. */
export async function sendBroadcastTestAction(form: FormData) {
  const user = await requireGroupOwner();
  const events = String(form.get("events") ?? "");
  const back = `${BACK}?events=${encodeURIComponent(events)}`;
  const digits = whatsappDigits(String(form.get("phone") ?? "").replace(/\D/g, "").slice(-10));
  if (!digits) redirect(`${back}&test=${encodeURIComponent("Type a 10 digit mobile number.")}`);
  const settings = await getSettings(user.legal_business_id);
  const loaded = await loadArrival(user.legal_business_id, parseEvents(events));
  // Change (22 Dec 2026, owner: swipeable cards): the test uses the same template and cards the real send would.
  const d = "error" in loaded ? null : decide(loaded, await readTemplates(settings));
  if (!d || !d.template || !d.arrival.imageId) redirect(`${back}&test=${encodeURIComponent("Set the template and make sure the product has a JPEG or PNG photo first.")}`);
  const arrival = d.arrival;
  const base = shopBaseUrl();
  const send = templateSender();
  const r = await send(digits, d.template.name, settings.wa_broadcast_language || "en",
    {
      firstName: "Test", products: arrival.label, link: arrival.many ? `${base}/shop` : `${base}/shop/${arrival.productId}`,
      location: await shopLocation(user.legal_business_id),
      cards: d.mode === "cards" ? arrival.products.map((x) => ({ productName: x.name, link: `${base}/shop/${x.productId}`, imageUrl: `${base}/api/shop/media/${x.imageId}` })) : undefined,
    },
    `${base}/api/shop/media/${arrival.imageId}`);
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
    send: templateSender(), pauseMs: 250, location: await shopLocation(businessId),
  });
  if (result.state === "done") revalidatePath("/accounting/catalogue/new-stock");
  return result;
}
