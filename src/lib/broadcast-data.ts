import "server-only";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";

type Row = RowDataPacket;

export async function getSettings(businessId: number): Promise<Record<string, string>> {
  const [rows] = await db.execute<Row[]>(
    `SELECT setting_key, setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key LIKE 'wa_broadcast_%'`, [businessId]);
  return Object.fromEntries(rows.map((r) => [String(r.setting_key), String(r.setting_value ?? "")]));
}

/** Kind of a send that carries several new products in one message (link: the shop's front page). */
export { ALL_ARRIVALS } from "./broadcast-send.ts";
import { countedToday } from "./broadcast-send.ts";

export type Arrival = {
  /** The product whose photo heads the message (the only product when many is false). */
  productId: number; label: string; shopOn: boolean; imageId: number | null;
  /** true = several products in one message. */
  many: boolean;
  /** The arrivals this message covers (marked announced when it is sent). */
  eventIds: number[];
  /** Products left out of a many-product message, and why (no photo, not on the online shop). They stay on New stock. */
  leftOut: { name: string; why: string }[];
  /** The products in the message, newest first, each with its photo and its arrivals (for swipeable cards, 22 Dec 2026). */
  products: { productId: number; name: string; imageId: number | null; eventIds: number[] }[];
};

/**
 * Looks up the product behind the chosen arrivals and the photo to put at the top of the message.
 * Author: Ravi Shanker Vidapalapati
 * Change (21 Dec 2026, owner 17:02 "a single button so that with one click i can send the photos to all the
 * customers"; decision "Paid one-click, careful"): Before: only the arrivals of one product ("Choose the arrivals of
 * one product at a time"). Now: arrivals of several products make one message: the newest product with a photo on the
 * online shop heads it, the words name the products ("New arrivals: A, B and 3 more"), and the link opens the shop's
 * front page, which shows the newest photos. Products without a JPEG/PNG photo or not on the shop are left out and
 * named, so they can be fixed and sent next time; only arrivals still NEW count. The arrival numbers must fit the
 * 500-character list kept with the send (at most 100 arrivals); any products beyond that wait for the next send (named too). One product
 * works as before.
 */
export async function loadArrival(businessId: number, ids: number[]): Promise<Arrival | { error: string }> {
  if (ids.length === 0) return { error: "No arrival chosen." };
  const [ev] = await db.execute<Row[]>(
    `SELECT id, product_id, status FROM acct_stock_events WHERE legal_business_id = ? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY id DESC`, [businessId, ...ids]);
  if (ev.length === 0) return { error: "Arrival not found." };
  const productIds = [...new Set(ev.map((e) => Number(e.product_id)))];
  const [prods] = await db.execute<Row[]>(
    `SELECT id, product_name, fabric, show_in_shop FROM acct_products WHERE legal_business_id = ? AND id IN (${productIds.map(() => "?").join(",")})`, [businessId, ...productIds]);
  const [imgs] = await db.execute<Row[]>(
    `SELECT product_id, id FROM acct_product_media WHERE legal_business_id = ? AND product_id IN (${productIds.map(() => "?").join(",")})
        AND status = 'ACTIVE' AND media_type = 'IMAGE' AND mime_type IN ('image/jpeg','image/png')
      ORDER BY is_cover DESC, sort_order, id`, [businessId, ...productIds]);
  const cover = new Map<number, number>();
  for (const m of imgs) if (!cover.has(Number(m.product_id))) cover.set(Number(m.product_id), Number(m.id));
  const byId = new Map(prods.map((p) => [Number(p.id), p]));
  const labelOf = (p: Row) => (p.fabric ? `${String(p.product_name)} (${String(p.fabric)})` : String(p.product_name));

  if (productIds.length === 1) {
    const p = byId.get(productIds[0]);
    if (!p) return { error: "Product not found." };
    const all = ev.map((e) => Number(e.id)).sort((a, b) => a - b);
    return { productId: productIds[0], label: labelOf(p), shopOn: Number(p.show_in_shop) === 1, imageId: cover.get(productIds[0]) ?? null,
      many: false, eventIds: all, leftOut: [], products: [{ productId: productIds[0], name: String(p.product_name), imageId: cover.get(productIds[0]) ?? null, eventIds: all }] };
  }

  // Several products: newest arrival first (events are read newest first).
  const leftOut: { name: string; why: string }[] = [];
  const chosen: number[] = [];
  const eventIds: number[] = [];
  const perProduct = new Map<number, number[]>();
  for (const pid of productIds) {
    const p = byId.get(pid);
    if (!p) continue;
    const mine = ev.filter((e) => Number(e.product_id) === pid);
    if (mine.some((e) => String(e.status) !== "NEW")) { leftOut.push({ name: String(p.product_name), why: "already announced or put aside" }); continue; }
    if (!cover.has(pid)) { leftOut.push({ name: String(p.product_name), why: "no JPEG or PNG photo yet" }); continue; }
    if (Number(p.show_in_shop) !== 1) { leftOut.push({ name: String(p.product_name), why: "not on the online shop" }); continue; }
    const more = mine.map((e) => Number(e.id));
    // The send keeps at most 100 arrival numbers in 500 characters (the same limit the Send button reads back).
    if ([...eventIds, ...more].join(",").length > 500 || eventIds.length + more.length > 100) { leftOut.push({ name: String(p.product_name), why: "too many for one send: send it next time" }); continue; }
    chosen.push(pid); eventIds.push(...more); perProduct.set(pid, more);
  }
  if (chosen.length === 0) return { error: "None of these products can be sent yet: each needs a JPEG or PNG photo and must be on the online shop." };
  const names = chosen.map((pid) => String(byId.get(pid)?.product_name ?? ""));
  return {
    productId: chosen[0], imageId: cover.get(chosen[0]) ?? null, shopOn: true, many: chosen.length > 1,
    label: chosen.length > 1 ? arrivalsLabel(names) : labelOf(byId.get(chosen[0]) as Row),
    eventIds: eventIds.sort((a, b) => a - b), leftOut,
    products: chosen.map((pid) => ({ productId: pid, name: String(byId.get(pid)?.product_name ?? ""), imageId: cover.get(pid) ?? null, eventIds: (perProduct.get(pid) ?? []).sort((a, b) => a - b) })),
  };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, owner: photos as swipeable cards): which template a send uses. With a swipeable cards template
 * of N cards and at least N products, the newest N products fill the cards (the rest stay on New stock for the next
 * send, and are named); otherwise the single-photo template is used, as before. The page and the Send button both use
 * this, so the send is exactly what the page showed.
 */
export function planSend(arrival: Arrival, cardCount: number | null): { mode: "cards" | "single"; arrival: Arrival } {
  if (!cardCount || arrival.products.length < cardCount) return { mode: "single", arrival };
  const on = arrival.products.slice(0, cardCount);
  const rest = arrival.products.slice(cardCount);
  return {
    mode: "cards",
    arrival: {
      ...arrival, many: true, productId: on[0].productId, imageId: on[0].imageId,
      label: arrivalsLabel(on.map((x) => x.name)), products: on,
      eventIds: on.flatMap((x) => x.eventIds).sort((a, b) => a - b),
      leftOut: [...arrival.leftOut, ...rest.map((x) => ({ name: x.name, why: `the ${cardCount} cards are full: it goes in the next send` }))],
    },
  };
}

/** "New arrivals: A, B, C and 4 more", at most 200 characters (the size kept with the send and used in the message). */
export function arrivalsLabel(names: string[]): string {
  const head = "New arrivals: ";
  for (let shown = Math.min(names.length, 4); shown >= 1; shown -= 1) {
    const rest = names.length - shown;
    const text = `${head}${names.slice(0, shown).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
    if (text.length <= 200) return text;
  }
  return `${head}${names.length} products`.slice(0, 200);
}

/** Messages that count against today's limit (the same count the send uses: sent, being sent, may have been sent). */
export async function sentToday(businessId: number): Promise<number> {
  return countedToday(db, businessId);
}

/**
 * Customers who agreed to offers, have a proper mobile number, and have not been sent this arrival yet.
 * Author: Ravi Shanker Vidapalapati
 * Change (21 Dec 2026, owner's "Paid one-click, careful"): Before: in the order they were added. Now: customers who
 * bought first, then those who wrote to the shop on WhatsApp, then everyone else (contacts imported from the phone
 * that never bought come last), oldest first within each. The list is sent in this order, so with the daily limit
 * the people most likely to want the message get it first. The two tables' numbers are compared byte for byte
 * (their text settings differ, and a plain = stops the query).
 */
export async function audienceFor(businessId: number, eventIds: number[], q: Pick<typeof db, "execute"> = db) {
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (21 Dec 2026, review D31-01 and D30-01 retest): Before: "already got it" was matched by the send's key, which
   * differs for the same arrivals across the upgrade (long lists now get a hashed key) and for overlapping groups. Now:
   * by the arrival numbers themselves: a customer who already has ANY of these arrivals in an earlier send (sent,
   * waiting, being sent or may have been sent), before or after the upgrade, is left out, so nobody hears about the
   * same arrival twice. They can be reached with a send of only the arrivals that are new to them.
   */
  const ids = [...new Set(eventIds.filter((n) => Number.isSafeInteger(n) && n > 0))];
  if (ids.length === 0) return { todo: [], alreadyGot: 0 };
  // Review D32-03 (22 Dec 2026): matched by customer AND by mobile number, so a customer removed and added again with
  // the same number (a new customer number) is still known to have it. Before: by customer number only.
  const [had] = await q.execute<Row[]>(
    `SELECT DISTINCT r.customer_id, r.phone FROM acct_wa_broadcast_recipients r
       JOIN acct_wa_broadcasts b ON b.id = r.broadcast_id AND b.legal_business_id = r.legal_business_id
      WHERE r.legal_business_id = ? AND r.status IN ('QUEUED','SENDING','SENT','UNKNOWN')
        AND (${ids.map(() => "FIND_IN_SET(?, REPLACE(b.event_ids, ' ', ''))").join(" OR ")})`,
    [businessId, ...ids.map(String)]);
  const got = new Set(had.map((r) => Number(r.customer_id)));
  const gotPhone = new Set(had.map((r) => String(r.phone ?? "").replace(/\D/g, "").slice(-10)).filter((p) => p.length === 10));
  const [rows] = await q.execute<Row[]>(
    `SELECT c.id, c.full_name, c.phone
       FROM acct_customers c
      WHERE c.legal_business_id = ? AND c.status = 'ACTIVE' AND c.whatsapp_opt_in = 1 AND c.phone REGEXP '^[6-9][0-9]{9}$'
      ORDER BY EXISTS (SELECT 1 FROM acct_sales_headers s WHERE s.legal_business_id = c.legal_business_id AND s.customer_id = c.id) DESC,
               EXISTS (SELECT 1 FROM acct_whatsapp_inbox w WHERE w.legal_business_id = c.legal_business_id AND BINARY RIGHT(w.from_phone, 10) = BINARY c.phone) DESC,
               c.id`, [businessId]);
  const todo = rows.filter((r) => !got.has(Number(r.id)) && !gotPhone.has(String(r.phone)));
  return { todo: todo.map((r) => ({ id: Number(r.id), name: String(r.full_name), phone: String(r.phone) })), alreadyGot: rows.length - todo.length };
}

