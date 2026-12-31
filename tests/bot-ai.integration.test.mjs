// Author: Ravi Shanker Vidapalapati
// Created (23 Dec 2026, tracker 4.6 smarter customer chatbot): through the real chatbot (handleIncoming) on a real
// test database, with the AI service and WhatsApp replaced by stand-ins.
// Off (the default): a question the bot cannot answer goes to a person and nothing is sent to the AI. On: the AI gets
// shop facts only (never the customer's number, cost or stock counts) and its checked answer is sent; an answer with a
// price not in the facts, or no answer from the AI, sends the chat to a person as before.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

process.env.AI_PROVIDER = "ollama";
process.env.OLLAMA_URL = "https://ai.example.test";
process.env.OLLAMA_KEY = "k";
process.env.WHATSAPP_ACCESS_TOKEN ??= "synthetic-token";
process.env.WHATSAPP_PHONE_NUMBER_ID ??= "synthetic-sender";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 920000 + Math.floor(Math.random() * 4000) * 2;
const P = B;
let pool, bot, n = 0;
let sent = [], aiBodies = [], aiReply = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("graph.facebook.com")) { sent.push(JSON.parse(init.body).text?.body ?? ""); return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${sent.length}` }] }), { status: 200 }); }
  if (u.startsWith("https://ai.example.test")) {
    aiBodies.push(String(init.body));
    if (aiReply === "down") throw new Error("connect ECONNREFUSED");
    // 31 Dec 2026 (D35-02): an object is the AI's choice ({refs, lang}); a string is the old free-text shape.
    const content = aiReply !== null && typeof aiReply === "object" ? JSON.stringify(aiReply) : JSON.stringify({ answer: aiReply });
    return new Response(JSON.stringify({ done: true, message: { role: "assistant", content } }), { status: 200 });
  }
  return realFetch(url, init);
};

async function ask(from, text) {
  const id = `wamid.ai.${B}.${++n}`;
  await pool.query("INSERT INTO acct_whatsapp_inbox (provider_message_id, legal_business_id, from_phone, status, attempts, claimed_at) VALUES (?, ?, ?, 'RECEIVED', 1, NOW())", [id, B, from]);
  sent = []; aiBodies = [];
  await bot.handleIncoming(B, { from, text, id, name: "Sita", attempt: 1 });
  const [rows] = await pool.query("SELECT kind FROM acct_bot_messages WHERE legal_business_id = ? AND reply_to = ? ORDER BY id", [B, id]);
  const [conv] = await pool.query("SELECT status FROM acct_bot_conversations WHERE legal_business_id = ? AND wa_number = ?", [B, from]);
  return { kinds: rows.map((r) => r.kind), status: conv[0]?.status };
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  bot = await import("../src/lib/bot/handle.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [B, `Bot ${B}`]);
  await pool.query("INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value) VALUES (?, 'bot_enabled', '1'), (?, 'bot_shop_details', 'Open 10 am to 9 pm, every day')", [B, B]);
  await pool.query("INSERT INTO acct_products (id, legal_business_id, division_id, category_id, product_code, product_name, show_in_shop, created_by) VALUES (?, ?, 1, 1, 'P1', 'Kanchi silk saree', 1, 1)", [P, B]);
  await pool.query("INSERT INTO acct_product_variants (legal_business_id, division_id, product_id, sku, shop_price, created_by, status) VALUES (?, 1, ?, ?, 4500, 1, 'ACTIVE')", [B, P, `KS${B}`]);
});

after(async () => {
  globalThis.fetch = realFetch;
  if (!enabled) return;
  // Clean-up may fail (posted journals keep their user); the connections are closed either way, so the suite ends.
  try {
    for (const t of ["acct_bot_messages", "acct_bot_conversations", "acct_whatsapp_inbox", "acct_business_settings", "acct_product_variants", "acct_products", "acct_audit_events"])
      await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [B]).catch(() => undefined);
    await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [B]);
  } finally {
    await pool.end();
    await (await import("../src/lib/db.ts")).db.end();
  }
});

test("off by default: a question the bot cannot answer goes to a person; nothing goes to the AI", { skip: !enabled }, async () => {
  aiReply = "We close at 9 pm.";
  const r = await ask("919800000011", "till what time is the shop open on sunday");
  assert.equal(aiBodies.length, 0);
  assert.ok(r.kinds.includes("HANDOFF"), r.kinds.join());
  assert.equal(r.status, "NEEDS_PERSON");
});

test("on: the AI gets shop facts only; it chooses, and the app sends the chosen fact's own words", { skip: !enabled }, async () => {
  await pool.query("INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value) VALUES (?, 'bot_ai_answers', '1')", [B]);
  aiReply = { refs: ["D"], lang: "en" };
  const r = await ask("919800000012", "till what time is the shop open on sunday");
  assert.equal(aiBodies.length, 1);
  const body = aiBodies[0];
  assert.match(body, /Open 10 am to 9 pm/);
  assert.doesNotMatch(body, /919800000012|9800000012/, "never the customer's number");
  assert.deepEqual(r.kinds.filter((k) => k !== "GREETING"), ["AI_ANSWER"]);
  assert.notEqual(r.status, "NEEDS_PERSON");
  assert.ok(sent.some((t) => t.startsWith("Open 10 am to 9 pm, every day") && /reply 3/.test(t)), sent.join(" | "));
});

// Shop items are read through the web shop's loader, which needs a web request (in the app the bot runs inside the
// webhook request); here outside one, so the item replies themselves are tested in bot-ai-rules.test.mjs.
test("D35-02: the AI's own words are never sent; a choice that is not one of the facts goes to a person", { skip: !enabled }, async () => {
  aiReply = { refs: ["D"], lang: "en", answer: "Only ₹799 today, free delivery! www.fake.example" };
  const r = await ask("919800000016", "where is your shop exactly, any offer for diwali");
  assert.deepEqual(r.kinds.filter((k) => k !== "GREETING"), ["AI_ANSWER"]);
  assert.ok(sent.some((t) => t.startsWith("Open 10 am to 9 pm, every day")), sent.join(" | "));
  assert.doesNotMatch(sent.join(" "), /799|free delivery|fake\.example/i);
  aiReply = { refs: ["I7"], lang: "en" };
  const r2 = await ask("919800000017", "where is your shop exactly, any offer for diwali");
  assert.equal(r2.status, "NEEDS_PERSON");
  assert.ok(!r2.kinds.includes("AI_ANSWER"));
  aiReply = "We give free delivery, guaranteed by tomorrow."; // the old free-text shape
  const r3 = await ask("919800000018", "do you give free delivery");
  assert.equal(r3.status, "NEEDS_PERSON");
  assert.doesNotMatch(sent.join(" "), /guaranteed/);
});

test("on: an invented price, or no answer from the AI, sends the chat to a person as before", { skip: !enabled }, async () => {
  aiReply = "The Kanchi silk saree is ₹3,999 today.";
  const r1 = await ask("919800000013", "any discount on the kanchi silk saree for diwali");
  assert.equal(aiBodies.length, 1);
  assert.ok(!r1.kinds.includes("AI_ANSWER"), r1.kinds.join());
  assert.equal(r1.status, "NEEDS_PERSON");
  assert.ok(!sent.some((t) => /3,999/.test(t)));
  aiReply = "down";
  const r2 = await ask("919800000014", "do you deliver to vizag");
  assert.equal(r2.status, "NEEDS_PERSON");
  aiReply = null;
  const r3 = await ask("919800000015", "do you do blouse stitching");
  assert.equal(r3.status, "NEEDS_PERSON");
});
