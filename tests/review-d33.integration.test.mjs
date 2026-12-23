// Author: Ravi Shanker Vidapalapati
// Created (23 Dec 2026, review D33): the review's findings through the real routines on a real test database.
// D33-05: the uploaded-files backup (otherOwnersFiles + filesBackupArgs + a real tar) leaves out another owner's
// Form 16 PDF. D33-01: the customer chatbot (handleIncoming) sends nothing once the message was closed, or for an older
// attempt. D33-03/04 through ownerTax and saveForm16. D33-06/07: Due to pay shows a supplier payment waiting for its
// check, puts back a plan whose payment is gone (reopenSchedule), shows what is owed now, and a payment form opened
// before the plan changed settles nothing.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

process.env.WHATSAPP_ACCESS_TOKEN ??= "synthetic-token";
process.env.WHATSAPP_PHONE_NUMBER_ID ??= "synthetic-sender";
const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 960000 + Math.floor(Math.random() * 4000) * 2;
const OWNER = B, OTHER = B + 1, DIV = B, BANK = B, SUP = B, BILL = B;
const owner = { id: 1, legal_business_id: B, role: "GROUP_OWNER" }; // user 1 exists in the test database (history rows need a real user)
const TODAY = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const later = (d) => { const t = new Date(`${TODAY}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
const R = (r) => BigInt(Math.round(r * 100));
let pool, sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url).includes("graph.facebook.com")) return realFetch(url, init);
  sent.push(JSON.parse(init.body).text?.body ?? "");
  return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${sent.length}` }] }), { status: 200 });
};

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [B, `D33 ${B}`]);
  // Review D34 (23 Dec 2026): Form 16 saves keep a history line by the owner, so the owners are real app users here.
  for (const uid of [OWNER, OTHER]) await pool.query("INSERT INTO acct_app_users (id, full_name, email, password_hash, status) VALUES (?, ?, ?, 'x', 'ACTIVE')", [uid, `Owner ${uid}`, `d33-${uid}@t.test`]);
  await pool.query("INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value) VALUES (?, 'bot_enabled', '1'), (?, 'bot_welcome_on', '1'), (?, 'bot_shop_details', 'Open 10am to 9pm')", [B, B, B]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name) VALUES (?, ?, 'DA', 'Division A')", [DIV, B]);
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status)
     VALUES (?, ?, 'BUSINESS', 'Ours', 'Us', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE')`, [BANK, B, `fp-d33-${B}`]);
  await pool.query("INSERT INTO acct_suppliers (id, legal_business_id, supplier_code, supplier_name, created_by) VALUES (?, ?, ?, 'Silk supplier', 1)", [SUP, B, `SS${B}`]);
  await pool.query(`INSERT INTO acct_purchase_headers (id, legal_business_id, division_id, purchase_no, supplier_id, invoice_date, receiving_location_id, status, created_by)
    VALUES (?, ?, ?, ?, ?, '2026-12-01', 1, 'POSTED', 1)`, [BILL, B, DIV, `PB${B}`, SUP]);
  await pool.query("INSERT INTO acct_purchase_lines (legal_business_id, division_id, purchase_id, line_no, variant_id, quantity, unit_cost, line_amount) VALUES (?, ?, ?, 1, 1, 1, 1000, 1000)", [B, DIV, BILL]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => {
  globalThis.fetch = realFetch;
  if (!enabled) return;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of ["acct_personal_form16", "acct_scheduled_payments", "acct_operation_keys", "acct_expense_payments", "acct_expenses", "acct_document_sequences",
    "acct_purchase_payments", "acct_purchase_lines", "acct_purchase_headers", "acct_suppliers", "acct_bank_accounts", "acct_divisions", "acct_audit_events",
    "acct_bot_messages", "acct_bot_conversations", "acct_whatsapp_inbox", "acct_business_settings"])
    await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [B]);
  await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [B]);
  await pool.query("DELETE FROM acct_app_users WHERE id IN (?, ?)", [OWNER, OTHER]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  await pool.end();
  (await import("../src/lib/db.ts")).db.end?.();
});

const f16 = { employerName: "Acme Software Pvt Ltd", employerTan: "HYDA12345B", periodFrom: "2026-04-01", periodTo: "2026-09-30",
  grossSalary: R(900000), exemptions: R(50000), standardDeduction: R(75000), otherDeductions: 0n, taxableSalary: R(775000), tds: R(40000) };

test("D33-05: the files backup leaves out another owner's Form 16 PDF and keeps the taker's own and the company's papers", { skip: !enabled }, async () => {
  const { otherOwnersFiles, filesBackupArgs } = await import("../src/lib/backup-private-files.ts");
  const root = mkdtempSync(path.join(tmpdir(), "d33-")), priv = path.join(root, "private_uploads");
  mkdirSync(priv);
  const mine = `${randomUUID()}.pdf`, theirs = `${randomUUID()}.pdf`, company = `${randomUUID()}.pdf`, theirsRemoved = `${randomUUID()}.pdf`;
  for (const k of [mine, theirs, company, theirsRemoved]) writeFileSync(path.join(priv, k), "%PDF-1.4 test");
  await pool.query(`INSERT INTO acct_personal_form16 (legal_business_id, owner_user_id, tax_year, employer_name, gross_salary, taxable_salary, tds, file_key, status)
    VALUES (?, ?, 2026, 'Mine', 1, 1, 0, ?, 'ACTIVE'), (?, ?, 2026, 'Theirs', 1, 1, 0, ?, 'ACTIVE'), (?, ?, 2026, 'Theirs old', 1, 1, 0, ?, 'REMOVED')`,
    [B, OWNER, mine, B, OTHER, theirs, B, OTHER, theirsRemoved]);
  const leaveOut = await otherOwnersFiles(pool, B, OWNER);
  assert.deepEqual(leaveOut.sort(), [theirs, theirsRemoved].sort(), "another owner's files, removed ones too; never the taker's");
  const { args, listFile } = await filesBackupArgs([priv], priv, leaveOut);
  const tar = spawnSync("tar", args, { encoding: "buffer" });
  assert.equal(tar.status, 0, String(tar.stderr));
  const names = spawnSync("tar", ["-tzf", "-"], { input: tar.stdout, encoding: "utf8" }).stdout.split("\n").filter(Boolean);
  assert.ok(names.includes(`private_uploads/${mine}`), "the taker's own Form 16 is in it");
  assert.ok(names.includes(`private_uploads/${company}`), "the company's other papers are in it");
  assert.ok(!names.includes(`private_uploads/${theirs}`) && !names.includes(`private_uploads/${theirsRemoved}`), "another owner's Form 16 is not");
  assert.deepEqual(await otherOwnersFiles(pool, B, OTHER), [mine], "the other owner's backup leaves out the first owner's");
  rmSync(root, { recursive: true, force: true });
  if (listFile) rmSync(listFile, { force: true });
});

test("D33-01: once a person closed the customer's message, the chatbot sends nothing for it; an older attempt sends nothing", { skip: !enabled }, async () => {
  const bot = await import("../src/lib/bot/handle.ts");
  const ins = (id, status, attempts) => pool.query(
    "INSERT INTO acct_whatsapp_inbox (provider_message_id, legal_business_id, from_phone, status, attempts, claimed_at) VALUES (?, ?, '919800000001', ?, ?, NOW())", [id, B, status, attempts]);
  const states = async (id) => (await pool.query("SELECT send_status FROM acct_bot_messages WHERE legal_business_id = ? AND reply_to = ? ORDER BY id", [B, id]))[0].map((r) => r.send_status);
  // Open, this attempt: replies go.
  const open = `wamid.d33.${B}.open`;
  await ins(open, "RECEIVED", 1);
  sent = [];
  await bot.handleIncoming(B, { from: "919800000001", text: "hi", id: open, name: "Padma", attempt: 1 });
  assert.ok(sent.length > 0);
  assert.ok((await states(open)).every((x) => x === "SENT"));
  // Closed by a person while the attempt was still working: nothing goes, the replies say why.
  const closed = `wamid.d33.${B}.closed`;
  await ins(closed, "CLOSED", 1);
  sent = [];
  await bot.handleIncoming(B, { from: "919800000002", text: "hi", id: closed, name: "Ravi", attempt: 1 });
  assert.equal(sent.length, 0, "nothing sent after Close");
  const st = await states(closed);
  assert.ok(st.length > 0 && st.every((x) => x === "STOPPED"), st.join());
  // A newer attempt owns the message: the older attempt sends nothing and leaves the replies for the newer one.
  const newer = `wamid.d33.${B}.newer`;
  await ins(newer, "RECEIVED", 2);
  sent = [];
  await bot.handleIncoming(B, { from: "919800000003", text: "hi", id: newer, name: "Lakshmi", attempt: 1 });
  assert.equal(sent.length, 0, "the older attempt sent nothing");
  assert.ok((await states(newer)).every((x) => x === "WAITING"), "left for the newer attempt");
  await bot.handleIncoming(B, { from: "919800000003", text: "hi", id: newer, name: "Lakshmi", attempt: 2 });
  assert.ok(sent.length > 0, "the newer attempt sends them");
  assert.ok((await states(newer)).every((x) => x === "SENT"));
});

test("D33-02/03/04: two Form 16s, professional tax, and a TDS difference, through saving and the owner's tax", { skip: !enabled }, async () => {
  const data = await import("../src/lib/my-money-business-data.ts");
  await pool.query("DELETE FROM acct_personal_form16 WHERE legal_business_id = ?", [B]);
  const save = (f) => data.saveForm16(pool, { businessId: B, ownerId: OWNER, taxYear: 2026, id: null, f, readByAssistant: false, file: null });
  const a = { ...f16, otherDeductions: R(2500), taxableSalary: R(772500) };
  const b = { ...f16, employerName: "Second Ltd", employerTan: "MUMB54321C", periodFrom: "2026-10-01", periodTo: "2027-03-31", grossSalary: R(800000), exemptions: 0n, taxableSalary: R(725000), tds: R(30000) };
  assert.equal((await save(a)).ok, true, "a certificate with professional tax is saved");
  assert.equal((await save(b)).ok, true);
  const rows = await data.loadForm16s(pool, B, OWNER, 2026);
  assert.equal(rows.find((r) => r.employerName === a.employerName).otherDeductions, R(2500), "the new box is kept");
  const biz = { projectedShare: 0n, otherIncome: 0n };
  await pool.query("INSERT INTO acct_tax_statement_lines (legal_business_id, tax_year, line_kind, party_name, tan, amount_paid, tax_amount, read_at) VALUES (?, 2026, 'TDS', 'Acme', 'HYDA12345B', 900000, 50000, NOW())", [B]);
  const t = await data.ownerTax(B, 2026, TODAY, biz, rows);
  assert.equal(t.salaryDetail.income, R(850000 + 800000));
  assert.equal(t.salaryDetail.standardDeduction, R(75000), "one standard deduction for the year");
  assert.equal(t.salary, R(1650000 - 75000), "new regime: professional tax not deducted");
  const acme = t.tdsChecks.find((c) => c.tan === "HYDA12345B");
  assert.equal(acme.counted, R(50000));
  assert.match(acme.note, /difference of ₹10,000/);
  assert.match(t.tdsChecks.find((c) => c.tan === "MUMB54321C").note, /Not in your tax statement yet/);
  assert.equal(t.paid.salaryTds, R(50000 + 30000));
  assert.equal(t.paid.businessTds, 0n, "the employer's line is not counted again as other TDS");
  await pool.query("DELETE FROM acct_tax_statement_lines WHERE legal_business_id = ?", [B]);
});

test("D33-06/07: a supplier plan waits for the check; a plan whose payment is gone comes back; stale forms settle nothing", { skip: !enabled }, async () => {
  const sched = await import("../src/lib/scheduled-payments.ts");
  const supplierPay = await import("../src/lib/supplier-pay-create.ts");
  const plan = (rupees) => sched.createSchedule(pool, owner, { kind: "SUPPLIER", targetId: SUP, divisionId: DIV, opKey: `form-${randomUUID()}`, today: TODAY,
    input: { amount: BigInt(rupees) * 100n, dueDate: later(4), source: "BUSINESS_BANK", method: "UPI", bankAccountId: BANK, cashAccountId: null, note: "" } });
  const row = async (id) => (await pool.query("SELECT status, version, paid_record_no FROM acct_scheduled_payments WHERE id = ?", [id]))[0][0];
  const pay = (id, rupees, version) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ submit_token: randomUUID(), supplier_id: String(SUP), amount: String(rupees), payment_date: TODAY, payment_method: "UPI",
      payment_source: "BUSINESS_BANK", source_bank_account_id: String(BANK), scheduled_id: String(id), scheduled_version: String(version) })) f.set(k, v);
    return supplierPay.paySupplierCore(owner, f, { activeDivisionId: DIV }).then(() => "", (e) => (e instanceof supplierPay.SupplierPayOutcome ? e.url : `threw ${e.message}`));
  };
  const one = async (id) => (await sched.loadSchedules(pool, owner, "due", ["SUPPLIER"], id))[0];

  // D33-07: a form opened before the plan was changed settles nothing.
  const a = await plan(400);
  assert.equal(a.ok, true, a.problem);
  const v1 = Number((await row(a.id)).version);
  const input = { amount: 30000n, dueDate: later(6), source: "BUSINESS_BANK", method: "UPI", bankAccountId: BANK, cashAccountId: null, note: "" };
  assert.deepEqual(await sched.changeSchedule(pool, owner, { id: a.id, version: v1, input, today: TODAY }), { ok: true });
  const stale = await pay(a.id, 300, v1);
  assert.match(stale, /result=schedule/, stale);
  assert.match(decodeURIComponent(stale), /changed after this screen was opened/);
  assert.equal((await row(a.id)).status, "SCHEDULED");

  // D33-06: what is owed now is shown when part was paid another way (₹1,000 bill; ₹300 planned).
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query(`INSERT INTO acct_purchase_payments (legal_business_id, division_id, purchase_id, payment_no, payment_date, amount, payment_method, payment_source, status, created_by)
    VALUES (?, ?, ?, ?, ?, 800, 'UPI', 'BUSINESS_BANK', 'VERIFIED', 1)`, [B, DIV, BILL, `OTHER-${B}`, TODAY]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  assert.equal((await one(a.id)).owedNow, R(200), "₹200 owed now, less than the ₹300 plan");
  await pool.query("DELETE FROM acct_purchase_payments WHERE legal_business_id = ? AND payment_no = ?", [B, `OTHER-${B}`]);

  // D33-06: paid with the current form: "waiting for check" until the payment is checked.
  const v2 = Number((await row(a.id)).version);
  assert.match(await pay(a.id, 300, v2), /result=created/);
  const paid = await row(a.id);
  assert.equal(paid.status, "PAID");
  const done = (await sched.loadSchedules(pool, owner, "done", ["SUPPLIER"])).find((r) => r.id === a.id);
  assert.equal(done.paymentState, "WAITING_CHECK");
  await pool.query("UPDATE acct_purchase_payments SET status = 'VERIFIED' WHERE legal_business_id = ? AND batch_no = ?", [B, paid.paid_record_no]);
  assert.equal((await sched.loadSchedules(pool, owner, "done", ["SUPPLIER"])).find((r) => r.id === a.id).paymentState, "CHECKED");

  // A plan with its payment still recorded is never put back.
  const v3 = Number((await row(a.id)).version);
  const refused = await sched.reopenSchedule(pool, owner, { id: a.id, version: v3 });
  assert.equal(refused.ok, false);
  assert.match(refused.problem, /still recorded/);

  // D33-06: the payment is voided (a correction): the plan shows again under To pay and can be put back.
  await pool.query("UPDATE acct_purchase_payments SET status = 'VOID' WHERE legal_business_id = ? AND batch_no = ?", [B, paid.paid_record_no]);
  const due = (await sched.loadSchedules(pool, owner, "due", ["SUPPLIER"])).find((r) => r.id === a.id);
  assert.equal(due.paymentState, "GONE");
  assert.equal((await sched.loadSchedules(pool, owner, "done", ["SUPPLIER"])).some((r) => r.id === a.id), false, "no longer shown as paid");
  assert.equal((await sched.reopenSchedule(pool, owner, { id: a.id, version: v3 - 1 })).ok, false, "an old screen cannot put it back");
  assert.deepEqual(await sched.reopenSchedule(pool, owner, { id: a.id, version: v3 }), { ok: true });
  const back = await row(a.id);
  assert.equal(back.status, "SCHEDULED");
  assert.equal(back.paid_record_no, null);
  const [hist] = await pool.query("SELECT action FROM acct_audit_events WHERE legal_business_id = ? AND subject_type = 'SCHEDULED_PAYMENT' AND subject_id = ? ORDER BY id", [B, a.id]);
  assert.deepEqual(hist.map((h) => h.action), ["SCHEDULED_PAYMENT_CREATED", "SCHEDULED_PAYMENT_CHANGED", "SCHEDULED_PAYMENT_PAID", "SCHEDULED_PAYMENT_REOPENED"]);
  // It can be paid again, once.
  assert.match(await pay(a.id, 300, Number(back.version)), /result=created/);
});
