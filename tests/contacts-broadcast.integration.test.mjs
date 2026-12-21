// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, owner 17:02): phone contacts added as customers, and the one-click new-stock send, read and
// written through the real routines on a test database.
// - saveContacts: new numbers added with their own CUS- codes; numbers already a customer, supplier or staff skipped;
//   all or none when a save fails half way; two people adding the same list at once never make two customers.
// - loadArrival: several products make one message; products with no photo, not on the shop or already announced are
//   left out and named; one product works as before.
// - audienceFor: customers who bought first, then those who wrote on WhatsApp, then the rest; no consent = not sent.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const C = 930000 + Math.floor(Math.random() * 4000) * 2;
let pool, data, bc;

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  data = await import("../src/lib/contacts-import-data.ts");
  bc = await import("../src/lib/broadcast-data.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const b of [C, C + 1]) await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [b, `Contacts ${b}`]);
  await pool.query("INSERT INTO acct_customers (legal_business_id, customer_code, full_name, phone, created_by) VALUES (?, 'CUS-0007', 'Old friend', '9000000001', 1)", [C]);
  await pool.query("INSERT INTO acct_customers (legal_business_id, customer_code, full_name, phone, created_by) VALUES (?, 'CUS-0001', 'Other company', '9100000005', 1)", [C + 1]);
  await pool.query("INSERT INTO acct_suppliers (legal_business_id, supplier_code, supplier_name, mobile, created_by) VALUES (?, 'S1', 'Silk house', '+91 90000 00002', 1)", [C]);
  await pool.query("INSERT INTO acct_employees (legal_business_id, full_name, phone, monthly_salary, created_by) VALUES (?, 'Counter staff', '09000000003', 0, 1)", [C]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) { await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

const list = (n, from = 9100000000) => Array.from({ length: n }, (_, i) => ({ name: `Person ${i}`, phone: String(from + i) }));
const count = async (biz, where = "1=1", params = []) => Number((await pool.query(`SELECT COUNT(*) AS n FROM acct_customers WHERE legal_business_id = ? AND ${where}`, [biz, ...params]))[0][0].n);

test("contacts: new numbers are added with their own codes; customers, suppliers and staff are skipped; consent is saved as asked", { skip: !enabled }, async () => {
  const rows = [...list(450), { name: "Old friend again", phone: "9000000001" }, { name: "Supplier", phone: "9000000002" }, { name: "Staff", phone: "9000000003" }];
  const checked = data.checkRows(rows);
  const r = await data.saveContacts(pool, { businessId: C, userId: 1, rows: checked.rows, repeats: checked.repeats, optIn: true, today: "2026-12-21" });
  assert.equal(r.ok, true, r.problem);
  assert.equal(r.added, 450);
  assert.equal(r.alreadyCustomer, 1);
  assert.equal(r.supplierOrStaff, 2);
  assert.equal(await count(C), 451, "450 new + the old friend; no supplier or staff number made a customer");
  assert.equal(await count(C, "phone IN ('9000000002','9000000003')"), 0);
  const [codes] = await pool.query("SELECT customer_code FROM acct_customers WHERE legal_business_id = ? AND phone LIKE '91%' ORDER BY customer_code", [C]);
  assert.equal(new Set(codes.map((c) => c.customer_code)).size, 450, "every code different");
  assert.equal(codes[0].customer_code, "CUS-0008", "after the highest code already used");
  assert.equal(await count(C, "phone LIKE '91%' AND whatsapp_opt_in = 1 AND notes = 'Added from phone contacts on 21-12-2026'"), 450);
  assert.equal(await count(C + 1), 1, "another company's customers untouched");
  const [audit] = await pool.query("SELECT details_json FROM acct_audit_events WHERE legal_business_id = ? AND action = 'CUSTOMERS_IMPORTED'", [C]);
  const details = typeof audit[0].details_json === "string" ? JSON.parse(audit[0].details_json) : audit[0].details_json;
  assert.equal(details.added, 450);
});

test("contacts: a failure half way saves nothing (all or none), and says so", { skip: !enabled }, async () => {
  const rows = data.checkRows(list(300, 9200000000)).rows;
  let inserts = 0;
  const failing = {
    getConnection: async () => {
      const conn = await pool.getConnection();
      return new Proxy(conn, { get(t, k) {
        if (k === "execute") return async (sql, p) => {
          if (/INSERT INTO acct_customers/.test(sql) && ++inserts === 2) throw Object.assign(new Error("connection lost"), { code: "PROTOCOL_CONNECTION_LOST" });
          return t.execute(sql, p);
        };
        const v = t[k]; return typeof v === "function" ? v.bind(t) : v;
      } });
    },
  };
  const r = await data.saveContacts(failing, { businessId: C, userId: 1, rows, repeats: 0, optIn: false, today: "2026-12-21" });
  assert.equal(r.ok, false);
  assert.match(r.problem, /nothing was saved/);
  assert.equal(inserts, 2, "the first 200 were written before the failure");
  assert.equal(await count(C, "phone LIKE '92%'"), 0, "and were taken back");
});

test("contacts: two people adding the same list at the same moment make each customer once", { skip: !enabled }, async () => {
  const rows = data.checkRows(list(120, 9300000000)).rows;
  const save = () => data.saveContacts(pool, { businessId: C, userId: 1, rows, repeats: 0, optIn: false, today: "2026-12-21" });
  const [a, b] = await Promise.all([save(), save()]);
  assert.equal(a.ok && b.ok, true);
  assert.equal(a.added + b.added, 120);
  assert.equal(a.alreadyCustomer + b.alreadyCustomer, 120);
  assert.equal(await count(C, "phone LIKE '93%'"), 120);
});

test("contacts: the server checks the list again (foreign number refused, blank name named, repeats dropped)", { skip: !enabled }, async () => {
  assert.equal(data.checkRows([{ name: "UK", phone: "+44 7911 123456" }]), null);
  assert.equal(data.checkRows("not a list"), null);
  const r = data.checkRows([{ name: " ", phone: "9876543210" }, { name: "Again", phone: "+91 98765 43210" }]);
  assert.deepEqual(r.rows, [{ name: "Contact 98765 43210", phone: "9876543210" }]);
  assert.equal(r.repeats, 1);
});

async function product(id, { name, onShop = 1, photo = true }) {
  await pool.query("INSERT INTO acct_products (id, legal_business_id, division_id, category_id, product_code, product_name, show_in_shop, created_by) VALUES (?, ?, 1, 1, ?, ?, ?, 1)",
    [id, C, `P${id}`, name, onShop]);
  if (photo) await pool.query("INSERT INTO acct_product_media (legal_business_id, product_id, media_type, storage_key, mime_type, size_bytes, status, is_cover) VALUES (?, ?, 'IMAGE', ?, 'image/jpeg', 10, 'ACTIVE', 1)", [C, id, `k${id}`]);
}
async function event(id, productId, status = "NEW") {
  await pool.query("INSERT INTO acct_stock_events (id, legal_business_id, division_id, source_type, source_id, product_id, variant_id, quantity, status) VALUES (?, ?, 1, 'PURCHASE', ?, ?, 1, 1, ?)",
    [id, C, id, productId, status]);
}

test("one click: several new products go in one message; no photo, not on the shop or already announced are left out and named", { skip: !enabled }, async () => {
  const P = C * 10;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await product(P + 1, { name: "Kanchi saree" });
  await product(P + 2, { name: "No photo kurta", photo: false });
  await product(P + 3, { name: "Hidden dupatta", onShop: 0 });
  await product(P + 4, { name: "Cotton saree" });
  await product(P + 5, { name: "Old lehenga" });
  await event(P + 11, P + 1); await event(P + 12, P + 1);
  await event(P + 13, P + 2); await event(P + 14, P + 3);
  await event(P + 15, P + 4);
  await event(P + 16, P + 5, "SHARED");
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const all = await bc.loadArrival(C, [P + 11, P + 12, P + 13, P + 14, P + 15, P + 16]);
  assert.equal(all.many, true);
  assert.deepEqual(all.eventIds, [P + 11, P + 12, P + 15]);
  assert.equal(all.productId, P + 4, "the newest arrival's photo heads the message");
  assert.equal(all.label, "New arrivals: Cotton saree, Kanchi saree");
  assert.deepEqual(all.leftOut.map((x) => x.why).sort(), ["already announced or put aside", "no JPEG or PNG photo yet", "not on the online shop"]);
  const one = await bc.loadArrival(C, [P + 11, P + 12]);
  assert.equal(one.many, false);
  assert.equal(one.label, "Kanchi saree");
  assert.deepEqual(one.eventIds, [P + 11, P + 12]);
  const none = await bc.loadArrival(C, [P + 13, P + 14]);
  assert.match(none.error, /None of these products can be sent yet/);
  assert.ok((await bc.loadArrival(C + 1, [P + 11])).error, "another company's arrivals are not found");
  assert.ok(bc.arrivalsLabel(Array.from({ length: 30 }, () => "A very long product name with many many words in it")).length <= 200);
  assert.equal(bc.arrivalsLabel(["A", "B", "C", "D", "E", "F"]), "New arrivals: A, B, C, D and 2 more");
});

test("one click: customers who bought come first, then those who wrote on WhatsApp, then the rest; no consent, no message", { skip: !enabled }, async () => {
  const B = C + 1;
  await pool.query("DELETE FROM acct_customers WHERE legal_business_id = ?", [B]);
  const add = async (name, phone, opt) => (await pool.query("INSERT INTO acct_customers (legal_business_id, customer_code, full_name, phone, whatsapp_opt_in, created_by) VALUES (?, ?, ?, ?, ?, 1)", [B, `CUS-${phone}`, name, phone, opt]))[0].insertId;
  await add("Imported never bought", "9400000001", 1);
  const buyer = await add("Bought", "9400000002", 1);
  await add("Wrote to us", "9400000003", 1);
  await add("Said no", "9400000004", 0);
  await add("Imported too", "9400000005", 1);
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_sales_headers (legal_business_id, division_id, branch_id, location_id, invoice_no, invoice_date, customer_id, created_by) VALUES (?, 1, 1, 1, ?, '2026-12-01', ?, 1)", [B, `INV-${B}`, buyer]);
  await pool.query("INSERT INTO acct_whatsapp_inbox (provider_message_id, legal_business_id, from_phone) VALUES (?, ?, '919400000003')", [`wamid-${B}`, B]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const aud = await bc.audienceFor(B, [990000001]); // changed 21 Dec 2026 (D31-01): by arrival numbers
  assert.deepEqual(aud.todo.map((c) => c.name), ["Bought", "Wrote to us", "Imported never bought", "Imported too"]);
});

// Added 21 Dec 2026 (review D30-06): on d70aa87 a lost answer during the commit was reported as "nothing was saved".
test("D30-06: when the commit's answer is lost, the person is told it is not known (never 'nothing saved'); adding again is safe", { skip: !enabled }, async () => {
  const rows = data.checkRows(list(5, 9600000000)).rows;
  const lostAnswer = {
    getConnection: async () => {
      const conn = await pool.getConnection();
      return new Proxy(conn, { get(t, k) {
        if (k === "commit") return async () => { await t.commit(); throw Object.assign(new Error("connection lost after commit"), { code: "PROTOCOL_CONNECTION_LOST" }); };
        const v = t[k]; return typeof v === "function" ? v.bind(t) : v;
      } });
    },
  };
  const r = await data.saveContacts(lostAnswer, { businessId: C, userId: 1, rows, repeats: 0, optIn: false, today: "2026-12-21" });
  assert.equal(r.ok, false);
  assert.equal(r.unknown, true);
  assert.doesNotMatch(r.problem, /nothing was saved/);
  assert.match(r.problem, /not known/);
  assert.equal(await count(C, "phone LIKE '960%'"), 5, "it was in fact saved");
  const again = await data.saveContacts(pool, { businessId: C, userId: 1, rows, repeats: 0, optIn: false, today: "2026-12-21" });
  assert.equal(again.added, 0);
  assert.equal(again.alreadyCustomer, 5, "adding again does not duplicate");
});
