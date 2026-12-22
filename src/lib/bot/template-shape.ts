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
};
export type TemplateInfo = { name: string; language: string; status: string; parameterFormat?: string; components: TemplateComponent[] };
export type Values = { firstName: string; products: string; link: string };
export type Shape =
  | { ok: true; photo: boolean; body: Array<{ key: keyof Values; name: string | null }>; button: { index: number; base: string } | null; summary: string }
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
  let button: { index: number; base: string } | null = null;
  const btns = t.components.find((c) => String(c.type).toUpperCase() === "BUTTONS")?.buttons ?? [];
  const shop = shopBase.replace(/\/+$/, "");
  const opensShop = (url: string) => url === shop || url.startsWith(`${shop}/`);
  for (let i = 0; i < btns.length; i += 1) {
    const b = btns[i];
    if (String(b.type).toUpperCase() !== "URL" || !b.url) continue;
    if (placeholders(b.url).length > 0) {
      if (button) return { ok: false, problem: "The template has two link buttons with fill-ins; use one." };
      const base = b.url.replace(/\{\{[^}]*\}\}.*$/, "");
      // The part we fill goes after the base; the base must already be the shop's address.
      if (!(base === `${shop}/` || opensShop(base))) return { ok: false, problem: `The template's link button opens ${base}, not your online shop (${shop}). Change the button in WhatsApp Manager.` };
      button = { index: i, base };
    } else if (!opensShop(b.url)) {
      return { ok: false, problem: `The template's link button opens ${b.url}, not your online shop (${shop}). Change the button in WhatsApp Manager.` };
    }
  }
  const words = [photo ? "photo at the top" : "no photo", `${fill.length} fill-in${fill.length === 1 ? "" : "s"}${named ? " (named)" : ""}`, ...(button ? ["a link button"] : [])];
  return { ok: true, photo, body: fill, button, summary: words.join(", ") };
}

/** The template parts to send for one customer. */
export function templateComponents(shape: Extract<Shape, { ok: true }>, v: Values, imageUrl: string): Record<string, unknown>[] {
  // Review D32-02: the link a customer will get must be the shop link we mean, checked before every send.
  if (shape.button && !v.link.startsWith(shape.button.base)) throw new Error(`The template's link button (${shape.button.base}) cannot open ${v.link}.`);
  const out: Record<string, unknown>[] = [];
  if (shape.photo) out.push({ type: "header", parameters: [{ type: "image", image: { link: imageUrl } }] });
  if (shape.body.length) {
    out.push({ type: "body", parameters: shape.body.map((p) => ({ type: "text", text: v[p.key].replace(/\s+/g, " ").slice(0, 500), ...(p.name ? { parameter_name: p.name } : {}) })) });
  }
  if (shape.button) {
    const rest = v.link.slice(shape.button.base.length);
    out.push({ type: "button", sub_type: "url", index: String(shape.button.index), parameters: [{ type: "text", text: rest }] });
  }
  return out;
}
