/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.6): the checks on the chatbot's AI answers.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { buildFacts, checkAiAnswer, itemsFor } from "../src/lib/bot/ai-answer-rules.ts";

const items = [
  { id: 1, name: "Kanchi silk saree", fabric: "silk", fromPrice: 4500, available: true },
  { id: 2, name: "Cotton kurta", fabric: "cotton", fromPrice: 799, available: false },
];
const facts = buildFacts({ shopName: "Abhiram", details: "Open 10 am to 9 pm", answers: [{ id: 1, title: "Delivery", keywords: "deliver", reply: "We deliver within 5 km." }], items, shopUrl: "https://shop.example" });

test("facts hold selling price, in stock and the shop link only", () => {
  assert.match(facts, /Kanchi silk saree \(silk\); from ₹4,500; in stock; https:\/\/shop\.example\/shop\/1/);
  assert.match(facts, /Cotton kurta \(cotton\); from ₹799; out of stock/);
  assert.match(facts, /Saved answer \(Delivery\): We deliver within 5 km\./);
});

test("an answer is used only when every number and link is in the facts", () => {
  const ok = (a) => checkAiAnswer(JSON.stringify({ answer: a }), facts);
  assert.deepEqual(ok("Yes! The Kanchi silk saree is from ₹4,500 and in stock: https://shop.example/shop/1"), { ok: true, answer: "Yes! The Kanchi silk saree is from ₹4,500 and in stock: https://shop.example/shop/1" });
  assert.equal(ok("We are open 10 am to 9 pm.").ok, true);
  assert.match(ok("It is ₹3,999 today.").why, /3999/);
  assert.match(ok("We close at 8 pm.").why, /numbers not in the facts/);
  assert.match(ok("See https://other.example/x").why, /link/);
  assert.match(checkAiAnswer('{"answer": null}', facts).why, /no answer/);
  assert.match(checkAiAnswer("Sorry, I cannot help", facts).why, /not JSON/);
  assert.match(ok("x".repeat(800)).why, /too long/);
  assert.match(ok("   ").why, /empty/);
});

test("items for a question: best matches, else items sharing a word, else none", () => {
  assert.deepEqual(itemsFor("kanchi silk", items).map((i) => i.id), [1]);
  assert.deepEqual(itemsFor("anything in cotton", items).map((i) => i.id), [2]);
  assert.deepEqual(itemsFor("what time do you open", items), []);
});
