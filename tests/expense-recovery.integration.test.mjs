// Author: Ravi Shanker Vidapalapati
// Created (17 Dec 2026, tracker 1.70, review D18 "expense recovery can confirm the wrong saved expense"): database
// tests of the new-expense form through the real routines (createExpenseCore, checkExpenseReference, sendForApproval)
// on a real MySQL/MariaDB test database. Each test was run on the previous version (f62b85a) and the ones marked
// "regression" failed there (2, 5, 6, 7, 8); they pass now. 1, 3 and 4 passed before too and guard what already worked.
//
//   DB_HOST=127.0.0.1 DB_PORT=3306 DB_USERNAME=... DB_PASSWORD=... DB_DATABASE=acct_ci_test \
//   NODE_PATH=tests/stubs node --import tsx --test tests/expense-recovery.integration.test.mjs

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 960000 + Math.floor(Math.random() * 4000) * 2;
const DIV = P, DIV2 = P + 1, BANK = P, CASH = P;
const owner = { id: 1, legal_business_id: P, role: "GROUP_OWNER" };
let pool, appDb, core, rec, sendForApproval, ops;

async function cleanup() {
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of ["acct_operation_keys", "acct_approval_requests", "acct_expense_payments", "acct_expenses", "acct_document_sequences",
    "acct_cash_closings", "acct_cash_accounts", "acct_bank_accounts", "acct_divisions", "acct_audit_events"]) {
    await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [P]);
  }
  await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [P]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  appDb = (await import("../src/lib/db.ts")).db;
  core = await import("../src/lib/expense-create.ts");
  rec = await import("../src/lib/expense-recovery.ts").catch(() => null); // not in the previous version (before/after runs)
  ({ sendForApproval } = await import("../src/lib/approval-request-create.ts"));
  ops = await import("../src/lib/operation-keys.ts");
  await cleanup();
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [P, `Expense recovery ${P}`]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name) VALUES (?, ?, 'ER', 'Division A'), (?, ?, 'ES', 'Division B')", [DIV, P, DIV2, P]);
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, can_send)
     VALUES (?, ?, 'BUSINESS', 'Ours', 'Us', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE', 1)`, [BANK, P, `fp-er-${P}`]);
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status)
                    VALUES (?, ?, ?, 'Counter', 'SHOP_CASH', 'Staff', 1, 1, 'ACTIVE')`, [CASH, P, `E${P}`]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) { await cleanup(); await pool.end(); appDb.end?.(); } });

/** A filled new-expense form (division level, confirmed, unpaid unless told). */
function form(x = {}) {
  const f = new FormData();
  const v = { submit_token: randomUUID(), amount: "700", expense_date: "2026-12-10", category: "TRANSPORT", description: `Auto ${randomUUID().slice(0, 8)}`,
    payee_name: "Ravi Autos", allocation_level: "DIVISION", division_id: String(DIV), mode: "CONFIRMED", ...x };
  for (const [k, val] of Object.entries(v)) f.set(k, val);
  return f;
}
const paidByBank = (x = {}) => form({ initial_payment_source: "BUSINESS_BANK", initial_payment_account: `BANK:${BANK}`, initial_payment_method: "UPI",
  initial_paid_amount: "700", initial_payment_date: "2026-12-10", initial_payment_reference: "UPI-1", ...x });
const save = (f) => core.createExpenseCore(owner, f, { activeDivisionId: DIV }).then(() => "", (e) => (e instanceof core.ExpenseOutcome ? e.url : `threw ${e.message}`));
const result = (url) => new URL(url, "http://x").searchParams;
const rows = async (desc) => (await pool.query("SELECT id, status, amount FROM acct_expenses WHERE legal_business_id = ? AND description = ?", [P, desc]))[0];
const pays = async (expenseId) => (await pool.query("SELECT id, status, amount FROM acct_expense_payments WHERE legal_business_id = ? AND expense_id = ?", [P, expenseId]))[0];

/** The app's database connection, made to lose the commit's reply: "after" commits then reports a lost connection;
 *  "before" fails without committing; "dark" also makes every later connection fail. */
async function withLostReply(mode, work) {
  const real = appDb.getConnection.bind(appDb);
  let calls = 0;
  appDb.getConnection = async () => {
    calls += 1;
    if (mode === "dark" && calls > 1) throw Object.assign(new Error("database unreachable"), { code: "ECONNREFUSED" });
    const c = await real();
    if (calls > 1) return c; // the lookup after the error uses a sound connection
    return new Proxy(c, { get(t, k) {
      if (k === "commit") return async () => { if (mode !== "before") await t.commit(); throw Object.assign(new Error("Connection lost: The server closed the connection."), { code: "PROTOCOL_CONNECTION_LOST" }); };
      const v = t[k]; return typeof v === "function" ? v.bind(t) : v;
    } });
  };
  try { return await work(); } finally { appDb.getConnection = real; }
}

test("D18: the same form sent twice is saved once, and the repeat is checked in full (same -> saved with its number)", { skip: !enabled }, async () => {
  const f = paidByBank();
  const a = result(await save(f));
  assert.equal(a.get("result"), "created");
  const b = result(await save(f));
  assert.equal(b.get("result"), "created", "an identical repeat is the same expense");
  assert.equal(b.get("id"), a.get("id"));
  assert.equal((await rows(f.get("description"))).length, 1, "one expense");
  assert.equal((await pays(Number(a.get("id")))).length, 1, "one payment");
});

test("D18 regression: a repeat is compared with what was saved: draft vs confirmed, payee, description, place, cancelled payment", { skip: !enabled }, async () => {
  const f = paidByBank();
  const id = Number(result(await save(f)).get("id"));
  const expect = async (change, undo, words) => {
    await pool.query(change[0], change[1]);
    const r = result(await save(f));
    assert.equal(r.get("result"), "needs-check", `${words}: ${r.toString()}`);
    assert.match(r.get("why") ?? "", words);
    assert.ok(r.get("ref"), "the reference stays for Check previous submission");
    await pool.query(undo[0], undo[1]);
  };
  await expect(["UPDATE acct_expenses SET status = 'DRAFT' WHERE id = ?", [id]], ["UPDATE acct_expenses SET status = 'CONFIRMED' WHERE id = ?", [id]], /draft, not confirmed/);
  await expect(["UPDATE acct_expenses SET payee_name = 'Someone else' WHERE id = ?", [id]], ["UPDATE acct_expenses SET payee_name = 'Ravi Autos' WHERE id = ?", [id]], /different payee/);
  await expect(["UPDATE acct_expenses SET description = CONCAT(description, ' x') WHERE id = ?", [id]], ["UPDATE acct_expenses SET description = ? WHERE id = ?", [f.get("description"), id]], /different description/);
  await expect(["UPDATE acct_expenses SET division_id = ? WHERE id = ?", [DIV2, id]], ["UPDATE acct_expenses SET division_id = ? WHERE id = ?", [DIV, id]], /different division or branch/);
  await expect(["UPDATE acct_expense_payments SET status = 'VOID' WHERE expense_id = ?", [id]], ["UPDATE acct_expense_payments SET status = 'RECORDED' WHERE expense_id = ?", [id]], /payment .* was cancelled/);
  await expect(["UPDATE acct_expense_payments SET bank_account_id = NULL, payment_source = 'OWNER_PERSONAL' WHERE expense_id = ?", [id]], ["UPDATE acct_expense_payments SET bank_account_id = ?, payment_source = 'BUSINESS_BANK' WHERE expense_id = ?", [BANK, id]], /source of money/);
  await expect(["UPDATE acct_expense_payments SET payment_method = 'CARD' WHERE expense_id = ?", [id]], ["UPDATE acct_expense_payments SET payment_method = 'UPI' WHERE expense_id = ?", [id]], /different way/);
  await expect(["UPDATE acct_expense_payments SET amount = 600 WHERE expense_id = ?", [id]], ["UPDATE acct_expense_payments SET amount = 700 WHERE expense_id = ?", [id]], /different amount/);
  await expect(["UPDATE acct_expense_payments SET payment_reference = 'UPI-2' WHERE expense_id = ?", [id]], ["UPDATE acct_expense_payments SET payment_reference = 'UPI-1' WHERE expense_id = ?", [id]], /payment reference/);
  // The original payment deleted (gone, not cancelled): a later payment would not stand in for it.
  assert.equal((await rows(f.get("description"))).length, 1, "nothing was saved again");
  assert.equal((await pays(id)).length, 1);
});

test("D18: committed but the reply lost -> checked in full and told 'saved' with the number; never saved twice", { skip: !enabled }, async () => {
  const f = paidByBank();
  const r = result(await withLostReply("after", () => save(f)));
  assert.equal(r.get("result"), "created", r.toString());
  const saved = await rows(f.get("description"));
  assert.equal(saved.length, 1);
  assert.equal(r.get("id"), String(saved[0].id));
  assert.equal((await pays(saved[0].id)).length, 1, "the payment is there once");
  assert.equal(result(await save(f)).get("result"), "created", "sent again: still the one expense");
  assert.equal((await rows(f.get("description"))).length, 1);
});

test("D18: the commit failed -> 'not saved' only after checking; the same form then saves once", { skip: !enabled }, async () => {
  const f = paidByBank();
  const r = result(await withLostReply("before", () => save(f)));
  assert.equal(r.get("result"), "not-saved", r.toString());
  assert.equal((await rows(f.get("description"))).length, 0);
  assert.equal(result(await save(f)).get("result"), "created");
  assert.equal((await rows(f.get("description"))).length, 1);
});

test("D18 regression: the lookup cannot reach the database -> 'unknown' and the reference is kept; Check previous submission answers later", { skip: !enabled }, async () => {
  const f = form();
  const r = result(await withLostReply("dark", () => save(f)));
  assert.equal(r.get("result"), "unknown", r.toString());
  assert.equal(r.get("ref"), f.get("submit_token"), "the reference stays on the screen");
  // Later, by the reference alone (no form): it WAS saved (the commit went through), with its number.
  const c = await rec.checkExpenseReference(appDb, P, ops.formKey(r.get("ref")));
  assert.equal(c.state, "saved", JSON.stringify(c));
  assert.match(String(c.no), /EX/);
  assert.equal(c.id, (await rows(f.get("description")))[0].id);
});

test("D18: Check previous submission by reference: not saved, cancelled, sent for approval, another company", { skip: !enabled }, async () => {
  assert.deepEqual(await rec.checkExpenseReference(appDb, P, ops.formKey(randomUUID())), { state: "not-saved" });
  const f = form();
  const id = Number(result(await save(f)).get("id"));
  await pool.query("UPDATE acct_expenses SET status = 'VOID' WHERE id = ?", [id]);
  const v = await rec.checkExpenseReference(appDb, P, ops.formKey(f.get("submit_token")));
  assert.equal(v.state, "needs-check"); assert.match(v.why, /cancelled/);
  // The same reference read in another company: nothing there (companies are kept apart).
  assert.deepEqual(await rec.checkExpenseReference(appDb, P + 1, ops.formKey(f.get("submit_token"))), { state: "not-saved" });
  const token = randomUUID();
  assert.equal(await sendForApproval({ id: 1, legal_business_id: P, role: "CASHIER" }, { kind: "EXPENSE", amountPaise: 9_000_000n, summary: "big", payload: { a: "1" }, formToken: token }), "sent");
  assert.deepEqual(await rec.checkExpenseReference(appDb, P, ops.formKey(token)), { state: "sent-for-approval" });
});

test("D18 regression: a bank account with the method Cash is refused; nothing saved", { skip: !enabled }, async () => {
  const f = paidByBank({ initial_payment_method: "CASH" });
  assert.equal(result(await save(f)).get("result"), "invalid-payment");
  assert.equal((await rows(f.get("description"))).length, 0);
  // A drawer paid by UPI is refused too (unchanged), and an unknown method.
  assert.equal(result(await save(form({ initial_payment_source: "BUSINESS_CASH", initial_payment_account: `CASH:${CASH}`, initial_payment_method: "UPI", initial_paid_amount: "700", initial_payment_date: "2026-12-10" }))).get("result"), "invalid-payment");
  assert.equal(result(await save(paidByBank({ initial_payment_method: "" }))).get("result"), "invalid-payment");
});

test("D18 regression: sending for approval loses the commit's reply -> 'sent' after checking, one request; failed commit -> 'not-saved'", { skip: !enabled }, async () => {
  const count = async () => Number((await pool.query("SELECT COUNT(*) AS n FROM acct_approval_requests WHERE legal_business_id = ?", [P]))[0][0].n);
  const asker = { id: 1, legal_business_id: P, role: "CASHIER" };
  const req = (formToken, x = {}) => ({ kind: "EXPENSE", amountPaise: 9_000_000n, summary: "lost", payload: { amount: "90000", payee_name: "Big" }, formToken, ...x });
  const n0 = await count();
  const t1 = randomUUID();
  assert.equal(await withLostReply("after", () => sendForApproval(asker, req(t1))), "sent");
  assert.equal(await count(), n0 + 1, "saved once");
  assert.equal(await sendForApproval(asker, req(t1)), "already", "the same form again: nothing twice");
  assert.equal(await sendForApproval(asker, req(t1, { amountPaise: 8_000_000n })), "request-differs", "a different amount under the same form is not 'already'");
  assert.equal(await sendForApproval(asker, req(t1, { payload: { amount: "90000", payee_name: "Other" } })), "request-differs");
  const t2 = randomUUID();
  assert.equal(await withLostReply("before", () => sendForApproval(asker, req(t2))), "not-saved");
  assert.equal(await count(), n0 + 1);
  assert.equal(await sendForApproval(asker, req(t2)), "sent", "then the same form sends once");
  const t3 = randomUUID();
  assert.equal(await withLostReply("dark", () => sendForApproval(asker, req(t3))), "unknown");
});
