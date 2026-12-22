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
// Changed 21 Dec 2026 (review D26-04): WhatsApp sending is switched on with fake keys, so replies are really sent (to
// the faked graph.facebook.com) and a refusal can be tested.
process.env.WHATSAPP_ACCESS_TOKEN ??= "synthetic-token";
process.env.WHATSAPP_PHONE_NUMBER_ID ??= "synthetic-sender";
const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const W = 860000 + Math.floor(Math.random() * 4000) * 2, OTHER = W + 1;
const DRAWER = W * 10 + 1; // the company's cash drawer (22 Dec 2026)
const run = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const PN = `pn-${run}`;
const STAFF = "98765" + String(10000 + Math.floor(Math.random() * 89999)).slice(0, 5);
let pool, processWebhook, inbox;

// The AI provider and WhatsApp, faked. `ai` is a list of answers to give in turn: "fail" or a ready response body.
let ai = [];
let aiCalls = 0;
let graph = [];          // answers WhatsApp gives to our replies in turn: 200 (default) or a refusal status
let sent = [];           // replies WhatsApp accepted
let asked = [];          // the question words the assistant was given
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("api.anthropic.com")) {
    aiCalls++;
    const body = JSON.parse(init.body);
    const firstUser = body.messages.find((m) => m.role === "user");
    if (typeof firstUser?.content === "string") asked.push(firstUser.content);
    const next = ai.shift() ?? "fail";
    if (next === "fail") return new Response("overloaded", { status: 529 });
    return new Response(JSON.stringify(next), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (u.includes("graph.facebook.com")) {
    const status = graph.shift() ?? 200;
    if (typeof status === "function") return status(init); // a test-made answer (added 21 Dec 2026, D29-03 retest)
    if (status === "unreachable") throw new TypeError("fetch failed (synthetic: WhatsApp did not answer)");
    if (status !== 200) return new Response(JSON.stringify({ error: { message: "synthetic refusal" } }), { status });
    sent.push(JSON.parse(init.body).text?.body);
    return new Response(JSON.stringify({ messages: [{ id: "wamid.sent" }] }), { status: 200 });
  }
  return realFetch(url, init);
};
// Changed 21 Dec 2026 (review D27-04): the assistant writes down the list of actions first (plan_actions), then saves.
const planned = (items) => ({ type: "tool_use", id: `tp-${Math.random()}`, name: "plan_actions", input: { actions: items } });
// Changed 21 Dec 2026 (review D29-02): money actions are listed with their amount (expect.amount).
const saveNote = (text, items = [{ kind: "NOTE", summary: text }]) => ({ stop_reason: "tool_use", content: [planned(items), { type: "tool_use", id: `tu-${Math.random()}`, name: "save_draft", input: { kind: "NOTE", details: { text } } }] });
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
  // Added 22 Dec 2026 (review D29-02 retest): drafts are checked against a real drawer.
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by) VALUES (?, ?, 'C1', 'Shop', 'SHOP_CASH', 'Counter', 1, 1)`, [DRAWER, W]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  await pool.query("INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value) VALUES (?, 'wa_phone_number_id', ?)", [W, PN]);
  await pool.query("INSERT INTO acct_employees (legal_business_id, full_name, monthly_salary, created_by, status, whatsapp_number) VALUES (?, 'Ravi staff', 0, 1, 'ACTIVE', ?)", [W, STAFF]);
});
after(async () => {
  globalThis.fetch = realFetch;
  if (!enabled) return;
  await pool.query("DELETE h FROM acct_whatsapp_inbox_history h JOIN acct_whatsapp_inbox i ON i.id = h.inbox_id WHERE i.provider_message_id LIKE ?", [`wamid.${run}%`]);
  await pool.query("DELETE FROM acct_whatsapp_inbox WHERE provider_message_id LIKE ?", [`wamid.${run}%`]);
  for (const id of [W, OTHER]) {
    for (const t of ["acct_ai_drafts", "acct_ai_request_actions", "acct_employees", "acct_business_settings", "acct_audit_events"]) await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [id]);
    await pool.query("DELETE FROM acct_cash_accounts WHERE legal_business_id = ?", [id]); // added 22 Dec 2026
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

// Changed 21 Dec 2026 (review D26-05): before, the retry answered "already received" without asking the assistant, so
// the unfinished part of a message was never done. Now it is told what is saved and does the rest.
test("D26-05 regression: two requests in one message, the first saved, then the AI failed: the retry does only the second", { skip: !enabled }, async () => {
  const id = `wamid.${run}-b`;
  const words = "received 3 kanchi sarees and spent 200 on transport";
  ai = [saveNote("Received 3 Kanchi sarees", [{ kind: "NOTE", summary: "Received 3 Kanchi sarees" }, { kind: "SHOP_SPENDING", summary: "200 on transport", expect: { amount: 200 } }]), "fail"];
  assert.equal(await processWebhook(delivery(id, words), W), true);
  assert.equal((await row(id)).status, "FAILED");
  assert.equal((await drafts(id)).length, 1, "the first part was saved before the failure");
  asked = [];
  const spend = { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu-s", name: "save_draft", input: { kind: "SHOP_SPENDING", details: { amount: "200", drawerId: DRAWER, drawerName: "Shop", kind: "TRANSPORT", note: "transport" } } }] };
  // The assistant also saves the first part again, in other words: it is recognised as the same draft.
  ai = [saveNote("Received 3 Kanchi sarees"), spend, finished];
  assert.equal(await processWebhook(delivery(id, words), W), false);
  assert.match(asked[0], /Already saved from this same request/, "the assistant is told what is already saved");
  assert.match(asked[0], /Received 3 Kanchi sarees/);
  const saved = await drafts(id);
  assert.deepEqual(saved.map((d) => d.kind).sort(), ["NOTE", "SHOP_SPENDING"], "both parts, each once");
  assert.equal((await row(id)).status, "DONE");
});

// Added 21 Dec 2026 (review D26-04). Failed on b7e8178 (the refusal was ignored and the message counted as done).
test("D26-04 regression: WhatsApp refuses the reply: the work stays saved once, only the reply is sent again", { skip: !enabled }, async () => {
  const id = `wamid.${run}-r`;
  ai = [saveNote("Spent 80 on tea"), finished];
  graph = [400]; // changed 21 Dec 2026 (review D31): a 503 is now "may have been sent"; a 400 is a clear refusal
  sent = [];
  assert.equal(await processWebhook(delivery(id, "spent 80 on tea"), W), true, "asks WhatsApp to deliver again");
  let r = (await pool.query("SELECT status, work_done, reply_text, replied_at, last_error FROM acct_whatsapp_inbox WHERE provider_message_id = ?", [id]))[0][0];
  assert.equal(r.status, "FAILED");
  assert.equal(Number(r.work_done), 1, "the work is saved");
  // Changed 21 Dec 2026 (review D27-04): the reply is built by the app from the drafts saved, not the assistant's words.
  assert.match(String(r.reply_text), /^Saved for the owner to approve: /);
  assert.equal(r.replied_at, null);
  assert.match(String(r.last_error), /did not accept the reply/);
  assert.equal((await drafts(id)).length, 1);
  const callsBefore = aiCalls;
  assert.equal(await processWebhook(delivery(id, "spent 80 on tea"), W), false);
  assert.equal(aiCalls, callsBefore, "the assistant is not asked again: the work was done");
  assert.equal(sent.length, 1, "the kept reply is sent once");
  assert.match(sent[0], /^Saved for the owner to approve: /);
  r = (await pool.query("SELECT status, replied_at FROM acct_whatsapp_inbox WHERE provider_message_id = ?", [id]))[0][0];
  assert.equal(r.status, "DONE");
  assert.notEqual(r.replied_at, null);
  assert.equal((await drafts(id)).length, 1, "still one draft");
});

// Added 21 Dec 2026 (review D26-03). Failed on b7e8178 (the second delivery was a repeat; the message stayed held).
test("D26-03 regression: held while the company could not be looked up, handled once it is known; unlinked stays held", { skip: !enabled }, async () => {
  const id = `wamid.${run}-h`;
  const held = await inbox.claimMessage(pool, { businessId: null, providerId: id, phoneNumberId: PN, from: STAFF, payload: { id }, note: "company lookup failed", holdReason: "LOOKUP_FAILED" });
  assert.equal(held.claim, "held");
  assert.equal((await inbox.claimMessage(pool, { businessId: OTHER, providerId: id, phoneNumberId: "another-number", from: STAFF })).claim, "repeat", "not taken through another number");
  const again = await inbox.claimMessage(pool, { businessId: W, providerId: id, phoneNumberId: PN, from: STAFF });
  assert.deepEqual(again, { claim: "retry", attempt: 2 });
  const r = await row(id);
  assert.equal(Number(r.legal_business_id), W);
  assert.equal(r.status, "RECEIVED");

  const un = `wamid.${run}-u`;
  await inbox.claimMessage(pool, { businessId: null, providerId: un, phoneNumberId: PN, from: STAFF, payload: { id: un }, note: "no company linked to this WhatsApp number", holdReason: "UNLINKED" });
  assert.equal((await inbox.claimMessage(pool, { businessId: W, providerId: un, phoneNumberId: PN, from: STAFF })).claim, "repeat", "an unlinked message is never taken by a company");
  assert.equal((await row(un)).legal_business_id, null);
  // Only the server operator assigns it, with the script.
  const { spawnSync } = await import("node:child_process");
  // Changed 21 Dec 2026 (review D27): the operator's name and reason are required and recorded.
  const out = spawnSync(process.execPath, ["scripts/assign-held-message.mjs", un, String(W), "--by", "Test operator", "--why", "Checked with the owner"], { encoding: "utf8", env: process.env });
  assert.equal(out.status, 0, out.stderr);
  const a = await row(un);
  assert.deepEqual([Number(a.legal_business_id), a.status], [W, "FAILED"], "assigned: its owner can now Try again");
  assert.ok((await inbox.inboxProblems(pool, W)).some((p) => p.providerId === un));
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

// Added 21 Dec 2026 (review D27-04). On 22e4c56 the assistant's "Everything is saved" was sent and the message was DONE.
test("D27-04 regression: the assistant says everything is saved but one listed action has no draft: the message stays unfinished", { skip: !enabled }, async () => {
  const id = `wamid.${run}-p`;
  const words = "received 3 pieces and spent 200 on transport";
  const both = [{ kind: "NOTE", summary: "Received 3 pieces" }, { kind: "SHOP_SPENDING", summary: "200 on transport", expect: { amount: 200 } }];
  ai = [saveNote("Received 3 pieces", both), { stop_reason: "end_turn", content: [{ type: "text", text: "Everything is saved." }] }];
  sent = [];
  assert.equal(await processWebhook(delivery(id, words), W), true, "asked to deliver again");
  let r = await row(id);
  assert.equal(r.status, "FAILED");
  assert.match(String(r.last_error), /^Not finished: 200 on transport/);
  assert.deepEqual(sent, [], "no 'everything is saved' reply went to the staff member");
  const spend = { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu-s2", name: "save_draft", input: { kind: "SHOP_SPENDING", action: 2, details: { amount: "200", drawerId: DRAWER, drawerName: "Shop", kind: "TRANSPORT", note: "transport" } } }] };
  ai = [spend, { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] }];
  assert.equal(await processWebhook(delivery(id, words), W), false);
  r = await row(id);
  assert.equal(r.status, "DONE");
  assert.deepEqual((await drafts(id)).map((d) => d.kind).sort(), ["NOTE", "SHOP_SPENDING"]);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^Saved for the owner to approve: .*Received 3 pieces.*; /, "the reply lists what was really saved");
});

test("D27-04: drafts saved for a message with no list of actions (an older attempt) cannot be confirmed complete", { skip: !enabled }, async () => {
  const id = `wamid.${run}-o`;
  await pool.query("INSERT INTO acct_ai_drafts (legal_business_id, kind, summary, payload_json, source, from_phone, source_ref) VALUES (?, 'NOTE', 'Old draft', '{\"text\":\"x\"}', 'WHATSAPP', ?, ?)", [W, STAFF, `wa:${id}`]);
  ai = [{ stop_reason: "end_turn", content: [{ type: "text", text: "Everything is saved." }] }];
  assert.equal(await processWebhook(delivery(id, "old message"), W), true);
  assert.match(String((await row(id)).last_error), /cannot be confirmed complete/);
});

// Added 21 Dec 2026 (review D27-02). On 22e4c56 an accepted reply was sent again after an interruption.
test("D27-02 regression: a reply WhatsApp accepted is never sent again; a reply that may have gone waits for the owner", { skip: !enabled }, async () => {
  const id = `wamid.${run}-s`;
  ai = [saveNote("Spent 40 on tea"), finished];
  sent = [];
  assert.equal(await processWebhook(delivery(id, "spent 40 on tea"), W), false);
  assert.equal(sent.length, 1);
  // The app stopped after WhatsApp accepted the reply but before the message was marked done.
  await pool.query("UPDATE acct_whatsapp_inbox SET status = 'FAILED' WHERE provider_message_id = ?", [id]);
  assert.equal(await processWebhook(delivery(id, "spent 40 on tea"), W), false);
  assert.equal(sent.length, 1, "not sent again");
  assert.equal((await row(id)).status, "DONE");

  // The app stopped while sending: it is not known whether the reply went.
  const id2 = `wamid.${run}-u2`;
  ai = [saveNote("Spent 60 on snacks"), finished];
  graph = ["unreachable"];
  sent = [];
  assert.equal(await processWebhook(delivery(id2, "spent 60 on snacks"), W), true);
  let r = (await pool.query("SELECT status, last_error, reply_sending_at, replied_at FROM acct_whatsapp_inbox WHERE provider_message_id = ?", [id2]))[0][0];
  assert.equal(r.status, "FAILED");
  assert.match(String(r.last_error), /may already have been sent/);
  assert.notEqual(r.reply_sending_at, null);
  assert.equal(await processWebhook(delivery(id2, "spent 60 on snacks"), W), true, "delivered again: still not sent by itself");
  assert.deepEqual(sent, []);
  // The owner checked with the person and presses "Send the reply again".
  await pool.query(`UPDATE acct_whatsapp_inbox SET claimed_at = NOW() - INTERVAL 10 MINUTE WHERE provider_message_id = ?`, [id2]);
  const taken = await inbox.retryByPerson(pool, W, id2, 1);
  const { handleWhatsAppMessage } = await import("../src/lib/whatsapp-message.ts");
  await handleWhatsAppMessage(W, { ...taken.payload, from: taken.payload.from }, null, taken.attempt, { forceReply: true });
  assert.equal(sent.length, 1, "sent once, on the owner's decision");
  r = (await pool.query("SELECT replied_at FROM acct_whatsapp_inbox WHERE provider_message_id = ?", [id2]))[0][0];
  assert.notEqual(r.replied_at, null);
  assert.equal((await drafts(id2)).length, 1, "the work was not done twice");
});

// Added 21 Dec 2026 (review D27-03). On 22e4c56 an unlinked number went to the only company.
test("D27-03 regression: no default company; linking is refused on a server with several companies", { skip: !enabled }, async () => {
  assert.equal(inbox.companyForMessage(null, false, 1, 7), null, "one company, unlinked number: held");
  assert.equal(inbox.companyForMessage(W, false), W);
  const r = await inbox.linkServerNumber(pool, OTHER, "some-number", 1);
  assert.match(r.refused, /only the server operator/);
});

// Added 21 Dec 2026 (review D29-03). On d70aa87 a slow, older attempt replied after the owner closed the message.
test("D29-03 regression: an older attempt never replies after the owner closed the message, or after a newer attempt took it", { skip: !enabled }, async () => {
  const { handleWhatsAppMessage, SupersededAttempt } = await import("../src/lib/whatsapp-message.ts");
  const message = (id, words) => ({ id, from: `91${STAFF}`, type: "text", timestamp: String(Math.floor(Date.now() / 1000)), text: { body: words } });
  // 1. Attempt 1 is slow; after the stuck time the owner closes the message; then attempt 1 reaches its reply.
  const id = `wamid.${run}-d29a`;
  const m = message(id, "spent 70 on auto");
  const claim = await inbox.claimMessage(pool, { businessId: W, providerId: id, phoneNumberId: PN, from: m.from, payload: m, contactName: null });
  assert.equal(claim.attempt, 1);
  await pool.query("UPDATE acct_whatsapp_inbox SET claimed_at = NOW() - INTERVAL 30 MINUTE WHERE provider_message_id = ?", [id]);
  assert.equal(await inbox.closeByPerson(pool, W, id, 1, "Paid by hand"), true);
  ai = [saveNote("Spent 70 on auto"), finished];
  sent = [];
  await assert.rejects(handleWhatsAppMessage(W, m, null, 1), SupersededAttempt);
  assert.deepEqual(sent, [], "no reply after the close");
  assert.equal((await row(id)).status, "CLOSED", "the close stands");

  // 2. Attempt 1 is slow; the owner tries again (attempt 2) and that one replies; then attempt 1 finishes.
  const id2 = `wamid.${run}-d29b`;
  const m2 = message(id2, "spent 80 on tea");
  await inbox.claimMessage(pool, { businessId: W, providerId: id2, phoneNumberId: PN, from: m2.from, payload: m2, contactName: null });
  await pool.query("UPDATE acct_whatsapp_inbox SET claimed_at = NOW() - INTERVAL 30 MINUTE WHERE provider_message_id = ?", [id2]);
  const newer = await inbox.retryByPerson(pool, W, id2, 1);
  assert.equal(newer.attempt, 2);
  ai = [saveNote("Spent 80 on tea"), finished];
  sent = [];
  await handleWhatsAppMessage(W, m2, null, 2);
  assert.equal(sent.length, 1, "the newer attempt replies");
  await pool.query("UPDATE acct_whatsapp_inbox SET replied_at = NULL, reply_sending_at = NULL WHERE provider_message_id = ?", [id2]); // as if the older attempt read before the reply was recorded
  ai = [saveNote("Spent 80 on tea"), finished]; // the older attempt's own (slow) assistant answer
  await assert.rejects(handleWhatsAppMessage(W, m2, null, 1), SupersededAttempt);
  assert.equal(sent.length, 1, "the older attempt sends nothing");
});

// Added 21 Dec 2026 (review D29-03 retest). On 159c7ed an older attempt whose reply WhatsApp refused cleared the
// "sending" mark that a newer attempt had set while it was sending.
test("D29-03 retest: an older attempt's refusal never clears a newer attempt's 'sending' mark", { skip: !enabled }, async () => {
  const { handleWhatsAppMessage } = await import("../src/lib/whatsapp-message.ts");
  const id = `wamid.${run}-d29c`;
  const m = { id, from: `91${STAFF}`, type: "text", timestamp: String(Math.floor(Date.now() / 1000)), text: { body: "spent 90 on tea" } };
  await inbox.claimMessage(pool, { businessId: W, providerId: id, phoneNumberId: PN, from: m.from, payload: m, contactName: null });
  ai = [saveNote("Spent 90 on tea"), finished];
  // While attempt 1 is sending, the message is taken over by attempt 2, which marks its own send; then WhatsApp
  // refuses attempt 1's reply.
  graph = [async () => {
    await pool.query("UPDATE acct_whatsapp_inbox SET attempts = 2, reply_sending_at = NOW() + INTERVAL 1 SECOND WHERE provider_message_id = ?", [id]);
    return new Response(JSON.stringify({ error: { message: "synthetic refusal" } }), { status: 400 });
  }];
  await assert.rejects(handleWhatsAppMessage(W, m, null, 1), /did not accept/);
  const [[r]] = await pool.query("SELECT reply_sending_at, attempts FROM acct_whatsapp_inbox WHERE provider_message_id = ?", [id]);
  assert.notEqual(r.reply_sending_at, null, "attempt 2's mark is kept");
});
