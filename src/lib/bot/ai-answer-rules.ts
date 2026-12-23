/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.6 smarter customer chatbot): the rules for the chatbot's AI answers, pure (no
 * database, no network) so they can be tested on their own.
 *
 * The AI is handed only what a customer may see: the shop's name, the shop details the owner typed (timings,
 * address), the owner's saved answers, and shop items with their selling price and whether they are in stock. Never
 * cost, profit, stock counts, other customers or staff. Its answer is used only when it passes checkAiAnswer: not
 * empty, not too long, every number in it appears in those facts (so no invented price or time), and any link is one
 * of the shop's own. Otherwise the chat goes to a person, as before.
 */
import { matchProducts, normalize, type SavedAnswer, type ShopItem } from "./engine.ts";
import { inr0 as inr } from "../format.ts";

export const AI_ANSWER_MAX = 700;

/** The items worth showing the AI for this question: the best matches, else none (it then answers from the details). */
export function itemsFor(question: string, items: ShopItem[]): ShopItem[] {
  const strict = matchProducts(question, items);
  if (strict.length) return strict;
  const ws = new Set(normalize(question).split(" ").filter((w) => w.length >= 4));
  return items.filter((it) => normalize(`${it.name} ${it.fabric ?? ""}`).split(" ").some((w) => ws.has(w))).slice(0, 15);
}

export function buildFacts(o: { shopName: string; details: string; answers: SavedAnswer[]; items: ShopItem[]; shopUrl: string }): string {
  const lines = [`Shop: ${o.shopName}`];
  if (o.details.trim()) lines.push(`Shop details: ${o.details.trim().slice(0, 1500)}`);
  for (const a of o.answers.slice(0, 30)) lines.push(`Saved answer (${a.title}): ${a.reply.slice(0, 500)}`);
  for (const it of o.items.slice(0, 15))
    lines.push(`Item: ${it.name}${it.fabric ? ` (${it.fabric})` : ""}; ${it.fromPrice !== null ? `from ${inr(it.fromPrice)}` : "price on request"}; ${it.available ? "in stock" : "out of stock"}; ${o.shopUrl}/shop/${it.id}`);
  return lines.join("\n");
}

export const systemFor = (shopName: string) =>
  `You answer customers of ${shopName} on WhatsApp. Use ONLY the facts given. If the facts do not answer the question, ` +
  `answer null. Never guess prices, dates, times or stock. Never talk about cost, profit, staff or other customers. ` +
  `Reply in the customer's language, politely, in at most three short sentences. ` +
  `Reply with JSON only: {"answer": "your reply"} or {"answer": null}.`;

const numbersIn = (text: string) => (text.replace(/(\d),(?=\d)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).map((n) => n.replace(/\.0+$/, ""));
const linksIn = (text: string) => text.match(/https?:\/\/[^\s)]+/g) ?? [];

/** The answer to send, or the reason it is not used (the chat then goes to a person). */
export function checkAiAnswer(raw: string, facts: string): { ok: true; answer: string } | { ok: false; why: string } {
  const json = /\{[\s\S]*\}/.exec(raw)?.[0];
  if (!json) return { ok: false, why: "not JSON" };
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { return { ok: false, why: "not JSON" }; }
  const answer = (parsed as { answer?: unknown })?.answer;
  if (answer === null || answer === undefined) return { ok: false, why: "no answer in the facts" };
  if (typeof answer !== "string" || !answer.trim()) return { ok: false, why: "empty" };
  const text = answer.trim();
  if (text.length > AI_ANSWER_MAX) return { ok: false, why: "too long" };
  const known = new Set(numbersIn(facts));
  const strange = numbersIn(text).filter((n) => !known.has(n));
  if (strange.length) return { ok: false, why: `numbers not in the facts: ${strange.slice(0, 3).join(", ")}` };
  const factLinks = new Set(linksIn(facts));
  if (linksIn(text).some((l) => !factLinks.has(l.replace(/[.,!?]+$/, "")))) return { ok: false, why: "a link not in the facts" };
  return { ok: true, answer: text };
}
