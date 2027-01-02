// Author: Ravi Shanker Vidapalapati
// Created (23 Dec 2026, review D34): the review's findings through the real routines on a real test database.
// D33-05: Form 16 PDFs saved by saveForm16 go to each owner's own folder; a replaced PDF is deleted; the files backup
// (otherOwnersFiles + otherOwnersFolders + a real tar) never holds another owner's paper, even one no record points to.
// D33-02: a corrected certificate for the same employer and dates is refused as new and replaces through Change, with
// history. D33-06: a supplier plan paid in two parts, one checked and one cancelled, shows the amounts and plans the
// rest once (planRemainder; two at once give one). D34-01/02/03: the AI settings fail closed, incomplete answers fail,
// each Form 16 file is checked. The chatbot: Close while a reply is being sent stops the rest.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { PDFDocument, StandardFonts } from "pdf-lib";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const DIR = mkdtempSync(path.join(tmpdir(), "d34-"));
process.env.PRIVATE_DIR = path.join(DIR, "private_uploads");
mkdirSync(process.env.PRIVATE_DIR);
process.env.AI_PROVIDER = "ollama";
process.env.OLLAMA_URL = "https://ai.example.test";
process.env.OLLAMA_KEY = "k";
process.env.WHATSAPP_ACCESS_TOKEN ??= "synthetic-token";
process.env.WHATSAPP_PHONE_NUMBER_ID ??= "synthetic-sender";
// Change (2 Jan 2027): its own id range. Before: 970000-977998, shared with auto-post-fair and money-form-references,
// which leave rows behind (posted entries cannot be deleted), so a run could pick a taken id ("Duplicate entry
// '970524' for key 'PRIMARY'", GitHub run 53274604241). Now: 1060000-1067998, used by no other suite.
const B = 1060000 + Math.floor(Math.random() * 4000) * 2;
const OWNER = B, OTHER = B + 1, DIV = B, BANK = B, SUP = B;
const owner = { id: OWNER, legal_business_id: B, role: "GROUP_OWNER" };
const TODAY = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const later = (d) => { const t = new Date(`${TODAY}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
const R = (r) => BigInt(Math.round(r * 100));
let pool, data, sent = [], ai = [], onSend = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("graph.facebook.com")) { if (onSend) await onSend(); sent.push(JSON.parse(init.body).text?.body ?? ""); return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${sent.length}` }] }), { status: 200 }); }
  if (u.startsWith("https://ai.example.test")) { const r = ai.shift(); return typeof r === "string" ? new Response(r, { status: 200 }) : new Response(JSON.stringify(r ?? {}), { status: 200 }); }
  return realFetch(url, init);
};
const pdf = async (lines) => {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica); const pg = d.addPage();
  lines.forEach((l, i) => pg.drawText(l, { x: 40, y: 780 - i * 18, size: 10, font: f }));
  return Buffer.from(await d.save());
};
const f16 = { employerName: "Acme Software Pvt Ltd", employerTan: "HYDA12345B", periodFrom: "2026-04-01", periodTo: "2026-09-30",
  grossSalary: R(800000), exemptions: 0n, standardDeduction: R(75000), otherDeductions: 0n, taxableSalary: R(725000), tds: R(40000) };

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 8 });
  data = await import("../src/lib/my-money-business-data.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [B, `D34 ${B}`]);
  for (const uid of [OWNER, OTHER]) await pool.query("INSERT INTO acct_app_users (id, full_name, email, password_hash, status) VALUES (?, ?, ?, 'x', 'ACTIVE')", [uid, `Owner ${uid}`, `d34-${uid}@t.test`]);
  await pool.query("INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value) VALUES (?, 'bot_enabled', '1'), (?, 'bot_welcome_on', '1'), (?, 'bot_shop_details', 'Open 10am to 9pm')", [B, B, B]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name) VALUES (?, ?, 'DA', 'Division A')", [DIV, B]);
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status)
     VALUES (?, ?, 'BUSINESS', 'Ours', 'Us', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE')`, [BANK, B, `fp-d34-${B}`]);
  await pool.query("INSERT INTO acct_suppliers (id, legal_business_id, supplier_code, supplier_name, created_by) VALUES (?, ?, ?, 'Cotton supplier', 1)", [SUP, B, `CT${B}`]);
  for (const [n, amt, date] of [[0, 600, "2026-12-01"], [1, 400, "2026-12-02"]]) {
    await pool.query(`INSERT INTO acct_purchase_headers (id, legal_business_id, division_id, purchase_no, supplier_id, invoice_date, receiving_location_id, status, created_by)
      VALUES (?, ?, ?, ?, ?, ?, 1, 'POSTED', 1)`, [B * 10 + n, B, DIV, `PB${B}-${n}`, SUP, date]);
    await pool.query("INSERT INTO acct_purchase_lines (legal_business_id, division_id, purchase_id, line_no, variant_id, quantity, unit_cost, line_amount) VALUES (?, ?, ?, 1, 1, 1, ?, ?)", [B, DIV, B * 10 + n, amt, amt]);
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => {
  globalThis.fetch = realFetch;
  if (!enabled) return;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of ["acct_personal_form16", "acct_scheduled_payments", "acct_operation_keys", "acct_purchase_payments", "acct_purchase_lines", "acct_purchase_headers",
    "acct_suppliers", "acct_bank_accounts", "acct_divisions", "acct_audit_events", "acct_personal_history", "acct_bot_messages", "acct_bot_conversations", "acct_whatsapp_inbox", "acct_business_settings",
    "acct_personal_settings", "acct_document_sequences"])
    await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [B]);
  await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [B]);
  await pool.query("DELETE FROM acct_app_users WHERE id IN (?, ?)", [OWNER, OTHER]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  await pool.end();
  (await import("../src/lib/db.ts")).db.end?.();
  rmSync(DIR, { recursive: true, force: true });
});

test("D34/D33-05: Form 16 PDFs are kept per owner; a replaced one is deleted; another owner's folder is never in the backup", { skip: !enabled }, async () => {
  const save = (ownerId, f, file, id = null) => data.saveForm16(pool, { businessId: B, ownerId, taxYear: 2026, id, f, readByAssistant: false, file });
  const mine = await save(OWNER, f16, { buffer: await pdf(["mine"]), name: "mine.pdf" });
  const theirs = await save(OTHER, f16, { buffer: await pdf(["theirs v1"]), name: "v1.pdf" });
  assert.equal(mine.ok && theirs.ok, true);
  const key = async (id) => String((await pool.query("SELECT file_key FROM acct_personal_form16 WHERE id = ?", [id]))[0][0].file_key);
  const k1 = await key(theirs.id);
  assert.match(k1, new RegExp(`^personal/${B}/${OTHER}/`));
  // The other owner replaces the PDF: the old file is deleted once the new one is saved.
  assert.equal((await save(OTHER, f16, { buffer: await pdf(["theirs v2"]), name: "v2.pdf" }, theirs.id)).ok, true);
  const k2 = await key(theirs.id);
  assert.notEqual(k2, k1);
  assert.equal(existsSync(path.join(process.env.PRIVATE_DIR, k1)), false, "the replaced PDF is gone");
  // A paper in their folder that no record points to (left from before) is still never given to the first owner.
  writeFileSync(path.join(process.env.PRIVATE_DIR, "personal", String(B), String(OTHER), `${randomUUID()}.pdf`), "%PDF orphan");
  writeFileSync(path.join(process.env.PRIVATE_DIR, `${randomUUID()}.pdf`), "%PDF company paper");
  const { otherOwnersFiles, otherOwnersFolders, filesBackupArgs } = await import("../src/lib/backup-private-files.ts");
  const leaveOut = [...await otherOwnersFiles(pool, B, OWNER), ...await otherOwnersFolders(process.env.PRIVATE_DIR, B, OWNER)];
  const { args, listFile } = await filesBackupArgs([process.env.PRIVATE_DIR], process.env.PRIVATE_DIR, leaveOut);
  const tar = spawnSync("tar", args, { encoding: "buffer" });
  assert.equal(tar.status, 0, String(tar.stderr));
  const names = spawnSync("tar", ["-tzf", "-"], { input: tar.stdout, encoding: "utf8" }).stdout.split("\n").filter(Boolean);
  if (listFile) rmSync(listFile, { force: true });
  assert.ok(names.some((n) => n.startsWith(`private_uploads/personal/${B}/${OWNER}/`) && n.endsWith(".pdf")), "the taker's own Form 16 is in it");
  assert.ok(!names.some((n) => n.includes(`personal/${B}/${OTHER}/`) && n.endsWith(".pdf")), `no paper of the other owner, current or orphaned: ${names.filter((n) => n.includes(String(OTHER))).join(",")}`);
  assert.ok(names.filter((n) => /^private_uploads\/[0-9a-f-]{36}\.pdf$/.test(n)).length >= 1, "the company's own papers are in it");
});

test("D34/D33-02: a corrected certificate cannot be added beside the original; Change replaces it, with history", { skip: !enabled }, async () => {
  await pool.query("DELETE FROM acct_personal_form16 WHERE legal_business_id = ? AND owner_user_id = ?", [B, OWNER]);
  const save = (f, id = null) => data.saveForm16(pool, { businessId: B, ownerId: OWNER, taxYear: 2026, id, f, readByAssistant: false, file: null });
  const first = await save(f16);
  const corrected = { ...f16, grossSalary: R(820000), taxableSalary: R(745000), tds: R(42000) };
  const twice = await save(corrected);
  assert.equal(twice.ok, false);
  assert.match(twice.problem, /already saved\. If this is a corrected certificate, press Change/);
  assert.equal((await save({ ...f16, employerTan: null, employerName: "ACME SOFTWARE PRIVATE LIMITED", tds: R(1) })).ok, false, "the same employer by name, no TAN");
  assert.equal((await save({ ...f16, periodFrom: "2026-10-01", periodTo: "2027-03-31" })).ok, true, "the same employer later in the year (rejoined) is allowed");
  assert.equal((await save(corrected, first.id)).ok, true);
  const rows = await data.loadForm16s(pool, B, OWNER, 2026);
  assert.equal(rows.find((r) => r.id === first.id).taxableSalary, R(745000));
  // 24 Dec 2026 (review D35-01): Form 16 history is in the owner's private history, not the shared one.
  const [hist] = await pool.query("SELECT action, details_json FROM acct_personal_history WHERE legal_business_id = ? AND subject_type = 'PERSONAL_FORM16' AND subject_id = ? ORDER BY id", [B, first.id]);
  assert.deepEqual(hist.map((h) => h.action), ["FORM16_SAVED", "FORM16_CHANGED"]);
  const change = typeof hist[1].details_json === "string" ? JSON.parse(hist[1].details_json) : hist[1].details_json;
  assert.equal(change.before.taxable, "725000.00", "the original figures are kept");
  assert.equal(change.after.taxable, "745000.00");
});

test("D34/D33-06: a plan paid in two parts, one checked and one cancelled, shows the amounts and plans the rest once", { skip: !enabled }, async () => {
  const sched = await import("../src/lib/scheduled-payments.ts");
  const supplierPay = await import("../src/lib/supplier-pay-create.ts");
  const plan = await sched.createSchedule(pool, owner, { kind: "SUPPLIER", targetId: SUP, divisionId: DIV, opKey: `form-${randomUUID()}`, today: TODAY,
    input: { amount: R(1000), dueDate: later(3), source: "BUSINESS_BANK", method: "UPI", bankAccountId: BANK, cashAccountId: null, note: "" } });
  assert.equal(plan.ok, true, plan.problem);
  const version = Number((await pool.query("SELECT version FROM acct_scheduled_payments WHERE id = ?", [plan.id]))[0][0].version);
  const f = new FormData();
  for (const [k, v] of Object.entries({ submit_token: randomUUID(), supplier_id: String(SUP), amount: "1000", payment_date: TODAY, payment_method: "UPI",
    payment_source: "BUSINESS_BANK", source_bank_account_id: String(BANK), scheduled_id: String(plan.id), scheduled_version: String(version) })) f.set(k, v);
  const url = await supplierPay.paySupplierCore(owner, f, { activeDivisionId: DIV }).then(() => "", (e) => (e instanceof supplierPay.SupplierPayOutcome ? e.url : `threw ${e.message}`));
  assert.match(url, /result=created/, url);
  const [parts] = await pool.query("SELECT id, amount FROM acct_purchase_payments WHERE legal_business_id = ? ORDER BY amount DESC", [B]);
  assert.deepEqual(parts.map((x) => String(x.amount)), ["600.00", "400.00"], "spread over the two bills");
  await pool.query("UPDATE acct_purchase_payments SET status = 'VERIFIED' WHERE id = ?", [parts[0].id]);
  await pool.query("UPDATE acct_purchase_payments SET status = 'VOID' WHERE id = ?", [parts[1].id]);
  const due = (await sched.loadSchedules(pool, owner, "due", ["SUPPLIER"])).find((r) => r.id === plan.id);
  assert.ok(due, "a partly covered plan is listed under To pay");
  assert.equal(due.paymentState, "PARTLY", "never shown as fully checked");
  assert.equal(due.settled, R(600));
  assert.equal(due.awaiting, 0n);
  assert.equal(due.outstanding, R(400));
  const v = due.version;
  const both = await Promise.all([1, 2].map(() => sched.planRemainder(pool, owner, { id: plan.id, version: v, dueDate: later(5), today: TODAY, opKey: `form-${randomUUID()}` })));
  assert.deepEqual(both.map((x) => x.ok).sort(), [false, true], "two presses at once plan the rest once");
  const rest = both.find((x) => x.ok);
  const [[restRow]] = await pool.query("SELECT amount, status, remainder_of FROM acct_scheduled_payments WHERE id = ?", [rest.id]);
  assert.equal(String(restRow.amount), "400.00", "only the part not covered");
  assert.equal(Number(restRow.remainder_of), plan.id);
  assert.equal(restRow.status, "SCHEDULED");
  const again = await sched.planRemainder(pool, owner, { id: plan.id, version: v, dueDate: later(5), today: TODAY, opKey: `form-${randomUUID()}` });
  assert.equal(again.ok, false);
  assert.ok((await sched.loadSchedules(pool, owner, "done", ["SUPPLIER"])).some((r) => r.id === plan.id && r.remainderPlanned), "the original moves to done once its rest is planned");
});

test("D34-01: the AI setting fails closed: an unknown provider, plain http to another machine, or no key turns the assistant off", { skip: !enabled }, async () => {
  const cfg = (env) => execFileSync(process.execPath, ["--import", "tsx", "-e",
    "import('./src/lib/ai/llm.ts').then(async (m) => { const t = await m.aiTurn({ job: 'ask', messages: [{ role: 'user', content: 'x' }], maxTokens: 10, timeoutMs: 1000 }); console.log(JSON.stringify({ provider: m.aiProvider(), ready: m.aiReady(), words: m.aiNotReadyWords(), sent: t.ok })); })"],
    { env: { ...process.env, ANTHROPIC_API_KEY: "synthetic-only", OLLAMA_KEY: "", ...env }, cwd: process.cwd() }).toString().trim().split("\n").pop();
  const typo = JSON.parse(cfg({ AI_PROVIDER: "ollamaa" }));
  assert.equal(typo.provider, "invalid");
  assert.equal(typo.ready, false);
  assert.equal(typo.sent, false, "nothing sent to Claude or anywhere");
  assert.match(typo.words, /"ollamaa", which is not known/);
  assert.match(JSON.parse(cfg({ AI_PROVIDER: "ollama", OLLAMA_URL: "http://203.0.113.5:11434", OLLAMA_KEY: "k" })).words, /must use https/);
  assert.match(JSON.parse(cfg({ AI_PROVIDER: "ollama", OLLAMA_URL: "https://ai.example.test" })).words, /OLLAMA_KEY is missing/);
  assert.equal(JSON.parse(cfg({ AI_PROVIDER: "ollama", OLLAMA_URL: "http://127.0.0.1:11434" })).ready, true, "the same machine may use http without a key");
  assert.equal(JSON.parse(cfg({ AI_PROVIDER: "", ANTHROPIC_API_KEY: "synthetic-only" })).provider, "claude", "not set: Claude, as before");
});

test("D34-02: an answer that is not JSON, has no message, is cut off or empty is a failure, and the work stays open", { skip: !enabled }, async () => {
  const { aiTurn } = await import("../src/lib/ai/llm.ts");
  const { askAssistant } = await import("../src/lib/ai/assistant.ts");
  const turn = () => aiTurn({ job: "ask", messages: [{ role: "user", content: "x" }], maxTokens: 50, timeoutMs: 5000 });
  ai = ["<html>proxy error</html>"]; assert.equal((await turn()).ok, false);
  ai = [{ done: true }]; assert.equal((await turn()).ok, false);
  ai = [{ done: true, done_reason: "length", message: { role: "assistant", content: "Your amount is" } }]; const cut = await turn();
  assert.equal(cut.ok, false); assert.match(cut.reason, /cut off/);
  ai = [{ done: true, message: { role: "assistant", content: "  " } }]; assert.match((await turn()).reason, /empty/);
  ai = [{ done: false, message: { role: "assistant", content: "partial" } }]; assert.equal((await turn()).ok, false);
  ai = [{ done: true, message: { role: "assistant", content: "Sales are ₹0." } }]; assert.equal((await turn()).ok, true, "a complete answer still works");
  ai = [{ done: true }];
  await assert.rejects(askAssistant(pool, { businessId: B, shop: "S", today: TODAY, question: "x", history: [], canSee: () => true, throwOnFailure: true }), /could not be reached .*could not be read/,
    "a staff message stays open to be tried again");
});

test("D34-03: each Form 16 file is checked: an unreadable one is named, a non-PDF refused, too much text refused, missing figures named", { skip: !enabled }, async () => {
  const { readForm16Pdf } = await import("../src/lib/ai/form16-reader.ts");
  const partB = await pdf(["FORM NO. 16 PART B", "Gross Salary 800000", "Standard deduction 75000", "Income chargeable under the head Salaries 725000", "Employer Acme Software Pvt Ltd", "Period 01-Apr-2026 to 30-Sep-2026", "TAN HYDA12345B", "x".repeat(150)]);
  const scan = await PDFDocument.create();
  scan.addPage(); // a page with no text, as a scan has
  const blank = Buffer.from(await scan.save());
  ai = [];
  const oneScan = await readForm16Pdf([blank, partB]);
  assert.equal(oneScan.ok, false);
  assert.match(oneScan.problem, /File 1 of 2 has no readable text/);
  const notPdf = await readForm16Pdf([Buffer.from("hello"), partB]);
  assert.equal(notPdf.ok, false);
  assert.match(notPdf.problem, /File 1 of 2 could not be opened as a PDF/);
  const huge = await pdf(Array.from({ length: 40 }, () => "y".repeat(100)));
  const many = await readForm16Pdf(Array.from({ length: 20 }, () => huge));
  assert.equal(many.ok, false);
  assert.match(many.problem, /more text than a Form 16/, "refused, never cut");
  ai = [{ done: true, message: { role: "assistant", content: JSON.stringify({ employerName: "Acme Software Pvt Ltd", employerTan: "HYDA12345B", periodFrom: "2026-04-01", periodTo: "2026-09-30", grossSalary: 800000, exemptions: 0, standardDeduction: 75000, otherDeductions: 0, taxableSalary: 725000, tds: null }) } }];
  const read = await readForm16Pdf([partB]);
  assert.equal(read.ok, true, read.problem);
  assert.deepEqual(read.missing, ["tax deducted (Part A)"], "the owner is told Part A's figure was not found");
});

test("D34/D33-01: a person presses Close while a reply is being sent: that reply goes once, the rest never", { skip: !enabled }, async () => {
  const bot = await import("../src/lib/bot/handle.ts");
  const id = `wamid.d34.${B}.mid`;
  await pool.query("INSERT INTO acct_whatsapp_inbox (provider_message_id, legal_business_id, from_phone, status, attempts, claimed_at) VALUES (?, ?, '919800000009', 'RECEIVED', 1, NOW())", [id, B]);
  sent = [];
  onSend = async () => { onSend = null; await pool.query("UPDATE acct_whatsapp_inbox SET status = 'CLOSED' WHERE provider_message_id = ?", [id]); };
  await bot.handleIncoming(B, { from: "919800000009", text: "hi", id, name: "Sita", attempt: 1 });
  const states = (await pool.query("SELECT send_status FROM acct_bot_messages WHERE legal_business_id = ? AND reply_to = ? ORDER BY id", [B, id]))[0].map((r) => r.send_status);
  assert.equal(sent.length, 1, "the reply already on its way goes once");
  assert.equal(states[0], "SENT");
  assert.ok(states.length > 1 && states.slice(1).every((x) => x === "STOPPED"), states.join());
});
