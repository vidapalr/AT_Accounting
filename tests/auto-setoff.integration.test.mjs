// Author: Ravi Shanker Vidapalapati
// Created (24 Dec 2026, owner's request: a person who is both customer and supplier still showed unpaid; his choice:
// fully automatic). Through the real routines on a real test database:
// - the automatic set-off cancels the smaller side (oldest bills first), and a second run makes nothing new;
// - two runs at the same moment make one set-off;
// - a supplier payment still waiting for its check is left out of the amount;
// - the set-off posts once to the books; undoing it reverses that entry (kept), voids its payments on both sides,
//   keeps who and why, and cannot be done twice;
// - cancelling an invoice that was set off undoes the set-off in the same step (before: refused for ever);
// - the company switch off means nothing automatic happens.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const BASE = 5000000 + Math.floor(Math.random() * 400000) * 10;
let pool, so, autoPostPending, cancelSaleInTx;
let n = 0;
const companies = [];
const TODAY = "2026-12-24";

/** A company with one person who is both customer (sales) and supplier (purchases). Amounts in rupees. */
async function company({ sales = [], purchases = [], drafts = [], auto = true, credit = 0 } = {}) {
  const C = BASE + (n++);
  companies.push(C);
  const U = C;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [C, `Setoff ${C}`]);
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (?, 'Owner', 'x', 'ACTIVE')", [U]);
  await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (?, ?, 'GROUP_OWNER')", [U, C]);
  await pool.query("INSERT INTO acct_financial_years (id, legal_business_id, label, starts_on, ends_on, status) VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 'OPEN')", [C, C]);
  await pool.query(`INSERT INTO acct_accounting_periods (legal_business_id, fiscal_year_label, period_no, period_name, start_date, end_date, status, created_by)
                    VALUES (?, '2026-27', 9, 'December 2026', '2026-12-01', '2026-12-31', 'OPEN', ?)`, [C, U]);
  for (const [i, code, type, bal] of [[1, "1100", "ASSET", "DEBIT"], [2, "2000", "LIABILITY", "CREDIT"]]) {
    await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                      VALUES (?, ?, ?, ?, ?, 'TEST', ?, 1, 'ACTIVE', ?)`, [C * 10 + i, C, code, `Acct ${code}`, type, bal, U]);
  }
  await pool.query("INSERT INTO acct_journal_post_sequences (legal_business_id, financial_year_id, last_number) VALUES (?, ?, 0)", [C, C]);
  const [dv] = await pool.query("INSERT INTO acct_divisions (legal_business_id, code, name) VALUES (?, 'D1', 'Textiles')", [C]);
  const D = dv.insertId;
  const [br] = await pool.query("INSERT INTO acct_branches (legal_business_id, division_id, branch_code, branch_name) VALUES (?, ?, 'B1', 'Main')", [C, D]);
  const B = br.insertId;
  const [cu] = await pool.query("INSERT INTO acct_customers (legal_business_id, customer_code, full_name) VALUES (?, 'CUS-1', 'Ravi Traders')", [C]);
  const [su] = await pool.query("INSERT INTO acct_suppliers (legal_business_id, supplier_code, supplier_name, linked_customer_id, created_by) VALUES (?, 'SUP-1', 'Ravi Traders', ?, ?)", [C, cu.insertId, U]);
  const CU = cu.insertId, S = su.insertId;
  await pool.query("UPDATE acct_customers SET linked_supplier_id = ? WHERE id = ?", [S, CU]);
  if (!auto) await pool.query("INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value) VALUES (?, 'setoff_auto', '0')", [C]);
  const saleIds = [], purchaseIds = [];
  for (const [k, [date, amount]] of sales.entries()) {
    const [r] = await pool.query(`INSERT INTO acct_sales_headers (legal_business_id, division_id, branch_id, location_id, invoice_no, invoice_date, customer_id, customer_name, grand_total, status, created_by)
      VALUES (?, ?, ?, 1, ?, ?, ?, 'Ravi Traders', ?, 'POSTED', ?)`, [C, D, B, `INV-${C}-${k}`, date, CU, amount, U]);
    saleIds.push(r.insertId);
  }
  for (const [k, [date, amount]] of purchases.entries()) {
    const [r] = await pool.query(`INSERT INTO acct_purchase_headers (legal_business_id, division_id, supplier_id, purchase_no, invoice_date, received_date, receiving_location_id, created_by, status)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'POSTED')`, [C, D, S, `PB-${C}-${k}`, date, date, U]);
    await pool.query("INSERT INTO acct_purchase_lines (legal_business_id, division_id, purchase_id, line_no, variant_id, quantity, unit_cost, line_amount) VALUES (?, ?, ?, 1, 1, 1, ?, ?)", [C, D, r.insertId, amount, amount]);
    purchaseIds.push(r.insertId);
  }
  for (const [k, amount] of drafts.entries()) {
    await pool.query(`INSERT INTO acct_purchase_payments (legal_business_id, division_id, purchase_id, payment_no, payment_date, amount, payment_method, payment_source, created_by, status)
      VALUES (?, ?, ?, ?, '2026-12-20', ?, 'CASH', 'BUSINESS_CASH', ?, 'DRAFT')`, [C, D, purchaseIds[0], `PP-${C}-${k}`, amount, U]);
  }
  if (credit) await pool.query("INSERT INTO acct_customer_credits (legal_business_id, division_id, customer_id, entry_type, entry_date, amount, status) VALUES (?, ?, ?, 'RECEIVED', '2026-12-01', ?, 'RECORDED')", [C, D, CU, credit]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  return { C, U, S, CU, D, saleIds, purchaseIds };
}

const salePaid = async (C, id) => Number((await pool.query(
  "SELECT COALESCE(SUM(amount), 0) AS p FROM acct_sales_payments WHERE legal_business_id = ? AND sale_id = ? AND status = 'RECORDED'", [C, id]))[0][0].p);
const billPaid = async (C, id) => Number((await pool.query(
  "SELECT COALESCE(SUM(amount), 0) AS p FROM acct_purchase_payments WHERE legal_business_id = ? AND purchase_id = ? AND status = 'VERIFIED'", [C, id]))[0][0].p);
const setoffs = async (C) => (await pool.query("SELECT id, setoff_no, amount, status, is_auto, cancel_reason, cancelled_by FROM acct_party_setoffs WHERE legal_business_id = ? ORDER BY id", [C]))[0];

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6, supportBigNumbers: true, bigNumberStrings: true });
  so = await import("../src/lib/party-setoff.ts");
  ({ autoPostPending } = await import("../src/lib/ledger/auto-post.ts"));
  ({ cancelSaleInTx } = await import("../src/lib/sale-cancel.ts"));
});

after(async () => {
  if (!enabled) return;
  // Posted entries cannot be deleted; the company ids are random and not used again.
  try {
    for (const C of companies) {
      for (const t of ["acct_business_settings", "acct_purchase_payments", "acct_sales_payments"])
        await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [C]).catch(() => undefined);
    }
  } finally {
    await pool.end();
    await (await import("../src/lib/db.ts")).db.end();
  }
});

test("automatic: the smaller side is set off, oldest bills first; a second run makes nothing new", { skip: !enabled }, async () => {
  const { C, S, saleIds, purchaseIds } = await company({ sales: [["2026-12-02", 400], ["2026-12-10", 1000]], purchases: [["2026-12-05", 900]] });
  const r = await so.autoSettle(pool, C, S, TODAY);
  assert.equal(r.done, true);
  assert.equal(r.amount, 90000n);
  assert.equal(await salePaid(C, saleIds[0]), 400, "oldest invoice fully set off");
  assert.equal(await salePaid(C, saleIds[1]), 500, "then 500 of the next");
  assert.equal(await billPaid(C, purchaseIds[0]), 900, "supplier bill paid");
  const list = await setoffs(C);
  assert.equal(list.length, 1);
  assert.equal(Number(list[0].is_auto), 1);
  assert.deepEqual(await so.autoSettle(pool, C, S, TODAY), { done: false, why: "nothing" });
  assert.equal((await setoffs(C)).length, 1);
  const [h] = await pool.query("SELECT action FROM acct_audit_events WHERE legal_business_id = ? AND action = 'PARTY_SETOFF_AUTO'", [C]);
  assert.equal(h.length, 1);
});

test("two runs at the same moment make one set-off, never two", { skip: !enabled }, async () => {
  const { C, S, saleIds, purchaseIds } = await company({ sales: [["2026-12-02", 700]], purchases: [["2026-12-05", 700]] });
  const both = await Promise.all([so.autoSettle(pool, C, S, TODAY), so.autoSettle(pool, C, S, TODAY), so.autoSettleAll(pool, C, TODAY)]);
  assert.equal((await setoffs(C)).length, 1, JSON.stringify(both, (k, v) => (typeof v === "bigint" ? String(v) : v)));
  assert.equal(await salePaid(C, saleIds[0]), 700);
  assert.equal(await billPaid(C, purchaseIds[0]), 700);
});

test("a supplier payment waiting for its check is left out of the automatic amount", { skip: !enabled }, async () => {
  const { C, S, purchaseIds } = await company({ sales: [["2026-12-02", 1000]], purchases: [["2026-12-05", 600]], drafts: [200] });
  const r = await so.autoSettle(pool, C, S, TODAY);
  assert.equal(r.amount, 40000n);
  assert.equal(await billPaid(C, purchaseIds[0]), 400, "600 bill: 400 set off, 200 waits for the cash payment's check");
});

test("posted once; undo reverses the entry (kept), voids both sides, keeps who and why, and only once", { skip: !enabled }, async () => {
  const { C, S, U, saleIds, purchaseIds } = await company({ sales: [["2026-12-02", 500]], purchases: [["2026-12-05", 300]] });
  const r = await so.autoSettle(pool, C, S, TODAY);
  const run = await autoPostPending(pool, C, { manual: true });
  assert.equal(run.failed ?? 0, 0, JSON.stringify(run));
  const [posted] = await pool.query("SELECT id FROM acct_journal_entries WHERE legal_business_id = ? AND source_type = 'PARTY_SETOFF' AND status = 'POSTED'", [C]);
  assert.equal(posted.length, 1, "the set-off is in the books once");
  const id = Number((await setoffs(C))[0].id);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await so.cancelSetoffInTx(conn, { businessId: C, userId: U, setoffId: id, reason: "wrong bill" });
    await conn.commit();
  } finally { conn.release(); }
  const [row] = await setoffs(C);
  assert.equal(row.status, "CANCELLED");
  assert.equal(row.cancel_reason, "wrong bill");
  assert.equal(Number(row.cancelled_by), U);
  assert.equal(await salePaid(C, saleIds[0]), 0);
  assert.equal(await billPaid(C, purchaseIds[0]), 0);
  const [rev] = await pool.query(
    `SELECT COUNT(*) AS n FROM acct_journal_reversals r JOIN acct_journal_entries j ON j.id = r.original_journal_id
      WHERE j.legal_business_id = ? AND j.source_type = 'PARTY_SETOFF'`, [C]);
  assert.equal(Number(rev[0].n), 1, "the entry is reversed, not deleted");
  // A posting run afterwards does not post the cancelled set-off again.
  await autoPostPending(pool, C, { manual: true });
  const [live] = await pool.query(
    `SELECT COUNT(*) AS n FROM acct_journal_entries j WHERE j.legal_business_id = ? AND j.source_type = 'PARTY_SETOFF' AND j.status = 'POSTED'
        AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals x WHERE x.original_journal_id = j.id) AND j.source_id = ?`, [C, id]);
  assert.equal(Number(live[0].n), 0);
  // Twice: refused, nothing changes.
  const c2 = await pool.getConnection();
  try {
    await c2.beginTransaction();
    await assert.rejects(so.cancelSetoffInTx(c2, { businessId: C, userId: U, setoffId: id, reason: "again" }), /already cancelled/);
    await c2.rollback();
  } finally { c2.release(); }
  assert.ok(r.done);
});

test("cancelling an invoice that was set off undoes the set-off in the same step", { skip: !enabled }, async () => {
  const { C, S, U, saleIds, purchaseIds } = await company({ sales: [["2026-12-02", 800]], purchases: [["2026-12-05", 800]] });
  await so.autoSettle(pool, C, S, TODAY);
  assert.equal(await billPaid(C, purchaseIds[0]), 800);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute("SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE", [C]);
    await cancelSaleInTx(conn, { businessId: C, userId: U, saleId: saleIds[0], why: "customer returned the order", money: "refund" });
    await conn.commit();
  } finally { conn.release(); }
  const [[sale]] = await pool.query("SELECT status FROM acct_sales_headers WHERE id = ?", [saleIds[0]]);
  assert.equal(sale.status, "VOID");
  assert.equal(await billPaid(C, purchaseIds[0]), 0, "the supplier bill is unpaid again");
  const [row] = await setoffs(C);
  assert.equal(row.status, "CANCELLED");
  assert.match(row.cancel_reason, /cancelled: customer returned the order/);
  // Nothing left to set off now (the invoice is cancelled).
  assert.deepEqual(await so.autoSettle(pool, C, S, TODAY), { done: false, why: "nothing" });
});

test("switch off: nothing automatic happens; the Set off button still works by hand", { skip: !enabled }, async () => {
  const { C, S, U, saleIds } = await company({ sales: [["2026-12-02", 500]], purchases: [["2026-12-05", 300]], auto: false });
  assert.deepEqual(await so.autoSettle(pool, C, S, TODAY), { done: false, why: "off" });
  assert.deepEqual(await so.autoSettleAll(pool, C, TODAY), { made: [], failed: [] });
  assert.equal((await setoffs(C)).length, 0);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const r = await so.recordSetoffInTx(conn, { businessId: C, userId: U, supplierId: S, saleIds: null, purchaseIds: null, amount: 20000n, date: TODAY, note: "by hand", auto: false });
    await conn.commit();
    assert.equal(r.amount, 20000n);
  } finally { conn.release(); }
  assert.equal(await salePaid(C, saleIds[0]), 200);
  assert.equal(Number((await setoffs(C))[0].is_auto), 0);
});

// Added 25 Dec 2026 (review D36), Ravi Shanker Vidapalapati. Each failed on 81f72c4 (the code reviewed) and passes now.
const byHand = async (C, U, S, amount, date = TODAY) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const r = await so.recordSetoffInTx(conn, { businessId: C, userId: U, supplierId: S, saleIds: null, purchaseIds: null, amount, date, note: "by hand", auto: false });
    await conn.commit();
    return r;
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
};

test("D36-05: the customer's unused credit is taken off first; credit covering the bill means nothing is set off", { skip: !enabled }, async () => {
  const a = await company({ sales: [["2026-12-02", 1000]], purchases: [["2026-12-05", 1000]], credit: 400 });
  const r = await so.autoSettle(pool, a.C, a.S, TODAY);
  assert.equal(r.amount, 60000n, "₹1,000 invoice less ₹400 credit: ₹600, not ₹1,000");
  assert.equal(await billPaid(a.C, a.purchaseIds[0]), 600);
  const b = await company({ sales: [["2026-12-02", 1000]], purchases: [["2026-12-05", 1000]], credit: 1000 });
  assert.deepEqual(await so.autoSettle(pool, b.C, b.S, TODAY), { done: false, why: "nothing" });
  await assert.rejects(byHand(b.C, b.U, b.S, 10000n), /credit and returns already cover/);
  assert.equal((await setoffs(b.C)).length, 0);
});

test("D36-01: no set-off (automatic or by hand) in a closed month, and no undo of one there; nothing is written", { skip: !enabled }, async () => {
  const a = await company({ sales: [["2026-12-02", 500]], purchases: [["2026-12-05", 500]] });
  const made = await byHand(a.C, a.U, a.S, 10000n);
  await pool.query("UPDATE acct_accounting_periods SET status = 'CLOSED' WHERE legal_business_id = ?", [a.C]);
  assert.deepEqual(await so.autoSettle(pool, a.C, a.S, TODAY), { done: false, why: "closed" });
  await assert.rejects(byHand(a.C, a.U, a.S, 10000n), /closed in the books/);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await assert.rejects(so.cancelSetoffInTx(conn, { businessId: a.C, userId: a.U, setoffId: made.id, reason: "x" }), /closed in the books/);
    await conn.rollback();
  } finally { conn.release(); }
  const list = await setoffs(a.C);
  assert.equal(list.length, 1);
  assert.equal(list[0].status, "RECORDED");
  assert.equal(await salePaid(a.C, a.saleIds[0]), 100, "only the first set-off, unchanged");
});

test("D36-02: switched off while a run waits for the lock: the run makes nothing", { skip: !enabled }, async () => {
  const a = await company({ sales: [["2026-12-02", 700]], purchases: [["2026-12-05", 700]] });
  const hold = await pool.getConnection();
  await hold.beginTransaction();
  await hold.query("SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE", [a.C]);
  const run = so.autoSettle(pool, a.C, a.S, TODAY); // reads "on", then waits for the company lock
  await new Promise((r) => setTimeout(r, 300));
  await hold.query("INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value) VALUES (?, 'setoff_auto', '0')", [a.C]);
  await hold.commit();
  hold.release();
  const r = await run;
  assert.deepEqual(r, { done: false, why: "off" }, "reported as switched off (review D37), not as nothing to do");
  assert.equal((await setoffs(a.C)).length, 0);
});

test("D36-03: by hand too, a supplier payment waiting for its check is left alone", { skip: !enabled }, async () => {
  const a = await company({ sales: [["2026-12-02", 1000]], purchases: [["2026-12-05", 1000]], drafts: [800] });
  await assert.rejects(byHand(a.C, a.U, a.S, 100000n), /at most ₹200/);
  const r = await byHand(a.C, a.U, a.S, 20000n);
  assert.equal(r.amount, 20000n);
  assert.equal(await billPaid(a.C, a.purchaseIds[0]), 200);
});

// Added 25 Dec 2026 (review D37), Ravi Shanker Vidapalapati. Failed on 490c65d.
test("D37 (D36-05): Both sides shows the real figures: ₹1,000 / ₹1,000 with ₹400 credit is 'we owe them ₹400', not even", { skip: !enabled }, async () => {
  const a = await company({ sales: [["2026-12-02", 1000]], purchases: [["2026-12-05", 1000]], credit: 400 });
  const real = (await so.realBalances(pool, a.C, [{ customerId: a.CU, supplierId: a.S }])).get(a.S);
  assert.deepEqual(real, { theyOwe: 60000n, weOwe: 100000n });
  const { netSentence } = await import("../src/lib/setoff-math.ts");
  assert.match(netSentence(real.theyOwe, real.weOwe, (p) => `Rs ${p / 100n}`), /Net: we owe them Rs 400/);
});

test("D37 (D36-03): when payments waiting for their check take all we owe, the message says so", { skip: !enabled }, async () => {
  const a = await company({ sales: [["2026-12-02", 1000]], purchases: [["2026-12-05", 500]], drafts: [500] });
  await assert.rejects(byHand(a.C, a.U, a.S, 10000n), /waiting for payments to be checked/);
});

// Author: Ravi Shanker Vidapalapati
// Created (25 Dec 2026, review D38, D36-05 residual): the customer page and Both sides use the same figures when the
// supplier owes us. ₹1,000 invoice unpaid; their ₹1,000 bill fully paid; ₹400 returned to them (credit due to us).
// Before: the customer page said "owes you ₹1,000" (only unpaid supplier bills were set against it) while Both sides
// said ₹1,400. Failed on c4e90fa.
test("D38: customer page and Both sides agree when the supplier owes us (₹1,400)", { skip: !enabled }, async () => {
  const { customerBalance } = await import("../src/lib/customer-balance.ts");
  const { loadLinkedPeople } = await import("../src/lib/party-link.ts");
  const { C, U, S, CU, D, purchaseIds } = await company({ sales: [["2026-12-02", 1000]], purchases: [["2026-12-05", 1000]] });
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query(`INSERT INTO acct_purchase_payments (legal_business_id, division_id, purchase_id, payment_no, payment_date, amount, payment_method, payment_source, created_by, status)
    VALUES (?, ?, ?, ?, '2026-12-06', 1000, 'BANK_TRANSFER', 'BUSINESS_BANK', ?, 'VERIFIED')`, [C, D, purchaseIds[0], `PP-${C}-full`, U]);
  await pool.query(`INSERT INTO acct_supplier_returns (legal_business_id, division_id, supplier_id, purchase_id, location_id, return_no, return_date, reason, cost_value, agreed_value, status, created_by)
    VALUES (?, ?, ?, ?, 1, ?, '2026-12-07', 'DAMAGED', 400, 400, 'POSTED', ?)`, [C, D, S, purchaseIds[0], `SR-${C}`, U]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const people = await loadLinkedPeople(pool, C);
  const both = (await so.realBalances(pool, C, people)).get(S);
  assert.equal(both.theyOwe - both.weOwe, 140000n, "Both sides: they owe us ₹1,400");
  const page = await customerBalance(pool, C, CU, true);
  assert.equal(page.net, 140000n, "the customer page shows the same ₹1,400");
  assert.equal(page.supplierOwed, -40000n, "the supplier side is below zero: they owe us ₹400");
  // Without the right to see the supplier side, the customer page shows the customer side alone (unchanged).
  assert.equal((await customerBalance(pool, C, CU, false)).net, 100000n);
});
