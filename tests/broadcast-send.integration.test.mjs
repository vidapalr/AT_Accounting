// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, review D30): the paid new-stock send through its real routines (createBroadcast, sendNext,
// broadcastSummary) on a test database, with a fake WhatsApp so nothing is really sent.
// D30-01 two presses at once make one send; D30-02 two pages at once stay within the daily limit; D30-03 inactive,
// removed, no-longer-agreeing and changed-number customers are not sent to; D30-04 a lost answer is "may have been
// sent", never repeated, counted against the limit and left out of later sends; D30-07 a removed customer cannot
// leave the list stuck, failures end as "Finished with problems" with the arrivals kept on New stock; D30-08 counts
// over every person on a list of 650.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
let pool, send, data, n = 0;
const base = 940000 + Math.floor(Math.random() * 4000) * 4;

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 8 });
  send = await import("../src/lib/broadcast-send.ts");
  data = await import("../src/lib/broadcast-data.ts");
});
after(async () => { if (enabled) { await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

/** A new company with `count` customers who agreed, and NEW arrival events. */
async function company(count, { events = [1, 2] } = {}) {
  n += 1;
  const C = base + n;
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [C, `Send ${C}`]);
  const ids = [];
  for (let i = 0; i < count; i += 1) {
    const [r] = await pool.query("INSERT INTO acct_customers (legal_business_id, customer_code, full_name, phone, whatsapp_opt_in, created_by) VALUES (?, ?, ?, ?, 1, 1)",
      [C, `CUS-${i}`, `Customer ${i}`, String(9500000000 + i)]);
    ids.push(r.insertId);
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  const eventIds = [];
  for (const e of events) {
    const [r] = await pool.query("INSERT INTO acct_stock_events (legal_business_id, division_id, source_type, source_id, product_id, variant_id, quantity, status) VALUES (?, 1, 'PURCHASE', ?, 1, 1, 1, 'NEW')", [C, e]);
    eventIds.push(r.insertId);
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  return { C, customers: ids, arrival: { productId: 1, label: "New arrivals: A, B", imageId: 1, many: true, eventIds } };
}
// Changed 21 Dec 2026 (review D31-01): the audience is found by the arrival numbers, not the send's key.
const audience = (conn, biz, ids) => data.audienceFor(biz, ids, conn);
const make = (c, extra = {}) => send.createBroadcast(pool, { businessId: c.C, userId: 1, arrival: c.arrival, template: "new_stock", language: "en", expectedCount: c.customers.length, audience, ...extra });
const status = async (id) => Object.fromEntries((await pool.query("SELECT status, COUNT(*) AS n FROM acct_wa_broadcast_recipients WHERE broadcast_id = ? GROUP BY status", [id]))[0].map((r) => [r.status, Number(r.n)]));
// Changed 21 Dec 2026 (owner's #132012): the sender gets the values to fill the template with.
const fakeOk = (calls) => async (digits) => { calls.push(digits); await new Promise((r) => setTimeout(r, 15)); return { ok: true, id: `wamid.${digits}.${calls.length}` }; };
const run = (c, id, sender, dailyMax = 1000) => send.sendNext(pool, { businessId: c.C, broadcastId: id, dailyMax, shopBase: "https://shop.test", send: sender, batch: 50 });

test("D30-01: two presses of Send at the same moment make one paid send; the second is taken to it", { skip: !enabled }, async () => {
  const c = await company(30);
  const [a, b] = await Promise.all([make(c), make(c)]);
  const made = [a, b].filter((r) => r.ok);
  assert.equal(made.length, 1, "one send made");
  const other = [a, b].find((r) => !r.ok);
  assert.equal(other.why, "open");
  assert.equal(other.id, made[0].id, "the second press opens the same send");
  const [[cnt]] = await pool.query("SELECT COUNT(*) AS n FROM acct_wa_broadcasts WHERE legal_business_id = ?", [c.C]);
  assert.equal(Number(cnt.n), 1);
  assert.equal((await status(made[0].id)).QUEUED, 30, "each customer listed once");
});

test("D30-02: two pages sending at the same moment never pass the daily limit", { skip: !enabled }, async () => {
  const c = await company(12);
  const r = await make(c);
  const calls = [];
  const [x, y] = await Promise.all([run(c, r.id, fakeOk(calls), 5), run(c, r.id, fakeOk(calls), 5)]);
  assert.equal(calls.length, 5, "exactly the limit sent");
  assert.equal(new Set(calls).size, 5, "nobody twice");
  assert.equal(x.sent + y.sent, 5);
  assert.ok([x.state, y.state].includes("limit"));
  assert.equal(await send.countedToday(pool, c.C), 5);
  assert.equal((await status(r.id)).QUEUED, 7, "the rest wait for tomorrow");
});

test("D30-03 and D30-07: inactive, removed, no-longer-agreeing and changed-number customers are skipped; the list still finishes", { skip: !enabled }, async () => {
  const c = await company(6);
  const r = await make(c);
  const [inactive, removed, stopped, moved] = c.customers;
  await pool.query("UPDATE acct_customers SET status = 'INACTIVE' WHERE id = ?", [inactive]);
  await pool.query("DELETE FROM acct_customers WHERE id = ?", [removed]);
  await pool.query("UPDATE acct_customers SET whatsapp_opt_in = 0 WHERE id = ?", [stopped]);
  await pool.query("UPDATE acct_customers SET phone = '9599999999' WHERE id = ?", [moved]);
  const calls = [];
  const res = await run(c, r.id, fakeOk(calls));
  assert.equal(res.state, "done", "not stuck on the removed customer");
  assert.equal(calls.length, 2, "only the two still active, agreeing, same-number customers");
  const [reasons] = await pool.query("SELECT error_reason FROM acct_wa_broadcast_recipients WHERE broadcast_id = ? AND status = 'SKIPPED' ORDER BY id", [r.id]);
  assert.deepEqual(reasons.map((x) => x.error_reason), ["Customer is inactive", "Customer no longer on file", "No longer agreed to messages", "Mobile number changed since the list was made"]);
  const [[b]] = await pool.query("SELECT status FROM acct_wa_broadcasts WHERE id = ?", [r.id]);
  assert.equal(b.status, "DONE");
  const [ev] = await pool.query("SELECT status FROM acct_stock_events WHERE legal_business_id = ?", [c.C]);
  assert.deepEqual(ev.map((e) => e.status), ["SHARED", "SHARED"]);
});

test("D30-04: a lost WhatsApp answer is 'may have been sent': never sent again, counted, left out of a later send; the list ends with problems", { skip: !enabled }, async () => {
  const c = await company(4);
  const r = await make(c);
  const calls = [];
  let k = 0;
  const flaky = async (digits) => { calls.push(digits); k += 1; return k === 2 ? { ok: false, reason: "Could not reach WhatsApp.", uncertain: true } : k === 3 ? { ok: false, code: 131026, reason: "Not on WhatsApp" } : { ok: true, id: `w${k}` }; };
  const res = await run(c, r.id, flaky);
  assert.equal(res.state, "done");
  assert.equal(res.unknown, 1);
  assert.equal(res.failed, 1);
  assert.match(res.message, /Finished with problems: 1 not sent, 1 may have been sent/);
  const s = await status(r.id);
  assert.deepEqual(s, { SENT: 2, UNKNOWN: 1, FAILED: 1 });
  assert.equal(await send.countedToday(pool, c.C), 3, "sent + may have been sent count against the limit; refused does not");
  const again = await run(c, r.id, flaky);
  assert.equal(again.sent + again.unknown + again.failed, 0, "nothing sent again");
  const [[b]] = await pool.query("SELECT status FROM acct_wa_broadcasts WHERE id = ?", [r.id]);
  assert.equal(b.status, "PROBLEMS");
  const [ev] = await pool.query("SELECT status FROM acct_stock_events WHERE legal_business_id = ?", [c.C]);
  assert.deepEqual(ev.map((e) => e.status), ["NEW", "NEW"], "arrivals stay on New stock");
  // A later send of the same arrivals goes only to the one refused.
  const aud = await data.audienceFor(c.C, c.arrival.eventIds);
  assert.equal(aud.todo.length, 1);
  assert.equal(aud.alreadyGot, 3);
});

test("D30-04: a message left 'being sent' (the page stopped) becomes 'may have been sent' and is not sent again", { skip: !enabled }, async () => {
  const c = await company(2);
  const r = await make(c);
  await pool.query("UPDATE acct_wa_broadcast_recipients SET status = 'SENDING', sent_at = NOW() - INTERVAL 5 MINUTE WHERE broadcast_id = ? ORDER BY id LIMIT 1", [r.id]);
  const calls = [];
  await run(c, r.id, fakeOk(calls));
  assert.equal(calls.length, 1);
  assert.deepEqual(await status(r.id), { SENT: 1, UNKNOWN: 1 });
});

test("D30-08: the counts cover every person on a list of 650 (not the first 600)", { skip: !enabled }, async () => {
  const c = await company(650);
  const r = await make(c);
  await pool.query("UPDATE acct_wa_broadcast_recipients SET status = 'SENT', sent_at = NOW() WHERE broadcast_id = ? ORDER BY id LIMIT 620", [r.id]);
  const s = await send.broadcastSummary(pool, c.C, r.id);
  assert.equal(s.total, 650);
  assert.equal(s.sent, 620);
  assert.equal(s.waiting, 30);
  assert.equal((await send.broadcastSummary(pool, c.C + 1, r.id)).total, 0, "another company sees nothing");
});

test("D30-01: a send that changed since the page was shown is refused; nobody left = nothing made", { skip: !enabled }, async () => {
  const c = await company(3);
  assert.deepEqual(await make(c, { expectedCount: 2 }), { ok: false, why: "changed" });
  const r = await make(c);
  await run(c, r.id, fakeOk([]));
  assert.deepEqual(await make(c), { ok: false, why: "nobody" });
});

// Added 21 Dec 2026 (review D31-01). On 159c7ed a customer who got 22 arrivals before the upgrade (old key, cut at 120
// characters) was listed again for the same arrivals; overlapping groups also repeated.
test("D31-01: customers who already have any of these arrivals, from before or after the upgrade, are left out", { skip: !enabled }, async () => {
  const c = await company(3, { events: Array.from({ length: 22 }, (_, i) => 100 + i) });
  const [got, waiting, fresh] = c.customers;
  const ids = c.arrival.eventIds;
  const oldKey = [...ids].sort((a, b) => a - b).join("-").slice(0, 120); // the earlier version's key
  const [old] = await pool.query(`INSERT INTO acct_wa_broadcasts (legal_business_id, product_id, event_ids, event_key, template_name, language_code, image_media_id, product_label, status)
                                  VALUES (?, 1, ?, ?, 'new_stock', 'en', 1, 'old send', 'DONE')`, [c.C, ids.join(","), oldKey]);
  await pool.query("INSERT INTO acct_wa_broadcast_recipients (broadcast_id, legal_business_id, customer_id, event_key, phone, status, sent_at) VALUES (?, ?, ?, ?, '9500000000', 'SENT', NOW())", [old.insertId, c.C, got, oldKey]);
  // Another, smaller earlier send of two of these arrivals still waiting for the third customer.
  const [part] = await pool.query(`INSERT INTO acct_wa_broadcasts (legal_business_id, product_id, event_ids, event_key, template_name, language_code, image_media_id, product_label)
                                   VALUES (?, 1, ?, ?, 'new_stock', 'en', 1, 'part')`, [c.C, `${ids[3]},${ids[4]}`, `${ids[3]}-${ids[4]}`]);
  await pool.query("INSERT INTO acct_wa_broadcast_recipients (broadcast_id, legal_business_id, customer_id, event_key, phone) VALUES (?, ?, ?, ?, '9500000001')", [part.insertId, c.C, waiting, `${ids[3]}-${ids[4]}`]);
  const aud = await data.audienceFor(c.C, ids);
  assert.deepEqual(aud.todo.map((x) => x.id), [fresh], "only the customer who has none of them");
  assert.equal(aud.alreadyGot, 2);
  const r = await make({ ...c, customers: [fresh] });
  assert.equal(r.ok, true);
  assert.deepEqual(await status(r.id), { QUEUED: 1 });
});

// Added 21 Dec 2026 (review D31-02). On 159c7ed a list whose last message used the day's last place stayed unfinished.
test("D31-02: a list that ends exactly at the daily limit is finished, not left waiting; an old stuck one is closed when opened", { skip: !enabled }, async () => {
  const c = await company(5);
  const r = await make(c);
  const res = await run(c, r.id, fakeOk([]), 5);
  assert.equal(res.state, "done");
  const [[b]] = await pool.query("SELECT status FROM acct_wa_broadcasts WHERE id = ?", [r.id]);
  assert.equal(b.status, "DONE");
  // A list left by the earlier version: everyone sent, still "sending".
  const c2 = await company(2);
  const r2 = await make(c2);
  await pool.query("UPDATE acct_wa_broadcast_recipients SET status = 'SENT', sent_at = NOW() WHERE broadcast_id = ?", [r2.id]);
  await send.settle(pool, c2.C, r2.id);
  const [[b2]] = await pool.query("SELECT status FROM acct_wa_broadcasts WHERE id = ?", [r2.id]);
  assert.equal(b2.status, "DONE");
});

// Added 21 Dec 2026 (review D31-03). On 159c7ed a row the earlier version left "sending" without a time stayed stuck.
test("D31-03: an old 'being sent' row with no time becomes 'may have been sent' and is never sent again", { skip: !enabled }, async () => {
  const c = await company(2);
  const r = await make(c);
  await pool.query("UPDATE acct_wa_broadcast_recipients SET status = 'SENDING', sent_at = NULL WHERE broadcast_id = ? ORDER BY id LIMIT 1", [r.id]);
  const calls = [];
  const res = await run(c, r.id, fakeOk(calls));
  assert.equal(calls.length, 1, "only the other customer");
  assert.equal(res.state, "done");
  assert.deepEqual(await status(r.id), { SENT: 1, UNKNOWN: 1 });
  const [[b]] = await pool.query("SELECT status FROM acct_wa_broadcasts WHERE id = ?", [r.id]);
  assert.equal(b.status, "PROBLEMS");
});

// Added 21 Dec 2026 (review D31, gateway). On 159c7ed a 502 from WhatsApp was a definite "Not sent".
test("D31: a gateway failure (502, 503, 504) is 'may have been sent'; a clear refusal (400) stays 'not sent'", { skip: !enabled }, async () => {
  process.env.WHATSAPP_ACCESS_TOKEN ??= "synthetic-token";
  process.env.WHATSAPP_PHONE_NUMBER_ID ??= "synthetic-sender";
  const { sendWhatsAppTemplateParts } = await import("../src/lib/bot/send.ts");
  const real = globalThis.fetch;
  try {
    for (const [status, uncertain] of [[502, true], [503, true], [504, true], [500, true], [400, false], [429, false]]) {
      globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: `synthetic ${status}`, code: 1 } }), { status });
      const r = await sendWhatsAppTemplateParts("919500000000", "t", "en", []);
      assert.equal(r.ok, false);
      assert.equal(Boolean(r.uncertain), uncertain, `status ${status}`);
    }
  } finally { globalThis.fetch = real; }
});

// Added 21 Dec 2026 (owner's #132012): a template that cannot be filled stops the list; nobody is counted as "not sent".
test("#132012: when the template cannot be used, nothing is sent and the person stays waiting", { skip: !enabled }, async () => {
  const c = await company(2);
  const r = await make(c);
  const stop = async () => ({ ok: false, stop: true, reason: "The template has a fill-in {{city}} the app cannot fill." });
  const res = await run(c, r.id, stop);
  assert.equal(res.state, "stopped");
  assert.match(res.message, /\{\{city\}\}/);
  assert.deepEqual(await status(r.id), { QUEUED: 2 });
  assert.equal(await send.countedToday(pool, c.C), 0);
});

// Added 22 Dec 2026 (review D32-03). On d231674 a customer removed and added again with the same number (a new
// customer number) was listed again for arrivals the old record had already received.
test("D32-03: a customer removed and added again with the same number is not sent the same arrivals again", { skip: !enabled }, async () => {
  const c = await company(2);
  const r = await make(c);
  await run(c, r.id, fakeOk([]));
  const [first] = c.customers;
  const [[old]] = await pool.query("SELECT phone FROM acct_customers WHERE id = ?", [first]);
  await pool.query("DELETE FROM acct_customers WHERE id = ?", [first]);
  const [again] = await pool.query("INSERT INTO acct_customers (legal_business_id, customer_code, full_name, phone, whatsapp_opt_in, created_by) VALUES (?, 'CUS-again', 'Same person', ?, 1, 1)", [c.C, old.phone]);
  const aud = await data.audienceFor(c.C, c.arrival.eventIds);
  assert.equal(aud.todo.some((x) => x.id === again.insertId), false, "known by the number");
  assert.equal(aud.todo.length, 0);
});

// Added 22 Dec 2026 (review D31-03 retest). On d231674 an old row made "may have been sent" kept no time and was left
// out of today's count.
test("D31-03 retest: an old row made 'may have been sent' counts against today's limit", { skip: !enabled }, async () => {
  const c = await company(3);
  const r = await make(c);
  await pool.query("UPDATE acct_wa_broadcast_recipients SET status = 'SENDING', sent_at = NULL WHERE broadcast_id = ? ORDER BY id LIMIT 1", [r.id]);
  // And one already made UNKNOWN with no time by the previous release.
  await pool.query("UPDATE acct_wa_broadcast_recipients SET status = 'UNKNOWN', sent_at = NULL WHERE broadcast_id = ? AND status = 'QUEUED' ORDER BY id LIMIT 1", [r.id]);
  const calls = [];
  await run(c, r.id, fakeOk(calls), 3);
  assert.equal(calls.length, 1, "only the third customer");
  assert.equal(await send.countedToday(pool, c.C), 3, "both old rows count today, with the one sent");
  const [[nulls]] = await pool.query("SELECT COUNT(*) AS n FROM acct_wa_broadcast_recipients WHERE broadcast_id = ? AND sent_at IS NULL", [r.id]);
  assert.equal(Number(nulls.n), 0);
});

// Added 22 Dec 2026 (owner: photos as swipeable cards).
test("swipeable cards: the newest products fill the cards (the rest wait, named); every customer gets the same cards, in the order the page showed, with the location", { skip: !enabled }, async () => {
  const c = await company(2, { events: [] });
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  const P = c.C * 10;
  const names = ["Petticoat", "Handloom Pure Pattu", "Designer 3 Piece Set", "Cotton kurta"];
  const eventIds = [];
  for (const [i, name] of names.entries()) {
    await pool.query("INSERT INTO acct_products (id, legal_business_id, division_id, category_id, product_code, product_name, show_in_shop, created_by) VALUES (?, ?, 1, 1, ?, ?, 1, 1)", [P + i, c.C, `P${i}`, name]);
    await pool.query("INSERT INTO acct_product_media (legal_business_id, product_id, media_type, storage_key, mime_type, size_bytes, status, is_cover) VALUES (?, ?, 'IMAGE', ?, 'image/jpeg', 10, 'ACTIVE', 1)", [c.C, P + i, `k${P + i}`]);
    const [e] = await pool.query("INSERT INTO acct_stock_events (legal_business_id, division_id, source_type, source_id, product_id, variant_id, quantity, status) VALUES (?, 1, 'PURCHASE', ?, ?, 1, 1, 'NEW')", [c.C, P + i, P + i]);
    eventIds.push(e.insertId);
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const loaded = await data.loadArrival(c.C, eventIds);
  assert.equal(loaded.products.length, 4);
  const plan = data.planSend(loaded, 3);
  assert.equal(plan.mode, "cards");
  assert.deepEqual(plan.arrival.products.map((x) => x.name), ["Cotton kurta", "Designer 3 Piece Set", "Handloom Pure Pattu"], "newest first");
  assert.deepEqual(plan.arrival.leftOut, [{ name: "Petticoat", why: "the 3 cards are full: it goes in the next send" }]);
  assert.equal(plan.arrival.eventIds.length, 3, "the waiting product's arrival is not in this send");
  assert.equal(data.planSend(loaded, 5).mode, "single", "fewer products than cards: the single-photo template");
  const made = await send.createBroadcast(pool, { businessId: c.C, userId: 1, arrival: plan.arrival, template: "new_stock_cards", language: "en", expectedCount: 2, audience, cards: true });
  assert.equal(made.ok, true);
  const got = [];
  const res = await send.sendNext(pool, { businessId: c.C, broadcastId: made.id, dailyMax: 100, shopBase: "https://shop.test", location: "Kukatpally · Directions: https://maps.test/x",
    send: async (digits, template, language, values) => { got.push({ template, values }); return { ok: true, id: `w${got.length}` }; } });
  assert.equal(res.state, "done");
  assert.equal(got.length, 2);
  for (const g of got) {
    assert.equal(g.template, "new_stock_cards");
    assert.equal(g.values.location, "Kukatpally · Directions: https://maps.test/x");
    assert.deepEqual(g.values.cards.map((x) => x.productName), ["Cotton kurta", "Designer 3 Piece Set", "Handloom Pure Pattu"]);
    assert.equal(g.values.cards[0].link, `https://shop.test/shop/${P + 3}`);
  }
  const [ev] = await pool.query("SELECT product_id, status FROM acct_stock_events WHERE legal_business_id = ? ORDER BY id", [c.C]);
  assert.deepEqual(ev.map((e) => e.status), ["NEW", "SHARED", "SHARED", "SHARED"], "the petticoat waits for the next send");
});
