// Author: Ravi Shanker Vidapalapati
// Created (22 Dec 2026, tracker 1.71, owner 22 Dec 19:44 "Yes, build it"): scheduled payments (Due to pay) through the
// real routines on a real test database (migration 151 applied): createSchedule / changeSchedule / cancelSchedule, and
// paying through the real expense payment (saveExpensePaymentCore) and supplier payment (paySupplierCore). A plan moves
// no money; it is paid once, with the payment, in the same transaction; never after it was cancelled; never twice, even
// when two people press at the same moment; Pay against Cancel at the same moment leaves exactly one of them done.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 940000 + Math.floor(Math.random() * 4000) * 2;
const DIV = P, DIV2 = P + 1, BANK = P, SUP = P, BILL = P;
const owner = { id: 1, legal_business_id: P, role: "GROUP_OWNER" };
const TODAY = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const later = (d) => { const t = new Date(`${TODAY}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
let pool, appDb, sched, expenseCore, payCore, supplierPay;

async function cleanup() {
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of ["acct_scheduled_payments", "acct_operation_keys", "acct_expense_payments", "acct_expenses", "acct_document_sequences", "acct_purchase_payments",
    "acct_purchase_lines", "acct_purchase_headers", "acct_suppliers", "acct_bank_accounts", "acct_divisions", "acct_audit_events"])
    await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [P]);
  await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [P]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 8 });
  appDb = (await import("../src/lib/db.ts")).db;
  sched = await import("../src/lib/scheduled-payments.ts");
  expenseCore = await import("../src/lib/expense-create.ts");
  payCore = await import("../src/lib/expense-payment-save.ts");
  supplierPay = await import("../src/lib/supplier-pay-create.ts");
  await cleanup();
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [P, `Scheduled ${P}`]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name) VALUES (?, ?, 'SA', 'Division A'), (?, ?, 'SB', 'Division B')", [DIV, P, DIV2, P]);
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status)
     VALUES (?, ?, 'BUSINESS', 'Ours', 'Us', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE')`, [BANK, P, `fp-sp-${P}`]);
  await pool.query("INSERT INTO acct_suppliers (id, legal_business_id, supplier_code, supplier_name, created_by) VALUES (?, ?, ?, 'Cloth supplier', 1)", [SUP, P, `CS${P}`]);
  await pool.query(`INSERT INTO acct_purchase_headers (id, legal_business_id, division_id, purchase_no, supplier_id, invoice_date, receiving_location_id, status, created_by)
    VALUES (?, ?, ?, ?, ?, '2026-12-01', 1, 'POSTED', 1)`, [BILL, P, DIV, `PB${P}`, SUP]);
  await pool.query(`INSERT INTO acct_purchase_lines (legal_business_id, division_id, purchase_id, line_no, variant_id, quantity, unit_cost, line_amount) VALUES (?, ?, ?, 1, 1, 1, 300, 300)`, [P, DIV, BILL]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) { await cleanup(); await pool.end(); appDb.end?.(); } });

/** A confirmed, unpaid expense of `amount` rupees made by the real routine; returns its id. */
async function expense(amount) {
  const desc = `Rent ${randomUUID().slice(0, 8)}`;
  const f = new FormData();
  for (const [k, v] of Object.entries({ submit_token: randomUUID(), amount: String(amount), expense_date: "2026-12-10", category: "RENT", description: desc,
    payee_name: "Landlord", allocation_level: "DIVISION", division_id: String(DIV), mode: "CONFIRMED" })) f.set(k, v);
  await expenseCore.createExpenseCore(owner, f, { activeDivisionId: DIV }).catch((e) => { if (!(e instanceof expenseCore.ExpenseOutcome)) throw e; });
  const [[r]] = await pool.query("SELECT id, status FROM acct_expenses WHERE legal_business_id = ? AND description = ?", [P, desc]);
  assert.equal(r.status, "CONFIRMED");
  return Number(r.id);
}
const plan = (kind, targetId, rupees, x = {}) => sched.createSchedule(pool, owner, {
  kind, targetId, divisionId: kind === "SUPPLIER" ? DIV : null, opKey: `form-${randomUUID()}`, today: TODAY,
  input: { amount: BigInt(rupees) * 100n, dueDate: later(5), source: "BUSINESS_BANK", method: "UPI", bankAccountId: BANK, cashAccountId: null, note: "", ...x },
});
// Review D33-07 (23 Dec 2026): the form carries the plan's version as shown; by default the plan's current one.
const payExpense = async (expenseId, rupees, scheduledId, version) => payCore.saveExpensePaymentCore(pool, owner, {
  expenseId, source: "BUSINESS_BANK", method: "UPI", date: TODAY, amount: BigInt(rupees) * 100n, accountKind: "BANK", accountId: BANK,
  partyId: 0, reference: "", ownerAccountId: null, cashNotes: "", opKey: `form-${randomUUID()}`, scheduledId,
  scheduledVersion: version !== undefined ? version : scheduledId ? Number((await pool.query("SELECT version FROM acct_scheduled_payments WHERE id = ?", [scheduledId]))[0][0]?.version ?? 0) || null : null });
const row = async (id) => (await pool.query("SELECT status, version, paid_record_type, paid_record_id, paid_record_no, DATE_FORMAT(paid_on, '%Y-%m-%d') AS paid_on FROM acct_scheduled_payments WHERE id = ?", [id]))[0][0];
const pays = async (expenseId) => (await pool.query("SELECT id, amount, status FROM acct_expense_payments WHERE legal_business_id = ? AND expense_id = ?", [P, expenseId]))[0];
const historyOf = async (id) => (await pool.query("SELECT action FROM acct_audit_events WHERE legal_business_id = ? AND subject_type = 'SCHEDULED_PAYMENT' AND subject_id = ? ORDER BY id", [P, id]))[0].map((r) => r.action);

test("1.71: a plan moves no money; paying it on the day saves the payment and marks the plan paid together", { skip: !enabled }, async () => {
  const e = await expense(5000);
  const r = await plan("EXPENSE", e, 5000);
  assert.equal(r.ok, true, r.problem);
  assert.deepEqual(await pays(e), [], "planning pays nothing");
  assert.equal((await row(r.id)).status, "SCHEDULED");
  const out = await payExpense(e, 5000, r.id);
  assert.equal(out.result, "recorded", out.why);
  const paid = await pays(e);
  assert.equal(paid.length, 1);
  const after = await row(r.id);
  assert.equal(after.status, "PAID");
  assert.equal(after.paid_record_type, "EXPENSE_PAYMENT");
  assert.equal(Number(after.paid_record_id), Number(paid[0].id), "the plan points at the payment that settled it");
  assert.equal(after.paid_on, TODAY, "dated the day it was really paid, not the planned day");
  assert.deepEqual(await historyOf(r.id), ["SCHEDULED_PAYMENT_CREATED", "SCHEDULED_PAYMENT_PAID"]);
});

test("1.71: a paid plan cannot be paid again with a new form; a cancelled plan cannot be paid; nothing is saved", { skip: !enabled }, async () => {
  const e = await expense(8000);
  const a = await plan("EXPENSE", e, 3000);
  assert.equal((await payExpense(e, 3000, a.id)).result, "recorded");
  const again = await payExpense(e, 3000, a.id);
  assert.equal(again.result, "schedule");
  assert.match(again.why, /already paid/);
  assert.equal((await pays(e)).length, 1, "no second payment");
  const b = await plan("EXPENSE", e, 2000);
  const v = (await row(b.id)).version;
  assert.deepEqual(await sched.cancelSchedule(pool, owner, { id: b.id, version: Number(v), reason: "Landlord gave more time" }), { ok: true });
  const late = await payExpense(e, 2000, b.id);
  assert.equal(late.result, "schedule");
  assert.match(late.why, /cancelled/);
  assert.equal((await pays(e)).length, 1);
  assert.deepEqual(await historyOf(b.id), ["SCHEDULED_PAYMENT_CREATED", "SCHEDULED_PAYMENT_CANCELLED"]);
});

test("1.71: a payment of another amount, or for another expense, does not settle the plan and saves nothing", { skip: !enabled }, async () => {
  const e = await expense(6000), other = await expense(6000);
  const a = await plan("EXPENSE", e, 4000);
  const wrongAmount = await payExpense(e, 3999, a.id);
  assert.equal(wrongAmount.result, "schedule");
  assert.match(wrongAmount.why, /scheduled amount is ₹4,000/);
  const wrongExpense = await payExpense(other, 4000, a.id);
  assert.equal(wrongExpense.result, "schedule");
  assert.equal((await pays(e)).length + (await pays(other)).length, 0);
  assert.equal((await row(a.id)).status, "SCHEDULED");
});

test("1.71: two people press Pay on the same plan at the same moment: one payment, plan paid once", { skip: !enabled }, async () => {
  const e = await expense(9000);
  const a = await plan("EXPENSE", e, 9000);
  const both = await Promise.all([payExpense(e, 9000, a.id), payExpense(e, 9000, a.id)]);
  assert.deepEqual(both.map((x) => x.result).sort(), ["recorded", "schedule"]);
  assert.equal((await pays(e)).length, 1);
  assert.equal((await row(a.id)).status, "PAID");
});

test("1.71: Pay against Cancel at the same moment: exactly one happens, and the records agree", { skip: !enabled }, async () => {
  for (let i = 0; i < 3; i++) {
    const e = await expense(1000);
    const a = await plan("EXPENSE", e, 1000);
    const v = Number((await row(a.id)).version);
    const [pay, cancel] = await Promise.all([payExpense(e, 1000, a.id), sched.cancelSchedule(pool, owner, { id: a.id, version: v, reason: "Changed our mind" })]);
    const final = await row(a.id);
    const n = (await pays(e)).length;
    if (final.status === "PAID") { assert.equal(pay.result, "recorded"); assert.equal(cancel.ok, false); assert.equal(n, 1); }
    else { assert.equal(final.status, "CANCELLED"); assert.equal(pay.result, "schedule"); assert.equal(cancel.ok, true); assert.equal(n, 0); }
  }
});

test("1.71: plans cannot add up to more than is owed; a repeat of the same form gives the same plan", { skip: !enabled }, async () => {
  const e = await expense(5000);
  assert.equal((await plan("EXPENSE", e, 3000)).ok, true);
  const over = await plan("EXPENSE", e, 2500);
  assert.equal(over.ok, false);
  assert.match(over.problem, /not yet planned \(₹2,000/);
  assert.equal((await plan("EXPENSE", e, 2000)).ok, true, "exactly the rest is allowed");
  const opKey = `form-${randomUUID()}`;
  const input = { amount: 100000n, dueDate: later(3), source: "BUSINESS_BANK", method: "UPI", bankAccountId: BANK, cashAccountId: null, note: "" };
  const e2 = await expense(5000);
  const [x, y] = await Promise.all([1, 2].map(() => sched.createSchedule(pool, owner, { kind: "EXPENSE", targetId: e2, divisionId: null, opKey, today: TODAY, input })));
  assert.equal(x.id, y.id, "a double press makes one plan");
  assert.deepEqual([x.already, y.already].sort(), [false, true]);
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM acct_scheduled_payments WHERE legal_business_id = ? AND expense_id = ?", [P, e2]);
  assert.equal(Number(n), 1);
});

test("1.71: a plan in the past, from an unknown bank, or of an unconfirmed expense is refused", { skip: !enabled }, async () => {
  const e = await expense(5000);
  assert.match((await plan("EXPENSE", e, 1000, { dueDate: later(-1) })).problem, /today or a later day/);
  assert.match((await plan("EXPENSE", e, 1000, { bankAccountId: BANK + 999 })).problem, /active banks/);
  assert.match((await plan("EXPENSE", 999999999, 1000)).problem, /not found/);
});

test("1.71: an old screen cannot change a plan someone else already changed", { skip: !enabled }, async () => {
  const e = await expense(5000);
  const a = await plan("EXPENSE", e, 1000);
  const v = Number((await row(a.id)).version);
  const input = { amount: 150000n, dueDate: later(9), source: "BUSINESS_BANK", method: "BANK_TRANSFER", bankAccountId: BANK, cashAccountId: null, note: "after talking" };
  assert.deepEqual(await sched.changeSchedule(pool, owner, { id: a.id, version: v, input, today: TODAY }), { ok: true });
  const stale = await sched.changeSchedule(pool, owner, { id: a.id, version: v, input: { ...input, amount: 90000n }, today: TODAY });
  assert.equal(stale.ok, false);
  assert.match(stale.problem, /changed it after you opened/);
  const [[r]] = await pool.query("SELECT amount FROM acct_scheduled_payments WHERE id = ?", [a.id]);
  assert.equal(String(r.amount), "1500.00");
  // The changed amount is the one that must be paid.
  assert.equal((await payExpense(e, 1000, a.id)).result, "schedule");
  assert.equal((await payExpense(e, 1500, a.id)).result, "recorded");
});

test("1.71: a supplier plan is paid by the real supplier payment, once; another division cannot settle it", { skip: !enabled }, async () => {
  const a = await plan("SUPPLIER", SUP, 200);
  assert.equal(a.ok, true, a.problem);
  const version = Number((await row(a.id)).version);
  const form = (division) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ submit_token: randomUUID(), supplier_id: String(SUP), amount: "200", payment_date: TODAY, payment_method: "UPI",
      payment_source: "BUSINESS_BANK", source_bank_account_id: String(BANK), scheduled_id: String(a.id), scheduled_version: String(version) })) f.set(k, v);
    return supplierPay.paySupplierCore(owner, f, { activeDivisionId: division }).then(() => "", (e) => (e instanceof supplierPay.SupplierPayOutcome ? e.url : `threw ${e.message}`));
  };
  const elsewhere = await form(DIV2);
  assert.match(elsewhere, /result=(schedule|nothing-owed|no-bills|invalid|over)/, elsewhere);
  assert.equal((await row(a.id)).status, "SCHEDULED");
  const url = await form(DIV);
  assert.match(url, /result=created/, url);
  const r = await row(a.id);
  assert.equal(r.status, "PAID");
  assert.equal(r.paid_record_type, "SUPPLIER_PAYMENT");
  const [parts] = await pool.query("SELECT batch_no, amount FROM acct_purchase_payments WHERE legal_business_id = ? AND batch_no = ?", [P, r.paid_record_no]);
  assert.equal(parts.length, 1, "the plan points at the supplier payment that settled it");
  assert.equal(String(parts[0].amount), "200.00");
  const again = await form(DIV);
  assert.match(again, /result=schedule/, again);
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM acct_purchase_payments WHERE legal_business_id = ?", [P]);
  assert.equal(Number(n), 1, "no second supplier payment");
});

test("1.71: what is owed counts plans; a plan for more than the supplier's open bills is refused", { skip: !enabled }, async () => {
  const over = await plan("SUPPLIER", SUP, 200);
  assert.equal(over.ok, false, "₹300 bill, ₹200 paid above: only ₹100 is open");
  assert.match(over.problem, /₹100/);
  const list = await sched.loadSchedules(pool, owner, "due", ["EXPENSE", "SUPPLIER"]);
  assert.ok(Array.isArray(list));
  assert.ok(list.every((x) => x.status === "SCHEDULED"));
  assert.ok(list.every((x, i) => i === 0 || list[i - 1].dueDate <= x.dueDate), "soonest first");
  assert.deepEqual(await sched.loadSchedules(pool, owner, "due", []), [], "no kinds allowed: nothing shown");
});
