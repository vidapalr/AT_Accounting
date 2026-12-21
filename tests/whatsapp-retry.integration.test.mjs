// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, review D25-F02): a WhatsApp message is never lost after a failure, and a retry never makes
// anything twice. Through the real webhook routine (processWebhook), the real inbox, the real assistant code and the
// real draft saving, on a real test database (migrations 143 and 144 applied). Only the outside services are faked:
// the AI provider (fetch to api.anthropic.com) and WhatsApp sending (fetch to graph.facebook.com).
// The reviewer's scenario: a staff request is recorded, the AI fails before the draft is made, WhatsApp delivers the
// same message again. On 568c55b the second delivery was skipped as a repeat and no draft was ever made.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

process.env.ANTHROPIC_API_KEY ??= "synthetic-test-key";
const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const W = 860000 + Math.floor(Math.random() * 4000) * 2, OTHER = W + 1;
const run = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const PN = `pn-${run}`;
const STAFF = "98765" + String(10000 + Math.floor(Math.random() * 89999)).slice(0, 5);
let pool, processWebhook, inbox;

// The AI provider and WhatsApp, faked. `ai` is a list of answers to give in turn: "fail" or a ready response body.
let ai = [];
let aiCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("api.anthropic.com")) {
    aiCalls++;
    const next = ai.shift() ?? "fail";
    if (next === "fail") return new Response("overloaded", { status: 529 });
    return new Response(JSON.stringify(next), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (u.includes("graph.facebook.com")) return new Response(JSON.stringify({ messages: [{ id: "wamid.sent" }] }), { status: 200 });
  return realFetch(url, init);
};
const saveNote = (text) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: `tu-${Math.random()}`, name: "save_draft", input: { kind: "NOTE", details: { text } } }] });
const finished = { stop_reason: "end_turn", content: [{ type: "text", text: "Saved for the owner." }] };

const delivery = (id, words) => ({ entry: [{ changes: [{ value: {
  metadata: { phone_number_id: PN },
  contacts: [{ wa_id: `91${STAFF}`, profile: { name: "Ravi staff" } }],
  messages: [{ id, from: `91${STAFF}`, type: "text", timestamp: String(Math.floor(Date.now() / 1000)), text: { body: words } }],
} }] }] });
const row = async (id) => (await pool.query("SELECT status, attempts, legal_business_id, payload_json, last_error FROM acct_whatsapp_inbox WHERE provider_message_id = ?", [id]))[0][0];
const drafts = async (id) => (await pool.query("SELECT id, kind, source_ref FROM acct_ai_drafts WHERE legal_business_id = ? AND source_ref = ?", [W, `wa:${id}`]))[0];
const historyOf = async (id) => (await pool.query("SELECT h.attempt, h.status FROM acct_whatsapp_inbox_history h JOIN acct_whatsapp_inbox i ON i.id = h.inbox_id WHERE i.provider_message_id = ? ORDER BY h.id", [id]))[0].map((r) => `${r.attempt}:${r.status}`);

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  ({ processWebhook } = await import("../src/lib/whatsapp-message.ts"));
  inbox = await import("../src/lib/whatsapp-inbox.ts");
  for (const id of [W, OTHER]) await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [id, `WA retry ${id}`]);
  await pool.query("INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value) VALUES (?, 'wa_phone_number_id', ?)", [W, PN]);
  await pool.query("INSERT INTO acct_employees (legal_business_id, full_name, monthly_salary, created_by, status, whatsapp_number) VALUES (?, 'Ravi staff', 0, 1, 'ACTIVE', ?)", [W, STAFF]);
});
after(async () => {
  globalThis.fetch = realFetch;
  if (!enabled) return;
  await pool.query("DELETE h FROM acct_whatsapp_inbox_history h JOIN acct_whatsapp_inbox i ON i.id = h.inbox_id WHERE i.provider_message_id LIKE ?", [`wamid.${run}%`]);
  await pool.query("DELETE FROM acct_whatsapp_inbox WHERE provider_message_id LIKE ?", [`wamid.${run}%`]);
  for (const id of [W, OTHER]) {
    for (const t of ["acct_ai_drafts", "acct_employees", "acct_business_settings", "acct_audit_events"]) await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [id]);
    await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [id]);
  }
  await pool.end(); (await import("../src/lib/db.ts")).db.end?.();
});

test("D25-F02 regression: the AI fails before the draft; the same message delivered again makes the draft once", { skip: !enabled }, async () => {
  const id = `wamid.${run}-a`;
  ai = ["fail"];
  assert.equal(await processWebhook(delivery(id, "spent 200 on auto"), W), true, "asks WhatsApp to deliver again");
  let r = await row(id);
  assert.equal(r.status, "FAILED");
  assert.equal(Number(r.attempts), 1);
  assert.match(String(r.payload_json), /spent 200 on auto/, "the message itself is kept");
  assert.match(String(r.last_error), /could not be reached/);
  assert.equal((await drafts(id)).length, 0);

  ai = [saveNote("Spent 200 on auto"), finished];
  assert.equal(await processWebhook(delivery(id, "spent 200 on auto"), W), false, "handled: 200 to WhatsApp");
  r = await row(id);
  assert.equal(r.status, "DONE");
  assert.equal(Number(r.attempts), 2);
  assert.equal((await drafts(id)).length, 1, "the draft was made on the second attempt");

  const callsBefore = aiCalls;
  assert.equal(await processWebhook(delivery(id, "spent 200 on auto"), W), false);
  assert.equal(aiCalls, callsBefore, "a third delivery of a done message is a repeat: the AI is not asked");
  assert.equal((await drafts(id)).length, 1, "still one draft");
  assert.equal(await inbox.finishMessage(pool, id, 1), false, "the older attempt finishing late changes nothing");
  assert.deepEqual(await historyOf(id), ["1:RECEIVED", "1:FAILED", "2:RECEIVED", "2:DONE"]);
});

test("D25-F02: the draft was saved, then the AI failed; the retry does not make a second draft or ask the AI again", { skip: !enabled }, async () => {
  const id = `wamid.${run}-b`;
  ai = [saveNote("Received 10 Kanchi sarees"), "fail"];
  assert.equal(await processWebhook(delivery(id, "received 10 kanchi sarees"), W), true);
  assert.equal((await row(id)).status, "FAILED");
  assert.equal((await drafts(id)).length, 1, "the draft was saved before the failure");
  const callsBefore = aiCalls;
  assert.equal(await processWebhook(delivery(id, "received 10 kanchi sarees"), W), false);
  assert.equal(aiCalls, callsBefore, "the retry sees the saved draft and does not ask again");
  assert.equal((await row(id)).status, "DONE");
  assert.equal((await drafts(id)).length, 1);
});

test("D25-F02: after the attempt limit it waits for a person; Try again and Close are this company's only", { skip: !enabled }, async () => {
  const id = `wamid.${run}-c`;
  for (let i = 1; i <= inbox.MAX_ATTEMPTS; i++) {
    ai = ["fail"];
    assert.equal(await processWebhook(delivery(id, "advance 500 please"), W), i < inbox.MAX_ATTEMPTS, `attempt ${i}`);
  }
  assert.equal(Number((await row(id)).attempts), inbox.MAX_ATTEMPTS);
  ai = ["fail"];
  assert.equal(await processWebhook(delivery(id, "advance 500 please"), W), false, "past the limit: not asked again");
  assert.equal(Number((await row(id)).attempts), inbox.MAX_ATTEMPTS);

  const waiting = await inbox.inboxProblems(pool, W);
  const mine = waiting.find((p) => p.providerId === id);
  assert.ok(mine, "listed for the owner");
  assert.equal(mine.text, "advance 500 please");
  assert.deepEqual(await inbox.inboxProblems(pool, OTHER), [], "another company sees nothing");
  assert.equal(await inbox.retryByPerson(pool, OTHER, id, 1), null, "another company cannot try it");
  assert.equal(await inbox.closeByPerson(pool, OTHER, id, 1, "not mine"), false, "nor close it");

  const taken = await inbox.retryByPerson(pool, W, id, 1);
  assert.equal(taken.attempt, inbox.MAX_ATTEMPTS + 1);
  assert.equal(taken.payload.text.body, "advance 500 please");
  assert.equal(await inbox.closeByPerson(pool, W, id, 1, "while running"), false, "an attempt running now cannot be closed");
  await inbox.failMessage(pool, id, taken.attempt, new Error("still down"));
  assert.equal(await inbox.closeByPerson(pool, W, id, 1, "Called Ravi, paid by hand"), true);
  assert.equal((await row(id)).status, "CLOSED");
  assert.equal(await inbox.retryByPerson(pool, W, id, 1), null, "closed: no more attempts");
});

test("D25-F02: an attempt stopped part way is tried again only after it is stuck; a running one is left alone", { skip: !enabled }, async () => {
  const id = `wamid.${run}-d`;
  const first = await inbox.claimMessage(pool, { businessId: W, providerId: id, phoneNumberId: PN, from: STAFF, payload: { id } });
  assert.deepEqual(first, { claim: "new", attempt: 1 });
  assert.equal((await inbox.claimMessage(pool, { businessId: W, providerId: id, phoneNumberId: PN, from: STAFF })).claim, "repeat", "running: left alone");
  await pool.query(`UPDATE acct_whatsapp_inbox SET claimed_at = NOW() - INTERVAL ${inbox.STUCK_MINUTES + 1} MINUTE WHERE provider_message_id = ?`, [id]);
  const again = await inbox.claimMessage(pool, { businessId: W, providerId: id, phoneNumberId: PN, from: STAFF });
  assert.deepEqual(again, { claim: "retry", attempt: 2 });
  assert.equal(await inbox.finishMessage(pool, id, 1), false, "the stuck first attempt ending late changes nothing");
  assert.equal(await inbox.finishMessage(pool, id, 2), true);
  const both = await Promise.all([1, 2].map(() => inbox.claimMessage(pool, { businessId: W, providerId: `${id}-x`, phoneNumberId: PN, from: STAFF })));
  assert.deepEqual(both.map((b) => b.claim).sort(), ["new", "repeat"], "two deliveries at once: one attempt");
});

test("D25-09 + F02: a message to a number linked to no company is held with its words, not handled", { skip: !enabled }, async () => {
  const id = `wamid.${run}-e`;
  const body = delivery(id, "IN");
  body.entry[0].changes[0].value.metadata.phone_number_id = `unlinked-${run}`;
  assert.equal(await processWebhook(body, W), false);
  const r = await row(id);
  assert.equal(r.status, "HELD");
  assert.equal(r.legal_business_id, null);
  assert.match(String(r.payload_json), /"IN"/);
});
