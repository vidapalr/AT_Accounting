// Author: Ravi Shanker Vidapalapati
// Created (17 Dec 2026, tracker 1.70, review D18): refunds to a customer on a real database through the real routines
// (refund-save.ts). Regressions: (1) editing a refund left the original refund's UPI change move and counted notes in
// place; (2) a refund moved to a later date across a physical closing was checked only for the "extra" amount, which
// left the drawer below zero; (3) a new refund with no method chosen. After every test the saved refund, the change
// move, the drawer's cash, the history line and the screen message are compared.
// Runs only on a database whose name ends in _test; a fresh company each run.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 960000 + Math.floor(Math.random() * 4000) * 2;
const BANK = P, DIV = P;
let pool, core, drawerMod, today, nextId = P * 10;
const user = { id: 1, legal_business_id: P, role: "GROUP_OWNER" };
const daysAgo = (n) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
const notes = (given, back = {}, onlineRs = 0) => JSON.stringify({ given, back, onlineRs, onlineBankId: onlineRs ? BANK : null });

async function raw(sql, args) {
  const c = await pool.getConnection();
  try { await c.query("SET FOREIGN_KEY_CHECKS = 0"); return await c.query(sql, args); } finally { await c.query("SET FOREIGN_KEY_CHECKS = 1"); c.release(); }
}
async function drawer(rupees, on) {
  const id = ++nextId;
  await raw(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status) VALUES (?, ?, ?, ?, 'SHOP_CASH', 'Staff', ?, 1, 'ACTIVE')`, [id, P, `C${id}`, `Drawer ${id}`, id]);
  if (on) await closing(id, on, rupees);
  return id;
}
// closedNow: the count was saved now (after the entries before it), as a real closing would be.
const closing = (cash, on, rupees, closedNow = false) => raw(`INSERT INTO acct_cash_closings (legal_business_id, cash_account_id, closing_date, opening_amount, cash_in, cash_out, expected_amount, counted_amount, difference, closed_at, closed_by)
  VALUES (?, ?, ?, 0, ?, 0, ?, ?, 0, ${closedNow ? "NOW() + INTERVAL 1 SECOND" : "?"}, 1)`, closedNow ? [P, cash, on, rupees, rupees, rupees] : [P, cash, on, rupees, rupees, rupees, `${on} 21:00:00`]);
async function aReturn(value) {
  const id = ++nextId;
  await raw(`INSERT INTO acct_sales_returns (id, legal_business_id, division_id, branch_id, location_id, sale_id, return_no, return_date, reason, gross_value, refund_value, created_by, status)
             VALUES (?, ?, ?, 1, 1, 1, ?, ?, 'OTHER', ?, ?, 1, 'POSTED')`, [id, P, DIV, `RT-${id}`, daysAgo(10), value, value]);
  return id;
}
const lowest = async (cash) => (await drawerMod.drawerCashCheck(pool, P, cash, today, today)).lowest;
const one = async (sql, args) => (await pool.query(sql, args))[0][0];

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 8, supportBigNumbers: true, bigNumberStrings: true });
  core = await import("../src/lib/refund-save.ts");
  drawerMod = await import("../src/lib/cash-deposit.ts");
  today = (await import("../src/lib/format.ts")).todayInIndia();
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await raw("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [P, `Refunds ${P}`]);
  await raw("INSERT INTO acct_divisions (id, legal_business_id, division_code, division_name, status) VALUES (?, ?, ?, 'Test', 'ACTIVE')", [DIV, P, `D${P}`]).catch(() => {});
  await raw(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, can_send)
     VALUES (?, ?, 'BUSINESS', 'Ours', 'Us', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE', 1)`, [BANK, P, `fp-r-${P}`]);
});
after(async () => { if (enabled) { await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

test("D18: editing a cash refund with UPI change to a bank refund reverses the old change move and notes; drawer, bank and history agree", { skip: !enabled }, async () => {
  const cash = await drawer(1000, daysAgo(5));
  const ret = await aReturn(1000);
  // ₹400 refund: ₹500 handed over, ₹100 sent back by the customer by UPI (cash to bank).
  const r = await core.recordRefundCore(pool, user, { returnId: ret, date: daysAgo(1), amount: "400", method: "CASH", account: `cash:${cash}`, cashNotes: notes({ 500: 1 }, {}, 100) });
  assert.equal(r.ok, true, r.message);
  const refund = await one("SELECT id FROM acct_sales_refunds WHERE return_id = ?", [ret]);
  assert.equal((await one("SELECT COUNT(*) AS n FROM acct_change_settlements WHERE source_type = 'SALE_REFUND' AND source_id = ? AND status = 'RECORDED'", [refund.id])).n, "1");
  assert.equal(await lowest(cash), 50_000n, "₹1000 - ₹500 handed over");
  // Corrected: it was in fact sent from the bank by UPI.
  const e = await core.editRefundCore(pool, user, { refundId: Number(refund.id), date: daysAgo(1), amount: "400", method: "UPI", account: `bank:${BANK}`, cashNotes: "" });
  assert.equal(e.ok, true, e.message); assert.match(e.message, /change sent back by UPI on the old refund \(1\) was reversed/);
  const s = await one("SELECT status FROM acct_change_settlements WHERE source_type = 'SALE_REFUND' AND source_id = ?", [refund.id]);
  assert.equal(s.status, "CANCELLED", "the old ₹100 cash-to-bank move no longer stands");
  assert.equal((await one("SELECT COUNT(*) AS n FROM acct_cash_note_log WHERE source_type = 'SALE_REFUND' AND source_id = ?", [refund.id])).n, "0", "old notes replaced");
  const saved = await one("SELECT payment_method, bank_account_id, cash_account_id, ROUND(amount*100) AS p FROM acct_sales_refunds WHERE id = ?", [refund.id]);
  assert.deepEqual([saved.payment_method, Number(saved.bank_account_id), saved.cash_account_id, Number(saved.p)], ["UPI", BANK, null, 40_000]);
  assert.equal(await lowest(cash), 100_000n, "the drawer is back to ₹1000: nothing left it");
  const h = await one("SELECT details_json FROM acct_audit_events WHERE legal_business_id = ? AND action = 'SALES_REFUND_EDITED' ORDER BY id DESC LIMIT 1", [P]);
  const d = typeof h.details_json === "string" ? JSON.parse(h.details_json) : h.details_json;
  assert.equal(d.changeMovesCancelled.length, 1); assert.equal(d.notesReplaced.length, 1); assert.equal(d.before.amount, "400.00");
});

test("D18: a refund moved to a later date across a physical closing is checked against the corrected drawer", { skip: !enabled }, async () => {
  const cash = await drawer(500, daysAgo(4));
  const ret = await aReturn(1000);
  assert.equal((await core.recordRefundCore(pool, user, { returnId: ret, date: daysAgo(3), amount: "400", method: "CASH", account: `cash:${cash}`, cashNotes: "" })).ok, true);
  // The drawer was counted afterwards: ₹100 (the ₹400 had left).
  await closing(cash, daysAgo(2), 100, true);
  const refund = await one("SELECT id FROM acct_sales_refunds WHERE return_id = ?", [ret]);
  // Moving the same ₹400 to today would take it out again after the count: ₹100 - ₹400.
  const e = await core.editRefundCore(pool, user, { refundId: Number(refund.id), date: today, amount: "400", method: "CASH", account: `cash:${cash}`, cashNotes: "" });
  assert.equal(e.ok, false); assert.match(e.message, /would leave the drawer short/);
  const saved = await one("SELECT DATE_FORMAT(refund_date, '%Y-%m-%d') AS d FROM acct_sales_refunds WHERE id = ?", [refund.id]);
  assert.equal(saved.d, daysAgo(3), "nothing changed");
  assert.equal(await lowest(cash), 10_000n);
  // A correction that the drawer can carry is accepted (₹400 → ₹350, same day).
  assert.equal((await core.editRefundCore(pool, user, { refundId: Number(refund.id), date: daysAgo(3), amount: "350", method: "CASH", account: `cash:${cash}`, cashNotes: "" })).ok, true);
});

test("D18: a new refund with no method chosen, or a method that does not fit the account, saves nothing", { skip: !enabled }, async () => {
  const cash = await drawer(1000, daysAgo(2));
  const ret = await aReturn(500);
  for (const [method, account] of [["", `cash:${cash}`], ["UPI", `cash:${cash}`], ["CASH", `bank:${BANK}`], ["", `bank:${BANK}`]]) {
    const r = await core.recordRefundCore(pool, user, { returnId: ret, date: today, amount: "100", method, account, cashNotes: "" });
    assert.equal(r.ok, false, `${method} ${account}`);
  }
  assert.equal((await one("SELECT COUNT(*) AS n FROM acct_sales_refunds WHERE return_id = ?", [ret])).n, "0");
});
