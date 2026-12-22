// Author: Ravi Shanker Vidapalapati
// Created (22 Dec 2026, tracker 1.81, reviews D26/D27): the customer chatbot's replies through the real routine
// (handleIncoming) on a test database, with WhatsApp faked. On 662ea8e a reply WhatsApp refused was lost: it was
// written down as sent, and the same message delivered again was skipped as already done.
// - a refused reply is sent again on redelivery (only it and those after it); accepted ones never twice
// - a reply WhatsApp may have accepted (no answer) is never sent again
// - a reply left "sending" (the app stopped) becomes "may have been sent" and is not sent again
// - two deliveries of one message at the same moment send each reply once
// - replies of the earlier version (no state) are never sent again

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

process.env.WHATSAPP_ACCESS_TOKEN ??= "synthetic-token";
process.env.WHATSAPP_PHONE_NUMBER_ID ??= "synthetic-sender";
const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const C = 880000 + Math.floor(Math.random() * 4000) * 2;
const run = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
let pool, bot, n = 0;

let answers = [];   // what WhatsApp answers, in turn: 200 (default), a status, or "lost" (no answer)
let sent = [];      // bodies WhatsApp accepted
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url).includes("graph.facebook.com")) return realFetch(url, init);
  const a = answers.shift() ?? 200;
  if (a === "lost") throw new Error("socket hang up");
  if (a !== 200) return new Response(JSON.stringify({ error: { message: `synthetic ${a}`, code: 131000 } }), { status: a });
  const body = JSON.parse(init.body);
  sent.push(body.text?.body ?? body.image?.caption ?? "");
  return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${sent.length}` }] }), { status: 200 });
};

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  bot = await import("../src/lib/bot/handle.ts");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [C, `Bot ${C}`]);
  await pool.query("INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value) VALUES (?, 'bot_enabled', '1'), (?, 'bot_welcome_on', '1'), (?, 'bot_shop_details', 'Open 10am to 9pm, Kukatpally')", [C, C, C]);
});
after(async () => {
  globalThis.fetch = realFetch;
  if (!enabled) return;
  await pool.end();
  (await import("../src/lib/db.ts")).db.end?.();
});

const customer = () => `9198${String(++n).padStart(2, "0")}${run.slice(-6).replace(/\D/g, "1").padEnd(6, "1")}`.slice(0, 12);
const msg = (from, id, text = "hi") => ({ from, text, id, name: "Padma" });
const states = async (id) => (await pool.query("SELECT send_status FROM acct_bot_messages WHERE legal_business_id = ? AND reply_to = ? ORDER BY id", [C, id]))[0].map((r) => r.send_status);

test("1.81: a reply WhatsApp refused is sent again when the message comes again; accepted replies are never sent twice", { skip: !enabled }, async () => {
  const from = customer(), id = `wamid.${run}.a`;
  sent = []; answers = [200, 400];   // the menu is accepted, the shop details refused
  await assert.rejects(bot.handleIncoming(C, msg(from, id)), bot.ChatbotReplyRefused);
  assert.equal(sent.length, 1);
  assert.deepEqual(await states(id), ["SENT", "REFUSED"]);
  answers = [];
  await bot.handleIncoming(C, msg(from, id));     // WhatsApp delivers it again (or the owner presses Send again)
  assert.equal(sent.length, 2, "only the refused one");
  assert.equal(sent[1], "Open 10am to 9pm, Kukatpally");
  assert.deepEqual(await states(id), ["SENT", "SENT"]);
  await bot.handleIncoming(C, msg(from, id));
  assert.equal(sent.length, 2, "nothing again once all are sent");
  const [[conv]] = await pool.query("SELECT COUNT(*) AS n FROM acct_bot_messages WHERE legal_business_id = ? AND wa_message_id = ?", [C, id]);
  assert.equal(Number(conv.n), 1, "the customer's message is kept once");
});

test("1.81: a reply that may have gone (no answer from WhatsApp) is never sent again; the ones after it still go", { skip: !enabled }, async () => {
  const from = customer(), id = `wamid.${run}.b`;
  sent = []; answers = ["lost", 200];
  await bot.handleIncoming(C, msg(from, id));
  assert.deepEqual(await states(id), ["UNKNOWN", "SENT"]);
  await bot.handleIncoming(C, msg(from, id));
  assert.equal(sent.length, 1, "the may-have-been-sent menu is not repeated");
});

test("1.81: a reply left 'sending' by an app that stopped becomes 'may have been sent' and is not sent again", { skip: !enabled }, async () => {
  const from = customer(), id = `wamid.${run}.c`;
  sent = []; answers = [200, 400];
  await assert.rejects(bot.handleIncoming(C, msg(from, id)), bot.ChatbotReplyRefused);
  await pool.query("UPDATE acct_bot_messages SET send_status = 'SENDING', sending_at = NOW() - INTERVAL 5 MINUTE WHERE legal_business_id = ? AND reply_to = ? AND send_status = 'REFUSED'", [C, id]);
  await bot.handleIncoming(C, msg(from, id));
  assert.equal(sent.length, 1);
  assert.deepEqual(await states(id), ["SENT", "UNKNOWN"]);
});

test("1.81: two deliveries of the same message at the same moment send each reply once", { skip: !enabled }, async () => {
  const from = customer(), id = `wamid.${run}.d`;
  sent = []; answers = [];
  await Promise.allSettled([bot.handleIncoming(C, msg(from, id)), bot.handleIncoming(C, msg(from, id))]);
  await bot.handleIncoming(C, msg(from, id));
  assert.equal(sent.length, 2, "menu and shop details, once each");
  assert.equal(new Set(sent).size, 2);
});

test("1.81: replies of the earlier version (no state) are never sent again", { skip: !enabled }, async () => {
  const from = customer(), id = `wamid.${run}.e`;
  const [cv] = await pool.query("INSERT INTO acct_bot_conversations (legal_business_id, wa_number) VALUES (?, ?)", [C, from]);
  await pool.query("INSERT INTO acct_bot_messages (legal_business_id, conversation_id, direction, body, kind, wa_message_id) VALUES (?, ?, 'IN', 'hi', 'GREETING', ?)", [C, cv.insertId, id]);
  await pool.query("INSERT INTO acct_bot_messages (legal_business_id, conversation_id, direction, body, kind) VALUES (?, ?, 'OUT', 'old reply', 'GREETING')", [C, cv.insertId]);
  sent = []; answers = [];
  await bot.handleIncoming(C, msg(from, id));
  assert.equal(sent.length, 0);
});
