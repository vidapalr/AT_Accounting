/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, owner: "we need to send the photos directly ... mentioning Abhiram Textiles and Abhiram Group
 * with location", choice "Swipeable cards"): which approved template a new-stock send uses, read from WhatsApp and
 * checked, shared by the send page and the Send button so both decide the same way.
 * - Swipeable cards template (Chatbot page, wa_broadcast_cards_template): used when there are at least as many products
 *   as its cards; the newest fill the cards, the rest wait for the next send.
 * - Otherwise the single-photo template (wa_broadcast_template), as before.
 * - location: the shop's place and map link from Set-up > Brand, for a template's location fill-in.
 */
import "server-only";

import { getBrand } from "@/lib/brand";
import { loadTemplate } from "@/lib/bot/wa-connection";
import { templateShape, type Shape } from "@/lib/bot/template-shape";
import { planSend, type Arrival } from "@/lib/broadcast-data";
import { shopBaseUrl } from "@/lib/shop-url";

export type Checked = { name: string; shape: Shape };

async function check(name: string, language: string): Promise<Checked> {
  const read = await loadTemplate(name, language);
  return { name, shape: read.ok ? templateShape(read.template, shopBaseUrl()) : { ok: false, problem: read.problem } };
}

/** Both templates as set on the Chatbot page, read and checked (null when not set). */
export async function readTemplates(settings: Record<string, string>): Promise<{ single: Checked | null; cards: Checked | null }> {
  const language = settings.wa_broadcast_language || "en";
  const single = settings.wa_broadcast_template ? await check(settings.wa_broadcast_template, language) : null;
  const cards = settings.wa_broadcast_cards_template ? await check(settings.wa_broadcast_cards_template, language) : null;
  if (cards?.shape.ok && !cards.shape.cards) cards.shape = { ok: false, problem: `"${cards.name}" is not a swipeable cards template.` };
  return { single, cards };
}

export type Decision = { mode: "cards" | "single"; arrival: Arrival; template: Checked | null };

/** Cards when the cards template is usable and there are enough products for its cards; else the single template. */
export function decide(arrival: Arrival, t: { single: Checked | null; cards: Checked | null }): Decision {
  const count = t.cards?.shape.ok && t.cards.shape.cards ? t.cards.shape.cards.count : null;
  const plan = planSend(arrival, count);
  return { mode: plan.mode, arrival: plan.arrival, template: plan.mode === "cards" ? t.cards : t.single };
}

/** "Kukatpally, Hyderabad · Directions: https://maps..." from Set-up > Brand; empty when neither is set. */
export async function shopLocation(businessId: number): Promise<string> {
  const brand = await getBrand(businessId);
  return [brand.place?.trim(), brand.mapLink?.trim() ? `Directions: ${brand.mapLink.trim()}` : ""].filter(Boolean).join(" · ");
}
