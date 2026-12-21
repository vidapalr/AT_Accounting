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
const audience = (conn, biz, key) => data.audienceFor(biz, key, conn);
const make = (c, extra = {}) => send.createBroadcast(pool, { businessId: c.C, userId: 1, arrival: c.arrival, template: "new_stock", language: "en", expectedCount: c.customers.length, audience, ...extra });
const status = async (id) => Object.fromEntries((await pool.query("SELECT status, COUNT(*) AS n FROM acct_wa_broadcast_recipients WHERE broadcast_id = ? GROUP BY status", [id]))[0].map((r) => [r.status, Number(r.n)]));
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
  const aud = await data.audienceFor(c.C, (await import("../src/lib/broadcast-math.ts")).eventKey(c.arrival.eventIds));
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
