// Author: Ravi Shanker Vidapalapati
// Created (20 Dec 2026, review D25: AI-02 and D25-09): through the real routines on a real test database (migration
// 143 applied):
//  - the assistant's save_draft makes one draft per WhatsApp message, even when called twice or at the same moment;
//  - an identical chat draft from the same person within 10 minutes is returned, not saved again;
//  - an incoming WhatsApp message is recorded once by its id (a repeat is skipped) and a message for an unknown
//    company is held, never handled for the default company;
//  - (AI-05) the assistant's customer dues equal the Customers screen's balance when a return credit is outstanding.
// The draft tests failed on 76f1cc5 (two drafts each time); the inbox did not exist there.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 870000 + Math.floor(Math.random() * 4000) * 2;
const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
let pool, runTool, customerBalances, runWorkTool, claimMessage, finishMessage, companyForMessage;

const ctx = (extra) => ({ businessId: B, userId: null, source: "WHATSAPP", fromPhone: "9876543210", today: "2026-12-20", shop: "Test", ...extra });
const note = (text) => ({ kind: "NOTE", details: { text } });
const draftsFor = async () => Number((await pool.query("SELECT COUNT(*) AS n FROM acct_ai_drafts WHERE legal_business_id = ?", [B]))[0][0].n);

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  ({ runWorkTool } = await import("../src/lib/ai/work-tools.ts"));
  ({ runTool } = await import("../src/lib/ai/tools.ts"));
  ({ customerBalances } = await import("../src/lib/customer-balance.ts"));
  ({ claimMessage, finishMessage, companyForMessage } = await import("../src/lib/whatsapp-inbox.ts"));
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [B, `Draft test ${B}`]);
});
after(async () => {
  if (!enabled) return;
  await pool.query("DELETE FROM acct_ai_drafts WHERE legal_business_id = ?", [B]);
  await pool.query("DELETE FROM acct_sales_returns WHERE legal_business_id = ?", [B]);
  await pool.query("DELETE FROM acct_sales_headers WHERE legal_business_id = ?", [B]);
  await pool.query("DELETE FROM acct_customers WHERE legal_business_id = ?", [B]);
  await pool.query("DELETE FROM acct_whatsapp_inbox WHERE provider_message_id LIKE ?", [`wamid.${runId}%`]);
  await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [B]);
  await pool.end(); (await import("../src/lib/db.ts")).db.end?.();
});

test("D25 AI-02 regression: one WhatsApp message makes one draft, even when saved twice or twice at once", { skip: !enabled }, async () => {
  const start = await draftsFor();
  const first = await runWorkTool(pool, ctx({ messageId: `wamid.${runId}-1` }), "save_draft", note("Customer wants 2 red sarees"));
  const again = await runWorkTool(pool, ctx({ messageId: `wamid.${runId}-1` }), "save_draft", note("Customer wants 2 red sarees"));
  assert.equal(first.saved, true);
  assert.equal(again.draftId, first.draftId, "the same draft comes back");
  assert.equal(again.already, true);
  assert.equal(await draftsFor(), start + 1, "one draft saved");

  const both = await Promise.all([1, 2, 3].map(() => runWorkTool(pool, ctx({ messageId: `wamid.${runId}-2` }), "save_draft", note("Pay the tailor 500"))));
  assert.equal(new Set(both.map((r) => r.draftId)).size, 1, "three at once still give one draft");
  assert.equal(await draftsFor(), start + 2);

  const other = await runWorkTool(pool, ctx({ messageId: `wamid.${runId}-3` }), "save_draft", note("Customer wants 2 red sarees"));
  assert.notEqual(other.draftId, first.draftId, "a different message (a genuine second request) gets its own draft");
  assert.equal(await draftsFor(), start + 3);

  const [[saved]] = await pool.query("SELECT kind, status, source, from_phone FROM acct_ai_drafts WHERE id = ?", [first.draftId]);
  assert.deepEqual({ ...saved }, { kind: "NOTE", status: "WAITING", source: "WHATSAPP", from_phone: "9876543210" });
});

test("D25 AI-02: an identical chat draft from the same person within 10 minutes is returned, a different one is saved", { skip: !enabled }, async () => {
  const start = await draftsFor();
  const chat = { source: "CHAT", fromPhone: null, userId: null };
  const a = await runWorkTool(pool, ctx(chat), "save_draft", note(`Chat note ${runId}`));
  const b = await runWorkTool(pool, ctx(chat), "save_draft", note(`Chat note ${runId}`));
  assert.equal(b.draftId, a.draftId);
  const c = await runWorkTool(pool, ctx(chat), "save_draft", note(`Another chat note ${runId}`));
  assert.notEqual(c.draftId, a.draftId);
  assert.equal(await draftsFor(), start + 2);
  // Once the first is decided, the same words again are a new request.
  await pool.query("UPDATE acct_ai_drafts SET status = 'APPROVED' WHERE id = ?", [a.draftId]);
  const d = await runWorkTool(pool, ctx(chat), "save_draft", note(`Chat note ${runId}`));
  assert.notEqual(d.draftId, a.draftId);
});

test("D25-04 / D25-09: a WhatsApp message is recorded once; an unknown company's message is held", { skip: !enabled }, async () => {
  const id = `wamid.${runId}-in`;
  assert.equal(await claimMessage(pool, { businessId: B, providerId: id, phoneNumberId: "pn1", from: "+91 98765 43210" }), "new");
  assert.equal(await claimMessage(pool, { businessId: B, providerId: id, phoneNumberId: "pn1", from: "+91 98765 43210" }), "repeat");
  const twice = await Promise.all([1, 2].map(() => claimMessage(pool, { businessId: B, providerId: `${id}-x`, phoneNumberId: "pn1", from: "1" })));
  assert.deepEqual(twice.sort(), ["new", "repeat"], "two deliveries at once: one is handled");
  await finishMessage(pool, id);
  const [[done]] = await pool.query("SELECT status, legal_business_id, from_phone FROM acct_whatsapp_inbox WHERE provider_message_id = ?", [id]);
  assert.deepEqual({ ...done, legal_business_id: Number(done.legal_business_id) }, { status: "DONE", legal_business_id: B, from_phone: "919876543210" });

  assert.equal(await claimMessage(pool, { businessId: null, providerId: `${id}-held`, phoneNumberId: "unknown", from: "1", note: "no company" }), "held");
  const [[held]] = await pool.query("SELECT status, legal_business_id FROM acct_whatsapp_inbox WHERE provider_message_id = ?", [`${id}-held`]);
  assert.deepEqual({ ...held }, { status: "HELD", legal_business_id: null });

  assert.equal(companyForMessage(7, false, 3, 1), 7, "a linked number goes to its company");
  assert.equal(companyForMessage(null, false, 1, 1), 1, "one company on the server: the default is safe");
  assert.equal(companyForMessage(null, false, 2, 1), null, "several companies and no link: held");
  assert.equal(companyForMessage(null, true, 1, 1), null, "a failed look-up is never taken as no link");
});

test("D25 AI-05 regression: the assistant's customer dues take off a return credit, like the Customers screen", { skip: !enabled }, async () => {
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  const [c] = await pool.query("INSERT INTO acct_customers (legal_business_id, customer_code, full_name) VALUES (?, ?, ?)", [B, `C${B}`, `Lakshmi ${B}`]);
  const [s] = await pool.query(`INSERT INTO acct_sales_headers (legal_business_id, division_id, branch_id, location_id, invoice_no, invoice_date, created_by, status, grand_total, customer_id)
     VALUES (?, 1, 1, 1, ?, '2026-12-10', 1, 'POSTED', 1000.00, ?)`, [B, `INV-${B}`, c.insertId]);
  await pool.query(`INSERT INTO acct_sales_returns (legal_business_id, division_id, branch_id, location_id, sale_id, return_no, return_date, reason, gross_value, refund_value, created_by, status)
     VALUES (?, 1, 1, 1, ?, ?, '2026-12-11', 'WRONG_SIZE', 400.00, 400.00, 1, 'POSTED')`, [B, s.insertId, `RET-${B}`]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const shared = (await customerBalances(pool, B, { includeSupplier: true })).get(c.insertId);
  assert.equal(shared.net, 60000n, "the Customers screen: ₹1,000 billed less ₹400 return credit");
  const told = await runTool(pool, B, "dues", {});
  const row = told.customersOwe.find((r) => r.name === `Lakshmi ${B}`);
  assert.ok(row, "the customer is listed");
  assert.equal(row.due, 600, "the assistant says ₹600, not ₹1,000");
});
