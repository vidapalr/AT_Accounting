/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, owner 18:40: "Not sent: (#132012) Parameter format does not match format in the created
 * template"): fills an approved WhatsApp template the way it was approved. Before: the new-stock send always sent a
 * photo header and three numbered fill-ins, so a template without a photo, with another number of fill-ins, with named
 * fill-ins ({{customer_name}}) or with a link button was refused by WhatsApp. Now: the template's own parts (read from
 * WhatsApp) decide what is sent; what cannot be filled is said in plain words before anything is sent. Pure.
 *
 * Our values, in order of preference: the customer's first name, the product words, the shop link.
 * - 3 fill-ins: name, products, link. 2: name, products. 1: products. More than 3: refused.
 * - Named fill-ins: only the exact names in NAMED_FILL_INS (review D32-01, 22 Dec 2026); others are refused.
 * - A link button must open the online shop's own address (review D32-02); one with a fill-in gets the rest of the
 *   shop link after the button's address (for example "shop").
 * - A photo header gets the product photo; a header with text fill-ins, a video or a document is refused.
 */

export type TemplateComponent = {
  type?: string; format?: string; text?: string;
  buttons?: Array<{ type?: string; url?: string; text?: string }>;
  /** A swipeable cards (carousel) template's cards, each with its own photo, words and buttons. */
  cards?: Array<{ components?: TemplateComponent[] }>;
};
export type TemplateInfo = { name: string; language: string; status: string; parameterFormat?: string; components: TemplateComponent[] };
/** location: the shop's place and map link from Set-up > Brand (owner 22 Dec 2026). */
export type Values = { firstName: string; products: string; link: string; location?: string };
/** One card of a swipeable cards message: one product. */
export type CardValues = { productName: string; link: string; imageUrl: string };
export type CardShape = { count: number; body: number | "named" | 0; bodyName: string | null; button: { index: number; base: string } | null };
export type Shape =
  | { ok: true; photo: boolean; body: Array<{ key: keyof Values; name: string | null }>; button: { index: number; base: string } | null; summary: string; cards?: CardShape }
  | { ok: false; problem: string };

const placeholders = (text: string) => [...text.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g)].map((m) => m[1]);

/*
 * Author: Ravi Shanker Vidapalapati
 * Change (22 Dec 2026, review D32-01): Before: a named fill-in was matched by words inside it ("name" first), so
 * {{product_name}} got the customer's name, and a fourth named fill-in was accepted. Now: only these exact names are
 * filled; any other name is refused, and at most three named fill-ins.
 */
export const NAMED_FILL_INS: Record<string, keyof Values> = {
  customer_name: "firstName", name: "firstName", first_name: "firstName",
  products: "products", product: "products", product_name: "products", items: "products", arrivals: "products",
  link: "link", shop_link: "link", url: "link",
  // Added 22 Dec 2026 (owner: "mentioning Abhiram Textiles and Abhiram Group with location"): the shop's place and map link.
  location: "location", shop_location: "location", address: "location",
};
function keyForName(name: string): keyof Values | null {
  return Object.hasOwn(NAMED_FILL_INS, name.toLowerCase()) ? NAMED_FILL_INS[name.toLowerCase()] : null;
}

/** How to fill this template with our values, or why it cannot be filled. */
/*
 * Change (22 Dec 2026, review D32-02): shopBase (the online shop's address, e.g. https://shop.example.in) is required.
 * Before: a link button with an old website address passed the check and customers got a wrong link. Now: every link
 * button must open the shop's own address; a button whose address (with its fill-in) cannot become the shop link is
 * refused before anything is sent.
 */
export function templateShape(t: TemplateInfo, shopBase: string): Shape {
  if (t.status && t.status.toUpperCase() !== "APPROVED") return { ok: false, problem: `The template "${t.name}" is ${t.status.toLowerCase()} in WhatsApp Manager, not approved yet.` };
  if (t.components.some((c) => String(c.type).toUpperCase() === "CAROUSEL")) return cardsShape(t, shopBase);
  const header = t.components.find((c) => String(c.type).toUpperCase() === "HEADER");
  const body = t.components.find((c) => String(c.type).toUpperCase() === "BODY");
  let photo = false;
  if (header) {
    const f = String(header.format ?? "TEXT").toUpperCase();
    if (f === "IMAGE") photo = true;
    else if (f === "TEXT") { if (placeholders(header.text ?? "").length > 0) return { ok: false, problem: "The template's heading has a fill-in. Use a photo heading or plain heading text." }; }
    else return { ok: false, problem: `The template's heading is a ${f.toLowerCase()}. Use a photo (or no heading).` };
  }
  const names = placeholders(body?.text ?? "");
  const named = (t.parameterFormat ?? "").toUpperCase() === "NAMED" || names.some((n) => !/^\d+$/.test(n));
  let fill: Array<{ key: keyof Values; name: string | null }>;
  if (named) {
    const unique = [...new Set(names)];
    if (unique.length > 3) return { ok: false, problem: `The template has ${unique.length} named fill-ins; the app fills at most 3 ({{customer_name}}, {{products}}, {{link}}).` };
    fill = [];
    for (const n of unique) {
      const key = keyForName(n);
      if (!key) return { ok: false, problem: `The template has a fill-in {{${n}}} the app cannot fill. Use only {{customer_name}}, {{products}} and {{link}}.` };
      fill.push({ key, name: n });
    }
  } else {
    const count = new Set(names).size;
    if (count > 3) return { ok: false, problem: `The template has ${count} fill-ins; the app fills at most 3 ({{1}} first name, {{2}} products, {{3}} link).` };
    const order: Array<keyof Values> = count === 3 ? ["firstName", "products", "link"] : count === 2 ? ["firstName", "products"] : count === 1 ? ["products"] : [];
    fill = order.map((key) => ({ key, name: null }));
  }
  const lb = linkButton(t.components.find((c) => String(c.type).toUpperCase() === "BUTTONS")?.buttons ?? [], shopBase);
  if ("problem" in lb) return { ok: false, problem: lb.problem };
  const button = lb.button;
  const words = [photo ? "photo at the top" : "no photo", `${fill.length} fill-in${fill.length === 1 ? "" : "s"}${named ? " (named)" : ""}`, ...(button ? ["a link button"] : [])];
  return { ok: true, photo, body: fill, button, summary: words.join(", ") };
}

/** The link buttons of a template or card: each must open the online shop (review D32-02); one may have a fill-in. */
function linkButton(btns: NonNullable<TemplateComponent["buttons"]>, shopBase: string): { button: { index: number; base: string } | null } | { problem: string } {
  let button: { index: number; base: string } | null = null;
  const shop = shopBase.replace(/\/+$/, "");
  const opensShop = (url: string) => url === shop || url.startsWith(`${shop}/`);
  for (let i = 0; i < btns.length; i += 1) {
    const b = btns[i];
    if (String(b.type).toUpperCase() !== "URL" || !b.url) continue;
    if (placeholders(b.url).length > 0) {
      if (button) return { problem: "The template has two link buttons with fill-ins; use one." };
      const base = b.url.replace(/\{\{[^}]*\}\}.*$/, "");
      // The part we fill goes after the base; the base must already be the shop's address.
      if (!(base === `${shop}/` || opensShop(base))) return { problem: `The template's link button opens ${base}, not your online shop (${shop}). Change the button in WhatsApp Manager.` };
      button = { index: i, base };
    } else if (!opensShop(b.url)) {
      return { problem: `The template's link button opens ${b.url}, not your online shop (${shop}). Change the button in WhatsApp Manager.` };
    }
  }
  return { button };
}

/*
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, owner: "we need to send the photos directly", choice "Swipeable cards"): a swipeable cards
 * (carousel) template: a short line at the top, then 2 to 10 cards, each with a product photo, its name and a "See in
 * shop" button. The number of cards is fixed by the template; every card must have a photo at the top.
 * - Top line fill-ins: numbered {{1}} first name, {{2}} location (place and map link); named: customer_name (or name,
 *   first_name), location (or shop_location, address). At most two.
 * - Card words: none, or one fill-in (numbered {{1}} or named product_name / product / products / name / item): the
 *   product's name.
 * - Card link button: must open the online shop; with a fill-in it gets the rest of the product's own shop link.
 */
const CARD_NAMES = new Set(["product_name", "product", "products", "name", "item", "items"]);
function cardsShape(t: TemplateInfo, shopBase: string): Shape {
  const body = t.components.find((c) => String(c.type).toUpperCase() === "BODY");
  const car = t.components.find((c) => String(c.type).toUpperCase() === "CAROUSEL");
  const cards = car?.cards ?? [];
  if (cards.length < 2 || cards.length > 10) return { ok: false, problem: `A swipeable cards template needs 2 to 10 cards; this one has ${cards.length}.` };
  // The top line.
  const names = [...new Set(placeholders(body?.text ?? ""))];
  const named = (t.parameterFormat ?? "").toUpperCase() === "NAMED" || names.some((n) => !/^\d+$/.test(n));
  if (names.length > 2) return { ok: false, problem: `The cards template's top line has ${names.length} fill-ins; the app fills at most 2 (first name and location).` };
  const fill: Array<{ key: keyof Values; name: string | null }> = [];
  if (named) {
    for (const n of names) {
      const key = keyForName(n);
      if (key !== "firstName" && key !== "location") return { ok: false, problem: `The cards template's top line has {{${n}}}; use only {{customer_name}} and {{location}}.` };
      fill.push({ key, name: n });
    }
  } else {
    for (const [i, key] of (["firstName", "location"] as const).entries()) if (i < names.length) fill.push({ key, name: null });
  }
  // The cards: all alike.
  let shape: CardShape | null = null;
  for (const [i, card] of cards.entries()) {
    const comps = card.components ?? [];
    const head = comps.find((c) => String(c.type).toUpperCase() === "HEADER");
    if (!head || String(head.format ?? "").toUpperCase() !== "IMAGE") return { ok: false, problem: `Card ${i + 1} of the cards template has no photo at the top. Every card needs an image header.` };
    const words = [...new Set(placeholders(comps.find((c) => String(c.type).toUpperCase() === "BODY")?.text ?? ""))];
    if (words.length > 1) return { ok: false, problem: `Card ${i + 1} has ${words.length} fill-ins; a card can have one (the product name).` };
    const w = words[0];
    if (w !== undefined && !/^\d+$/.test(w) && !CARD_NAMES.has(w.toLowerCase())) return { ok: false, problem: `Card ${i + 1} has {{${w}}}; use {{product_name}} (or {{1}}).` };
    const lb = linkButton(comps.find((c) => String(c.type).toUpperCase() === "BUTTONS")?.buttons ?? [], shopBase);
    if ("problem" in lb) return { ok: false, problem: `Card ${i + 1}: ${lb.problem}` };
    const mine: CardShape = { count: cards.length, body: w === undefined ? 0 : /^\d+$/.test(w) ? 1 : "named", bodyName: w !== undefined && !/^\d+$/.test(w) ? w : null, button: lb.button };
    if (shape && JSON.stringify(shape) !== JSON.stringify(mine)) return { ok: false, problem: "The cards of the template are not all alike (same words and buttons); make them the same in WhatsApp Manager." };
    shape = mine;
  }
  return { ok: true, photo: false, body: fill, button: null, cards: shape as CardShape,
    summary: `swipeable cards: ${cards.length} product photos, ${fill.length} fill-in${fill.length === 1 ? "" : "s"} in the top line` };
}

/** The template parts to send for one customer. */
export function templateComponents(shape: Extract<Shape, { ok: true }>, v: Values, imageUrl: string, cards: CardValues[] = []): Record<string, unknown>[] {
  if (shape.cards) return cardsComponents(shape, shape.cards, v, cards);
  // Review D32-02: the link a customer will get must be the shop link we mean, checked before every send.
  if (shape.button && !v.link.startsWith(shape.button.base)) throw new Error(`The template's link button (${shape.button.base}) cannot open ${v.link}.`);
  const out: Record<string, unknown>[] = [];
  if (shape.photo) out.push({ type: "header", parameters: [{ type: "image", image: { link: imageUrl } }] });
  if (shape.body.length) {
    out.push({ type: "body", parameters: shape.body.map((p) => ({ type: "text", text: fillText(v[p.key]), ...(p.name ? { parameter_name: p.name } : {}) })) });
  }
  if (shape.button) {
    const rest = v.link.slice(shape.button.base.length);
    out.push({ type: "button", sub_type: "url", index: String(shape.button.index), parameters: [{ type: "text", text: rest }] });
  }
  return out;
}

/** A fill-in's words: one line, at most 500 characters; an empty one is refused (WhatsApp would refuse it). */
function fillText(v: string | undefined): string {
  const t = String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
  if (!t) throw new Error("A fill-in of the template would be empty (for the location, set the shop's place on Set-up > Brand).");
  return t;
}

/** The parts of a swipeable cards message: the top line, then exactly the template's number of cards. */
function cardsComponents(shape: Extract<Shape, { ok: true }>, cs: CardShape, v: Values, cards: CardValues[]): Record<string, unknown>[] {
  if (cards.length !== cs.count) throw new Error(`The cards template has ${cs.count} cards but ${cards.length} products were given.`);
  const out: Record<string, unknown>[] = [];
  if (shape.body.length) out.push({ type: "body", parameters: shape.body.map((p) => ({ type: "text", text: fillText(v[p.key]), ...(p.name ? { parameter_name: p.name } : {}) })) });
  out.push({
    type: "carousel",
    cards: cards.map((c, i) => {
      const comps: Record<string, unknown>[] = [{ type: "header", parameters: [{ type: "image", image: { link: c.imageUrl } }] }];
      if (cs.body !== 0) comps.push({ type: "body", parameters: [{ type: "text", text: fillText(c.productName), ...(cs.bodyName ? { parameter_name: cs.bodyName } : {}) }] });
      if (cs.button) {
        if (!c.link.startsWith(cs.button.base)) throw new Error(`The cards' link button (${cs.button.base}) cannot open ${c.link}.`);
        comps.push({ type: "button", sub_type: "url", index: String(cs.button.index), parameters: [{ type: "text", text: c.link.slice(cs.button.base.length) }] });
      }
      return { card_index: i, components: comps };
    }),
  });
  return out;
}
