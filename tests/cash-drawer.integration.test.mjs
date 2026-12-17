// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.70, review D16e "cash availability", P0): the cash in a drawer before money leaves
// it, on a real database through the real saves (deposit, Owner money, expense payment, daily closing, deposit
// cancel). Regression for each reported failure: A a failed read counted as zero; B a backdated deposit checked
// only up to its own day; C a drawer never counted skipped the check; D Owner money missing from the drawer; E a
// deposit or a cancel saved while a closing was being worked out. Plus withdrawal vs deposit and expense cash vs
// deposit at the same moment.
// Runs only on a database whose name ends in _test; a fresh company each run.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 980000 + Math.floor(Math.random() * 4000) * 2;
const BANK = P, EXP = P;
let pool, dep, owner, exp, close, drawerMod, ops, today;
const user = { id: 1, legal_business_id: P };
let nextDrawer = P * 10;
const key = () => ops.formKey(randomUUID());
const daysAgo = (n) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

/** Test rows without the chart of accounts: foreign keys off on one connection. */
async function raw(sql, args) {
  const c = await pool.getConnection();
  try { await c.query("SET FOREIGN_KEY_CHECKS = 0"); await c.query(sql, args); } finally { await c.query("SET FOREIGN_KEY_CHECKS = 1"); c.release(); }
}
/** A new drawer counted at `rupees` on `on` (no count when `on` is null). */
async function drawer(rupees, on) {
  const id = ++nextDrawer;
  await raw(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status)
                    VALUES (?, ?, ?, ?, 'SHOP_CASH', 'Staff', ?, 1, 'ACTIVE')`, [id, P, `C${id}`, `Drawer ${id}`, id]);
  if (on) await raw(`INSERT INTO acct_cash_closings (legal_business_id, cash_account_id, closing_date, opening_amount, cash_in, cash_out, expected_amount, counted_amount, difference, closed_at, closed_by)
                            VALUES (?, ?, ?, 0, ?, 0, ?, ?, 0, ?, 1)`, [P, id, on, rupees, rupees, rupees, `${on} 21:00:00`]);
  return id;
}
const deposit = (cash, date, paise) => dep.saveCashDepositCore(pool, user, { accountId: cash, bankId: BANK, date, amount: paise, reference: "", note: "", opKey: key() });
const withdraw = (cash, date, paise) => owner.saveOwnerMoneyCore(pool, user, { direction: "OUT", amount: paise, date, note: "", reference: "", kind: "CASH", accountId: cash, how: "CASH",
  place: { divisionId: null, branchId: null }, separate: true, ownerAccountId: null, opKey: key() });
const payExpense = (cash, date, paise) => exp.saveExpensePaymentCore(pool, user, { expenseId: EXP, source: "BUSINESS_CASH", method: "CASH", date, amount: paise, accountKind: "CASH", accountId: cash,
  partyId: 0, reference: "", ownerAccountId: null, cashNotes: "", opKey: key() });
const closeDay = (cash, date, counted) => close.saveCashClosingCore(pool, user, { accountId: cash, date, note: "test count", counted, takenOut: 0n, openingTyped: null,
  takenTo: null, takenBankId: null, takenCashId: null, takenOwnerId: null, denomJson: null, canRedo: true, undoBooks: false });
const activeDeposits = async (cash) => Number((await pool.query("SELECT COUNT(*) AS n FROM acct_cash_deposits WHERE cash_account_id = ? AND status = 'ACTIVE'", [cash]))[0][0].n);

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 10, supportBigNumbers: true, bigNumberStrings: true });
  dep = await import("../src/lib/cash-deposit-save.ts");
  owner = await import("../src/lib/owner-money-save.ts");
  exp = await import("../src/lib/expense-payment-save.ts");
  close = await import("../src/lib/cash-closing-save.ts");
  drawerMod = await import("../src/lib/cash-deposit.ts");
  ops = await import("../src/lib/operation-keys.ts");
  today = (await import("../src/lib/reports/money.ts")).todayInIndia();
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await raw("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [P, `Drawers ${P}`]);
  await raw(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, can_send)
     VALUES (?, ?, 'BUSINESS', 'Ours', 'Us', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE', 1)`, [BANK, P, `fp-d-${P}`]);
  await raw(`INSERT INTO acct_expenses (id, legal_business_id, expense_no, expense_date, category, description, amount, created_by, status)
                    VALUES (?, ?, ?, ?, 'RENT', 'Rent', 10000000.00, 1, 'CONFIRMED')`, [EXP, P, `E${P}`, "2026-01-01"]);
});
after(async () => { if (enabled) { await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

test("A: a failed read stops the check; only a table not yet created counts as none", { skip: !enabled }, async () => {
  const cash = await drawer(1000, daysAgo(3));
  const conn = await pool.getConnection();
  try {
    const failing = (code) => ({ execute: (sql, args) => (/acct_cash_deposits/.test(sql) ? Promise.reject(Object.assign(new Error("lost"), { code })) : conn.execute(sql, args)) });
    await assert.rejects(drawerMod.drawerCashCheck(failing("ER_LOCK_WAIT_TIMEOUT"), P, cash, daysAgo(1), today), /lost/);
    await assert.rejects(drawerMod.drawerCashCheck(failing("PROTOCOL_CONNECTION_LOST"), P, cash, daysAgo(1), today), /lost/);
    const r = await drawerMod.drawerCashCheck(failing("ER_NO_SUCH_TABLE"), P, cash, daysAgo(1), today);
    assert.deepEqual(r, { kind: "ok", lowest: 100_000n, on: daysAgo(1) }, "before database file 131 there are no deposits");
  } finally { conn.release(); }
});

test("B: a backdated deposit is checked against every later day up to today", { skip: !enabled }, async () => {
  const cash = await drawer(2500, daysAgo(5));
  assert.equal((await payExpense(cash, daysAgo(2), 200_000n)).result, "recorded"); // ₹2,000 paid out 2 days ago
  const r = await deposit(cash, daysAgo(4), 100_000n); // ₹1,000 deposited "4 days ago": that day had ₹2,500, but 2 days ago only ₹500 remains
  assert.equal(r.outcome, "refused"); assert.match(r.message, /should hold only ₹500\.00 on/);
  assert.equal((await deposit(cash, daysAgo(4), 50_000n)).outcome, "saved", "exactly what every later day can spare");
  assert.equal((await deposit(cash, daysAgo(1), 1n)).outcome, "refused", "nothing left after that");
});

test("C: a drawer never counted cannot pay out (deposit, Owner money, expense)", { skip: !enabled }, async () => {
  const cash = await drawer(0, null);
  const d = await deposit(cash, today, 100n);
  assert.equal(d.outcome, "refused"); assert.match(d.message, /never been counted/);
  assert.equal((await withdraw(cash, today, 100n)).outcome, "refused");
  const e = await payExpense(cash, today, 100n);
  assert.equal(e.result, "no-cash"); assert.match(e.why, /never been counted/);
  assert.equal(await activeDeposits(cash), 0);
});

test("D: Owner money taken out of the drawer is counted (₹10,000 - ₹8,000 leaves ₹2,000)", { skip: !enabled }, async () => {
  const cash = await drawer(10000, daysAgo(2));
  assert.equal((await withdraw(cash, daysAgo(1), 800_000n)).outcome, "saved");
  const r = await deposit(cash, today, 500_000n);
  assert.equal(r.outcome, "refused"); assert.match(r.message, /only ₹2000\.00/);
  assert.equal((await deposit(cash, today, 200_000n)).outcome, "saved");
  // Owner money put in counts too, exactly once.
  await owner.saveOwnerMoneyCore(pool, user, { direction: "IN", amount: 30_000n, date: today, note: "", reference: "", kind: "CASH", accountId: cash, how: "CASH",
    place: { divisionId: null, branchId: null }, separate: false, ownerAccountId: null, opKey: key() });
  const check = await drawerMod.drawerCashCheck(pool, P, cash, today, today);
  assert.deepEqual(check, { kind: "ok", lowest: 30_000n, on: today });
});

test("E1: deposit against closing at the same moment: the closing always includes exactly what was saved", { skip: !enabled }, async () => {
  for (let round = 0; round < 4; round++) {
    const cash = await drawer(5000, daysAgo(2));
    const day = daysAgo(1);
    const [d, c] = await Promise.all([deposit(cash, day, 100_000n), closeDay(cash, day, 400_000n)]);
    assert.equal(c.kind, "saved", c.message);
    const [[row]] = await pool.query("SELECT ROUND(cash_out*100) AS o, ROUND(expected_amount*100) AS e FROM acct_cash_closings WHERE cash_account_id = ? AND closing_date = ?", [cash, day]);
    if (d.outcome === "saved") assert.deepEqual([Number(row.o), Number(row.e)], [100_000, 400_000], "deposit first: the closing counts it");
    else { assert.match(d.message, /already closed/); assert.deepEqual([Number(row.o), Number(row.e)], [0, 500_000]); }
  }
});

test("E2: deposit cancel against closing at the same moment: never both", { skip: !enabled }, async () => {
  for (let round = 0; round < 4; round++) {
    const cash = await drawer(5000, daysAgo(2));
    const day = daysAgo(1);
    const d = await deposit(cash, day, 100_000n);
    assert.equal(d.outcome, "saved");
    const [cx, c] = await Promise.all([dep.cancelCashDepositCore(pool, user, d.id, "mistake"), closeDay(cash, day, 500_000n)]);
    assert.equal(c.kind, "saved");
    const [[row]] = await pool.query("SELECT ROUND(cash_out*100) AS o FROM acct_cash_closings WHERE cash_account_id = ? AND closing_date = ?", [cash, day]);
    if (cx.err === "") assert.equal(Number(row.o), 0, "cancel first: the closing does not count it");
    else { assert.match(cx.err, /already closed/); assert.equal(Number(row.o), 100_000); assert.equal(await activeDeposits(cash), 1); }
  }
});

test("withdrawal against deposit, and expense cash against deposit, at the same moment: the drawer never goes below zero", { skip: !enabled }, async () => {
  for (const other of [withdraw, payExpense]) {
    for (let round = 0; round < 3; round++) {
      const cash = await drawer(1000, daysAgo(1));
      const [a, b] = await Promise.all([deposit(cash, today, 70_000n), other(cash, today, 70_000n)]);
      const ok = [a.outcome === "saved", b.outcome === "saved" || b.result === "recorded"];
      assert.equal(ok.filter(Boolean).length, 1, `exactly one of the two fits (${JSON.stringify([a, b])})`);
      const check = await drawerMod.drawerCashCheck(pool, P, cash, today, today);
      assert.equal(check.lowest, 30_000n);
    }
  }
});

// ---------- Review D17 (17 Dec 2026), Author: Ravi Shanker Vidapalapati ----------
const notes = (given, back = {}, onlineRs = 0) => JSON.stringify({ given, back, onlineRs, onlineBankId: onlineRs ? BANK : null });
const payExpenseWith = (cash, date, paise, cashNotes) => exp.saveExpensePaymentCore(pool, user, { expenseId: EXP, source: "BUSINESS_CASH", method: "CASH", date, amount: paise, accountKind: "CASH", accountId: cash,
  partyId: 0, reference: "", ownerAccountId: null, cashNotes, opKey: key() });

test("D17: ₹450 in the drawer; a ₹400 expense paid with a ₹500 note and ₹100 change sent back by UPI is refused (₹500 leaves the drawer)", { skip: !enabled }, async () => {
  const cash = await drawer(450, daysAgo(1));
  const r = await payExpenseWith(cash, today, 40_000n, notes({ 500: 1 }, {}, 100));
  assert.equal(r.result, "no-cash", JSON.stringify(r));
  assert.match(r.why, /should hold only ₹450\.00/); assert.match(r.why, /₹100\.00 change sent back by UPI/);
  assert.equal(Number((await pool.query("SELECT COUNT(*) AS n FROM acct_change_settlements WHERE cash_account_id = ?", [cash]))[0][0].n), 0, "no cash-to-bank move recorded");
  // The same ₹400 paid with two ₹200 notes fits.
  assert.equal((await payExpenseWith(cash, today, 40_000n, notes({ 200: 2 }))).result, "recorded");
  const check = await drawerMod.drawerCashCheck(pool, P, cash, today, today);
  assert.equal(check.lowest, 5_000n);
});

test("D17: ₹600 in the drawer; ₹500 handed over for ₹400 with ₹100 back by UPI: saved, and the drawer then holds ₹100 (not ₹200)", { skip: !enabled }, async () => {
  const cash = await drawer(600, daysAgo(1));
  assert.equal((await payExpenseWith(cash, today, 40_000n, notes({ 500: 1 }, {}, 100))).result, "recorded");
  assert.equal((await drawerMod.drawerCashCheck(pool, P, cash, today, today)).lowest, 10_000n);
});

test("D17: a payment dated after today is refused, so it cannot slip past the drawer check", { skip: !enabled }, async () => {
  const cash = await drawer(1000, daysAgo(1));
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const first = await payExpense(cash, tomorrow, 90_000n);
  assert.equal(first.result, "future-date"); assert.match(first.why, /cannot be dated after today/);
  assert.equal((await payExpense(cash, today, 90_000n)).result, "recorded");
  assert.equal((await payExpense(cash, tomorrow, 90_000n)).result, "future-date");
  assert.equal((await deposit(cash, tomorrow, 100n)).outcome, "refused");
  assert.equal((await withdraw(cash, tomorrow, 100n)).outcome, "refused");
});

test("D17: a closing and a backdated withdrawal at the same moment: the withdrawal is counted exactly once", { skip: !enabled }, async () => {
  for (let round = 0; round < 4; round++) {
    const cash = await drawer(5000, daysAgo(3));
    const day = daysAgo(1);
    const [c, w] = await Promise.all([closeDay(cash, day, 500_000n), (async () => { await new Promise((r) => setTimeout(r, round * 150)); return withdraw(cash, day, 100_000n); })()]);
    assert.equal(c.kind, "saved", c.message); assert.equal(w.outcome, "saved", JSON.stringify(w));
    const [[row]] = await pool.query("SELECT ROUND(cash_out*100) AS o, DATE_FORMAT(closed_at, '%Y-%m-%d %H:%i:%s') AS t FROM acct_cash_closings WHERE cash_account_id = ? AND closing_date = ?", [cash, day]);
    const [[om]] = await pool.query("SELECT DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS t FROM acct_owner_money WHERE cash_account_id = ? ORDER BY id DESC LIMIT 1", [cash]);
    const inClosing = Number(row.o) === 100_000;
    if (!inClosing) assert.ok(om.t > row.t, `a late entry is made after the closing's second (${om.t} > ${row.t})`);
    const check = await drawerMod.drawerCashCheck(pool, P, cash, today, today);
    assert.equal(check.lowest, inClosing ? 500_000n : 400_000n, `counted once (in the closing: ${inClosing})`);
  }
});

test("D17: shop spending from a drawer is checked against the notes handed over", { skip: !enabled }, async () => {
  const { saveShopSpending } = await import("../src/lib/shop-spending-core.ts");
  const cash = await drawer(300, daysAgo(1));
  const owner = { id: 1, legal_business_id: P, role: "GROUP_OWNER" };
  await assert.rejects(saveShopSpending(owner, { kind: "TRANSPORT", note: "auto", payee: "", amount: "250", drawerId: cash, cashNotes: notes({ 500: 1 }, {}, 250) }, { opKey: key() }), /would go below zero/);
  const ok = await saveShopSpending(owner, { kind: "TRANSPORT", note: "auto", payee: "", amount: "250", drawerId: cash, cashNotes: notes({ 200: 1, 50: 1 }) }, { opKey: key() });
  assert.equal(ok.duplicate, false);
  await assert.rejects(saveShopSpending(owner, { kind: "TRANSPORT", note: "auto", payee: "", amount: "60", drawerId: cash }, { opKey: key() }), /would go below zero/);
});

// ---------- 1.70 part 2 (17 Dec 2026), Author: Ravi Shanker Vidapalapati: cash paid out without counted notes ----------
test("part 2: income tax paid from a drawer is checked against the cash in it", { skip: !enabled }, async () => {
  const tax = await import("../src/lib/tax/challan-save.ts");
  const cash = await drawer(500, daysAgo(2));
  const base = (amount) => ({ year: 2026, kind: "ADVANCE", paidOn: daysAgo(1), amount, bsr: null, serial: null, note: null, paidFrom: `CASH:${cash}`, ownerMoneyId: null, separate: true, submitToken: randomUUID() });
  const r = await tax.saveChallanCore(pool, user, base(60_000n));
  assert.equal(r.outcome, "refused", JSON.stringify(r)); assert.match(r.message, /should hold only ₹500\.00/);
  assert.equal((await tax.saveChallanCore(pool, user, base(40_000n))).outcome, "saved");
  assert.equal((await drawerMod.drawerCashCheck(pool, P, cash, today, today)).lowest, 10_000n, "the tax paid is counted in the drawer");
});

test("part 2: salaries, dues and quick expenses from a drawer (shared payment routine): rows in one save are counted together", { skip: !enabled }, async () => {
  const q = await import("../src/lib/expense-quick.ts");
  const cash = await drawer(100, daysAgo(1));
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const row = (amount) => q.recordExpensePayment(conn, { businessId: P, divisionId: null, expenseId: EXP, date: today, method: "CASH", source: "BUSINESS_CASH", bankId: null, cashId: cash, amount, userId: 1 });
    await row("60.00");
    await assert.rejects(row("60.00"), /should hold only ₹40\.00/);
    await conn.rollback();
  } finally { conn.release(); }
  const conn2 = await pool.getConnection();
  try {
    await conn2.beginTransaction();
    await q.recordExpensePayment(conn2, { businessId: P, divisionId: null, expenseId: EXP, date: today, method: "CASH", source: "BUSINESS_CASH", bankId: null, cashId: cash, amount: "100.00", userId: 1 });
    await conn2.commit();
  } finally { conn2.release(); }
  assert.equal((await drawerMod.drawerCashCheck(pool, P, cash, today, today)).lowest, 0n);
});
