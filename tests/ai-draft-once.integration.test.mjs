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

process.env.ANTHROPIC_API_KEY ??= "synthetic-test-key"; // read when the assistant code loads; the provider is faked below
const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 870000 + Math.floor(Math.random() * 4000) * 2;
const D1 = B * 10 + 1, D2 = B * 10 + 2; // the company's two cash drawers (22 Dec 2026)
const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
let pool, runTool, customerBalances, runWorkTool, claimMessage, finishMessage, companyForMessage;

const ctx = (extra) => ({ businessId: B, userId: null, source: "WHATSAPP", fromPhone: "9876543210", today: "2026-12-20", shop: "Test", ...extra });
const note = (text) => ({ kind: "NOTE", details: { text } });
// Changed 21 Dec 2026 (review D27-04): a request's drafts need its list of actions first (plan_actions, migration 147).
const plan = (c, actions) => runWorkTool(pool, c, "plan_actions", { actions });
// Changed 21 Dec 2026 (review D29-02): an action that moves money is listed with its amount (expect.amount).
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
  // Added 22 Dec 2026 (review D29-02 retest): drafts are checked against real drawers, so the company has two.
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by)
                    VALUES (?, ?, 'C1', 'Drawer 1', 'SHOP_CASH', 'Counter', 1, 1), (?, ?, 'C2', 'Drawer 2', 'SHOP_CASH', 'Counter', 2, 1)`, [D1, B, D2, B]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => {
  if (!enabled) return;
  await pool.query("DELETE FROM acct_ai_drafts WHERE legal_business_id = ?", [B]);
  await pool.query("DELETE FROM acct_ai_requests WHERE legal_business_id = ?", [B]);
  await pool.query("DELETE FROM acct_ai_request_actions WHERE legal_business_id = ?", [B]);
  await pool.query("DELETE FROM acct_sales_returns WHERE legal_business_id = ?", [B]);
  await pool.query("DELETE FROM acct_sales_headers WHERE legal_business_id = ?", [B]);
  await pool.query("DELETE FROM acct_customers WHERE legal_business_id = ?", [B]);
  await pool.query("DELETE h FROM acct_whatsapp_inbox_history h JOIN acct_whatsapp_inbox i ON i.id = h.inbox_id WHERE i.provider_message_id LIKE ?", [`wamid.${runId}%`]);
  await pool.query("DELETE FROM acct_whatsapp_inbox WHERE provider_message_id LIKE ?", [`wamid.${runId}%`]);
  await pool.query("DELETE FROM acct_cash_accounts WHERE legal_business_id = ?", [B]); // added 22 Dec 2026
  await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [B]);
  await pool.end(); (await import("../src/lib/db.ts")).db.end?.();
});

test("D25 AI-02 regression: one WhatsApp message makes one draft, even when saved twice or twice at once", { skip: !enabled }, async () => {
  const start = await draftsFor();
  for (const n of [1, 2, 3]) await plan(ctx({ messageId: `wamid.${runId}-${n}` }), [{ kind: "NOTE", summary: "note for the owner" }]);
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
  // Changed 21 Dec 2026 (review D25-F02): claimMessage now answers the claim and the attempt number.
  assert.equal((await claimMessage(pool, { businessId: B, providerId: id, phoneNumberId: "pn1", from: "+91 98765 43210" })).claim, "new");
  assert.equal((await claimMessage(pool, { businessId: B, providerId: id, phoneNumberId: "pn1", from: "+91 98765 43210" })).claim, "repeat");
  const twice = (await Promise.all([1, 2].map(() => claimMessage(pool, { businessId: B, providerId: `${id}-x`, phoneNumberId: "pn1", from: "1" })))).map((c) => c.claim);
  assert.deepEqual(twice.sort(), ["new", "repeat"], "two deliveries at once: one is handled");
  await finishMessage(pool, id, 1);
  const [[done]] = await pool.query("SELECT status, legal_business_id, from_phone FROM acct_whatsapp_inbox WHERE provider_message_id = ?", [id]);
  assert.deepEqual({ ...done, legal_business_id: Number(done.legal_business_id) }, { status: "DONE", legal_business_id: B, from_phone: "919876543210" });

  assert.equal((await claimMessage(pool, { businessId: null, providerId: `${id}-held`, phoneNumberId: "unknown", from: "1", note: "no company" })).claim, "held");
  const [[held]] = await pool.query("SELECT status, legal_business_id FROM acct_whatsapp_inbox WHERE provider_message_id = ?", [`${id}-held`]);
  assert.deepEqual({ ...held }, { status: "HELD", legal_business_id: null });

  assert.equal(companyForMessage(7, false, 3, 1), 7, "a linked number goes to its company");
  // Changed 21 Dec 2026 (review D27-03): no default company any more, even on a one-company server.
  assert.equal(companyForMessage(null, false, 1, 1), null, "one company on the server and no link: held");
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

// Added 21 Dec 2026 (review D25-F05): failed on 568c55b (three identical chat requests at once made three drafts).
test("D25-F05 regression: identical chat requests at the same moment make one draft; separate requests make their own", { skip: !enabled }, async () => {
  const start = await draftsFor();
  const chat = (requestId) => ctx({ source: "CHAT", fromPhone: null, userId: null, requestId });
  const same = `req-${runId}-1`;
  await plan(chat(same), [{ kind: "NOTE", summary: "bill note" }]);
  await plan(chat(`req-${runId}-2`), [{ kind: "NOTE", summary: "bill note" }]);
  const at = await Promise.all([1, 2, 3].map(() => runWorkTool(pool, chat(same), "save_draft", note(`Bill Lakshmi 2 sarees ${runId}`))));
  assert.equal(new Set(at.map((r) => r.draftId)).size, 1, "one draft for one request");
  assert.equal(await draftsFor(), start + 1);
  const second = await runWorkTool(pool, chat(`req-${runId}-2`), "save_draft", note(`Bill Lakshmi 2 sarees ${runId}`));
  assert.notEqual(second.draftId, at[0].draftId, "a separate request with the same words is a genuine second order");
  assert.equal(await draftsFor(), start + 2);
  const [[saved]] = await pool.query("SELECT source_ref FROM acct_ai_drafts WHERE id = ?", [at[0].draftId]);
  assert.equal(saved.source_ref, `chat:${same}`);
});

// Added 21 Dec 2026 (review D25-F03): the assistant follows the screens, tool by tool and field by field. Failed on
// 568c55b (a Reports-only person was offered and answered the customers' and suppliers' dues).
test("D25-F03 regression: a Reports-only person is not offered or answered dues; each list follows its screen", { skip: !enabled }, async () => {
  const { askAssistant, toolAllowed } = await import("../src/lib/ai/assistant.ts");
  const reportsOnly = (f) => f === "reports";
  assert.equal(toolAllowed("profit", reportsOnly), true);
  assert.equal(toolAllowed("stock", reportsOnly), true, "Stock value is a Reports screen");
  assert.equal(toolAllowed("dues", reportsOnly), false);
  assert.equal(toolAllowed("find_suppliers", reportsOnly), false);
  assert.equal(toolAllowed("something_new", () => true), false, "a tool not in the table is never given");
  assert.equal(toolAllowed("profit", undefined), false, "no access given: no lookups");

  const offered = [];
  const answers = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes("api.anthropic.com")) return realFetch(url, init);
    const sent = JSON.parse(init.body);
    offered.push(sent.tools.map((t) => t.name));
    const last = sent.messages[sent.messages.length - 1];
    if (Array.isArray(last.content) && last.content[0]?.type === "tool_result") {
      answers.push(JSON.parse(last.content[0].content));
      return new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }), { status: 200 });
    }
    // The model asks for dues even though it was not offered.
    return new Response(JSON.stringify({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "dues", input: {} }] }), { status: 200 });
  };
  try {
    await askAssistant(pool, { businessId: B, shop: "Test", today: "2026-12-21", history: [], question: "who owes us?", canSee: reportsOnly });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.ok(!offered[0].includes("dues") && offered[0].includes("profit"), "dues not offered; reports tools are");
  assert.deepEqual(answers[0], { error: "Not allowed." }, "asked anyway: refused");

  const { runTool } = await import("../src/lib/ai/tools.ts");
  const customersOnly = await runTool(pool, B, "dues", {}, (f) => f === "customers");
  assert.ok(Array.isArray(customersOnly.customersOwe), "customers' dues with Customers access");
  assert.equal(customersOnly.weOweSuppliers, "not allowed", "suppliers owed need Purchases");
  const purchasesOnly = await runTool(pool, B, "dues", {}, (f) => f === "purchases");
  assert.equal(purchasesOnly.customersOwe, "not allowed");
});

// Added 21 Dec 2026 (review D26-02), Ravi Shanker Vidapalapati. Failed on b7e8178 (two drafts; no request claim).
test("D26-02 regression: one chat request worded two ways by the assistant gives one draft; the request itself runs once", { skip: !enabled }, async () => {
  const start = await draftsFor();
  const chat = { source: "CHAT", fromPhone: null, userId: null, requestId: `req-${runId}-26` };
  const spend = (note) => ({ kind: "SHOP_SPENDING", details: { amount: "200", drawerId: D1, drawerName: "Shop drawer", kind: "TRANSPORT", note } });
  await plan(ctx(chat), [{ kind: "SHOP_SPENDING", summary: "auto fare 200", expect: { amount: 200 } }, { kind: "SHOP_SPENDING", summary: "tea 50", expect: { amount: 50 } }]);
  await plan(ctx({ ...chat, requestId: `req-${runId}-27` }), [{ kind: "SHOP_SPENDING", summary: "auto fare 200", expect: { amount: 200 } }]);
  const both = await Promise.all([runWorkTool(pool, ctx(chat), "save_draft", spend("Auto fare")), runWorkTool(pool, ctx(chat), "save_draft", spend("Auto transport fare"))]);
  assert.equal(both[0].draftId, both[1].draftId, "the same expense, worded two ways: one draft");
  assert.equal(await draftsFor(), start + 1);
  const other = await runWorkTool(pool, ctx(chat), "save_draft", { kind: "SHOP_SPENDING", details: { amount: "50", drawerId: D1, drawerName: "Shop drawer", kind: "SUPPLIES", note: "Tea" } });
  assert.notEqual(other.draftId, both[0].draftId, "a second, different action in the same request is its own draft");
  const again = await runWorkTool(pool, ctx({ ...chat, requestId: `req-${runId}-27` }), "save_draft", spend("Auto fare"));
  assert.notEqual(again.draftId, both[0].draftId, "a separate request for the same amount is a genuine second expense");

  const claims = await import("../src/lib/ai/request-claim.ts");
  const ref = `req-${runId}-claim`;
  assert.deepEqual(await claims.claimChatRequest(pool, B, ref, 7), { claim: "start", attempt: 1 });
  assert.deepEqual(await claims.claimChatRequest(pool, B, ref, 7), { claim: "running" }, "sent again while it runs: told to wait");
  assert.deepEqual(await claims.claimChatRequest(pool, B, ref, 8), { claim: "running" }, "another person's reference shows nothing");
  await claims.failChatRequest(pool, B, ref, 1, new Error("assistant down"));
  assert.deepEqual(await claims.claimChatRequest(pool, B, ref, 7), { claim: "start", attempt: 2 }, "after a failure: the next attempt");
  await claims.finishChatRequest(pool, B, ref, 1, "late answer of attempt 1");
  await claims.finishChatRequest(pool, B, ref, 2, "Saved 2 drafts.");
  // Changed 21 Dec 2026 (review D27): a stored answer comes back with the lookups it used (none here).
  assert.deepEqual(await claims.claimChatRequest(pool, B, ref, 7), { claim: "done", answer: "Saved 2 drafts.", tools: [] }, "finished: the same answer, no second run");
  const both2 = await Promise.all([1, 2, 3].map(() => claims.claimChatRequest(pool, B, `${ref}-x`, 7)));
  assert.equal(both2.filter((c) => c.claim === "start").length, 1, "three arrivals at once: one run");
});

// Added 21 Dec 2026 (review D27-01, D27-04, cached answers), Ravi Shanker Vidapalapati. D27-01 failed on 22e4c56
// (a draft saved with migration 144's key was not found, so the retry saved a second one).
test("D27-01 regression: a draft saved by the earlier version is found on retry, by its old key or by what it does", { skip: !enabled }, async () => {
  const { createHash } = await import("node:crypto");
  const req = `req-${runId}-legacy`;
  const c = ctx({ source: "CHAT", fromPhone: null, userId: null, requestId: req });
  const details = { amount: "200", drawerId: D1, drawerName: "Shop drawer", kind: "TRANSPORT", note: "Auto fare" };
  const { checkDraft } = await import("../src/lib/ai/draft-kinds.ts");
  const checked = checkDraft("SHOP_SPENDING", details, "2026-12-20");
  const payload = JSON.stringify(checked.payload);
  const oldKey = createHash("sha256").update(JSON.stringify([B, "CHAT", `chat:${req}`, "SHOP_SPENDING", payload])).digest("hex");
  const [old] = await pool.query("INSERT INTO acct_ai_drafts (legal_business_id, kind, summary, payload_json, source, draft_key, source_ref) VALUES (?, 'SHOP_SPENDING', ?, ?, 'CHAT', ?, ?)",
    [B, checked.summary, payload, oldKey, `chat:${req}`]);
  const start = await draftsFor();
  const again = await runWorkTool(pool, c, "save_draft", { kind: "SHOP_SPENDING", details });
  assert.equal(again.draftId, old.insertId, "found by migration 144's key");
  const worded = await runWorkTool(pool, c, "save_draft", { kind: "SHOP_SPENDING", details: { ...details, note: "Auto transport fare" } });
  assert.equal(worded.draftId, old.insertId, "found by what it does, in other words");
  assert.equal(await draftsFor(), start, "nothing saved twice, nothing deleted");
  const other = ctx({ source: "CHAT", fromPhone: null, userId: null, requestId: `req-${runId}-legacy-2` });
  await plan(other, [{ kind: "SHOP_SPENDING", summary: "auto fare", expect: { amount: Number(details.amount) } }]);
  assert.notEqual((await runWorkTool(pool, other, "save_draft", { kind: "SHOP_SPENDING", details })).draftId, old.insertId, "a separate request is still its own");
});

test("D27-04: a draft needs the request's list first; the list can grow but not shrink; what is still to do is known", { skip: !enabled }, async () => {
  const { pendingActions } = await import("../src/lib/ai/action-plan.ts");
  const c = ctx({ source: "CHAT", fromPhone: null, userId: null, requestId: `req-${runId}-plan` });
  const refused = await runWorkTool(pool, c, "save_draft", note("first"));
  assert.equal(refused.saved, false);
  assert.match(refused.problem, /plan_actions/);
  const listed = await plan(c, [{ kind: "NOTE", summary: "first" }, { kind: "NOTE", summary: "second" }]);
  assert.deepEqual(listed.list.map((i) => [i.action, i.done]), [[1, false], [2, false]]);
  await runWorkTool(pool, c, "save_draft", { ...note("first"), action: 1 });
  assert.deepEqual((await pendingActions(pool, B, `chat:req-${runId}-plan`)).map((i) => i.summary), ["second"]);
  const again = await plan(c, [{ kind: "NOTE", summary: "First" }, { kind: "SHOP_SPENDING", summary: "tea", expect: { amount: 30 } }]);
  assert.deepEqual(again.list.map((i) => i.summary), ["first", "second", "tea"], "kept, and one added; nothing removed");
  const wrongKind = await runWorkTool(pool, c, "save_draft", { kind: "ATTENDANCE", details: { employeeId: 1, employeeName: "x", date: "2026-12-20", status: "PRESENT" } });
  assert.equal(wrongKind.saved, false, "not on the list: refused");
  assert.equal((await pendingActions(pool, B, `chat:req-${runId}-plan`)).length, 2);
});

test("D27: a stored chat answer carries the lookups it used, so it is shown again only to someone still allowed", { skip: !enabled }, async () => {
  const claims = await import("../src/lib/ai/request-claim.ts");
  const { toolAllowed } = await import("../src/lib/ai/assistant.ts");
  const ref = `req-${runId}-cached`;
  await claims.claimChatRequest(pool, B, ref, 7);
  await claims.finishChatRequest(pool, B, ref, 1, "Lakshmi owes 600", ["dues", "dues", "profit"]);
  const done = await claims.claimChatRequest(pool, B, ref, 7);
  assert.deepEqual(done.tools, ["dues", "profit"]);
  assert.equal(done.tools.every((t) => toolAllowed(t, (f) => f === "reports" || f === "customers" || f === "purchases")), true, "still allowed: shown");
  assert.equal(done.tools.every((t) => toolAllowed(t, (f) => f === "reports")), false, "lost Customers and Purchases: not shown again");
});

// Added 21 Dec 2026 (review D29-02). On d70aa87 a ₹2,000 draft finished an action asking for ₹200 (0 pending).
test("D29-02 regression: a draft that does not match the action's amount, person or date is refused and the action stays to do", { skip: !enabled }, async () => {
  const { pendingActions } = await import("../src/lib/ai/action-plan.ts");
  const ref = `req-${runId}-d29`;
  const c = ctx({ source: "CHAT", fromPhone: null, userId: null, requestId: ref });
  const spend = (amount) => ({ kind: "SHOP_SPENDING", details: { amount, drawerId: D1, drawerName: "Shop drawer", kind: "OTHER", note: "expense" } });
  const noAmount = await plan(c, [{ kind: "SHOP_SPENDING", summary: "expense" }]);
  assert.equal(noAmount.listed, false, "a money action must say its amount");
  assert.match(noAmount.problem, /amount/);
  await plan(c, [{ kind: "SHOP_SPENDING", summary: "expense 200", expect: { amount: 200 } }]);
  const wrong = await runWorkTool(pool, c, "save_draft", spend("2000"));
  assert.equal(wrong.saved, false);
  assert.match(wrong.problem, /amount ₹2000.00 but the message asked for ₹200.00/);
  assert.equal((await pendingActions(pool, B, `chat:${ref}`)).length, 1, "still to do");
  const [[n]] = await pool.query("SELECT COUNT(*) AS n FROM acct_ai_drafts WHERE legal_business_id = ? AND source_ref = ?", [B, `chat:${ref}`]);
  assert.equal(Number(n.n), 0, "nothing saved");
  const right = await runWorkTool(pool, c, "save_draft", spend("200"));
  assert.equal(right.saved, true);
  assert.equal((await pendingActions(pool, B, `chat:${ref}`)).length, 0);

  // Person and date: an advance listed for Ravi on 19 Dec is not done by one for Suresh, or for another day.
  const ref2 = `req-${runId}-d29b`;
  const c2 = ctx({ source: "CHAT", fromPhone: null, userId: null, requestId: ref2 });
  await plan(c2, [{ kind: "STAFF_ADVANCE", summary: "advance Ravi", expect: { amount: 500, person: "Ravi", date: "2026-12-19" } }]);
  const adv = (name, date) => ({ kind: "STAFF_ADVANCE", details: { employeeId: 1, employeeName: name, amount: "500", account: `CASH:${D1}`, date } });
  assert.match((await runWorkTool(pool, c2, "save_draft", adv("Suresh", "2026-12-19"))).problem, /person Suresh but the message named Ravi/);
  assert.match((await runWorkTool(pool, c2, "save_draft", adv("Ravi Kumar", "2026-12-18"))).problem, /date 2026-12-18 but the message said 2026-12-19/);
  const ok2 = await runWorkTool(pool, c2, "save_draft", adv("Ravi Kumar", "2026-12-19"));
  assert.equal(ok2.saved, true, `Ravi Kumar is the Ravi named: ${JSON.stringify(ok2)}`);
  assert.equal((await pendingActions(pool, B, `chat:${ref2}`)).length, 0);
});

// Added 21 Dec 2026 (review D29-01). On d70aa87 an answer with buying costs was shown again after Purchases was removed
// (the lookup itself stayed allowed through Reports or Stock).
test("D29-01 regression: a stored answer made with buying costs is not shown again once Purchases access is gone; older answers are never reused", { skip: !enabled }, async () => {
  // Changed 21 Dec 2026 (D29-01 retest): the stored list is made by answerDependsOn (version v3, access as f:...).
  const claims = await import("../src/lib/ai/request-claim.ts");
  const { storedAnswerAllowed, answerDependsOn } = await import("../src/lib/ai/assistant.ts");
  const ref = `req-${runId}-costs`;
  const withPurchases = (f) => ["stock", "reports", "purchases", "ai_work"].includes(f);
  const withoutPurchases = (f) => ["stock", "reports", "ai_work"].includes(f);
  await claims.claimChatRequest(pool, B, ref, 7);
  await claims.finishChatRequest(pool, B, ref, 1, "Kanchi saree costs ₹4,500 to buy", answerDependsOn(["stock", "find_items"], withPurchases, true));
  const done = await claims.claimChatRequest(pool, B, ref, 7);
  assert.equal(storedAnswerAllowed(done.tools, withPurchases), true, "still allowed: shown");
  assert.equal(storedAnswerAllowed(done.tools, withoutPurchases), false, "Purchases taken away: the costs are not shown again");
  assert.equal(storedAnswerAllowed(["stock", "find_items"], withPurchases), false, "an answer stored before this check is not reused");
  assert.equal(storedAnswerAllowed(["v2", "costs", "stock"], withPurchases), false, "nor one from the first D29 fix");
  assert.equal(storedAnswerAllowed(answerDependsOn(["stock"], withoutPurchases, false), withoutPurchases), true, "an answer made without costs stays available");
});

// Added 21 Dec 2026 (review D29-01 retest). On 159c7ed customer dues in a stored answer were shown again after
// Customers access was removed, because the dues lookup stays allowed through Purchases.
test("D29-01 retest: a stored answer with customer dues is not shown again once Customers access is gone", { skip: !enabled }, async () => {
  const claims = await import("../src/lib/ai/request-claim.ts");
  const { storedAnswerAllowed, answerDependsOn } = await import("../src/lib/ai/assistant.ts");
  const ref = `req-${runId}-dues`;
  const both = (f) => ["customers", "purchases"].includes(f);
  const purchasesOnly = (f) => f === "purchases";
  await claims.claimChatRequest(pool, B, ref, 7);
  await claims.finishChatRequest(pool, B, ref, 1, "Lakshmi owes ₹600", answerDependsOn(["dues"], both, false));
  const done = await claims.claimChatRequest(pool, B, ref, 7);
  assert.deepEqual(done.tools, ["v3", "dues", "f:customers", "f:purchases"]);
  assert.equal(storedAnswerAllowed(done.tools, both), true);
  assert.equal(storedAnswerAllowed(done.tools, purchasesOnly), false, "Customers taken away: not shown again");
});

// Added 21 Dec 2026 (review D29-02 retest). On 159c7ed a ₹200 spending for Ravi on 19 Dec from Drawer 1 was done by a
// draft with no person, no date and Drawer 2.
test("D29-02 retest: a missing person, a date the draft cannot keep, or another drawer refuses the draft", { skip: !enabled }, async () => {
  const { pendingActions } = await import("../src/lib/ai/action-plan.ts");
  const ref = `req-${runId}-d29r`;
  const c = ctx({ source: "CHAT", fromPhone: null, userId: null, requestId: ref });
  await plan(c, [{ kind: "SHOP_SPENDING", summary: "200 to Ravi from drawer 1 on 19 Dec", expect: { amount: 200, person: "Ravi", date: "2026-12-19", account: "Drawer 1" } }]);
  const spend = (d) => ({ kind: "SHOP_SPENDING", details: { amount: "200", kind: "OTHER", note: "x", ...d } });
  const bad = await runWorkTool(pool, c, "save_draft", spend({ drawerId: D2, drawerName: "Drawer 2" }));
  assert.equal(bad.saved, false);
  assert.match(bad.problem, /no person in the draft but the message named Ravi/);
  assert.match(bad.problem, /date 2026-12-20 but the message said 2026-12-19/, "a spending draft is dated the day it is saved");
  assert.match(bad.problem, /account Drawer 2 but the message said Drawer 1/);
  assert.equal((await pendingActions(pool, B, `chat:${ref}`)).length, 1, "still to do");

  const ref2 = `req-${runId}-d29r2`;
  const c2 = ctx({ source: "CHAT", fromPhone: null, userId: null, requestId: ref2 });
  await plan(c2, [{ kind: "SHOP_SPENDING", summary: "200 to Ravi from drawer 1 today", expect: { amount: 200, person: "Ravi", date: "2026-12-20", account: "Drawer 1" } }]);
  assert.match((await runWorkTool(pool, c2, "save_draft", spend({ drawerId: D1, drawerName: "Drawer 1" }))).problem, /no person/);
  const ok = await runWorkTool(pool, c2, "save_draft", spend({ drawerId: D1, drawerName: "Drawer 1", payee: "Ravi" }));
  assert.equal(ok.saved, true, JSON.stringify(ok));
  assert.equal((await pendingActions(pool, B, `chat:${ref2}`)).length, 0);
});

// Added 22 Dec 2026 (review D29-02 retest, D32 round). On d231674 a draft naming "Drawer 1" with the number of Drawer 2
// matched an action for Drawer 1.
test("D29-02 retest (D32): the drawer is checked by its real number; a wrong name cannot pass, an unknown number is refused", { skip: !enabled }, async () => {
  const { pendingActions } = await import("../src/lib/ai/action-plan.ts");
  const ref = `req-${runId}-d32`;
  const c = ctx({ source: "CHAT", fromPhone: null, userId: null, requestId: ref });
  await plan(c, [{ kind: "SHOP_SPENDING", summary: "200 from drawer 1", expect: { amount: 200, account: "Drawer 1" } }]);
  const spend = (d) => ({ kind: "SHOP_SPENDING", details: { amount: "200", kind: "OTHER", note: "x", ...d } });
  const lie = await runWorkTool(pool, c, "save_draft", spend({ drawerId: D2, drawerName: "Drawer 1" }));
  assert.equal(lie.saved, false);
  assert.match(lie.problem, /account Drawer 2 but the message said Drawer 1/);
  const unknown = await runWorkTool(pool, c, "save_draft", spend({ drawerId: 999999999, drawerName: "Drawer 1" }));
  assert.match(unknown.problem, /no open cash drawer number 999999999/);
  assert.equal((await pendingActions(pool, B, `chat:${ref}`)).length, 1, "still to do");
  const ok = await runWorkTool(pool, c, "save_draft", spend({ drawerId: D1, drawerName: "anything" }));
  assert.equal(ok.saved, true);
  const [[d]] = await pool.query("SELECT payload_json FROM acct_ai_drafts WHERE id = ?", [ok.draftId]);
  const payload = typeof d.payload_json === "string" ? JSON.parse(d.payload_json) : d.payload_json;
  assert.equal(payload.drawerName, "Drawer 1", "the draft shows the drawer's real name");
});

// Regression (2 Jan 2027, GitHub run 53272836578: "three at once still give one draft", expected 1, actual 2): an
// attempt that missed the draft a moment before another attempt saved it answered "There is no NOTE action still to
// do" instead of returning the saved draft (13 of 300 rounds of five at once before the fix). Many rounds, so the
// timing window is hit; every attempt must come back with the one draft, and one draft is saved per message.
test("D25 AI-02 regression: five saves of one message at once, 80 times: always the one draft, never a refusal", { skip: !enabled }, async () => {
  for (let i = 0; i < 80; i++) {
    const c = ctx({ messageId: `wamid.${runId}-burst-${i}` });
    await plan(c, [{ kind: "NOTE", summary: "note for the owner" }]);
    const res = await Promise.all([1, 2, 3, 4, 5].map(() => runWorkTool(pool, c, "save_draft", note(`Burst ${i}`))));
    assert.deepEqual(res.filter((r) => !r.saved).map((r) => r.problem), [], `round ${i}: no attempt refused`);
    assert.equal(new Set(res.map((r) => r.draftId)).size, 1, `round ${i}: one draft`);
    const [[n]] = await pool.query("SELECT COUNT(*) AS n FROM acct_ai_drafts WHERE legal_business_id = ? AND source_ref = ?", [B, `wa:${c.messageId}`]);
    assert.equal(Number(n.n), 1, `round ${i}: one draft saved`);
  }
});
