// Author: Ravi Shanker Vidapalapati
// Created (17 Dec 2026, tracker 1.70, review D18 "payroll" and "statutory dues"): database tests of paying salaries
// and statutory dues through the real routines (payroll/pay-core.ts) on a real MySQL/MariaDB test database:
// two runs at once, salary against a cash withdrawal from the same drawer, a partly completed run, a lost reply, and
// a remittance whose linked expense is missing, cancelled or another company's.
//
//   DB_HOST=127.0.0.1 DB_PORT=3306 DB_USERNAME=... DB_PASSWORD=... DB_DATABASE=acct_ci_test \
//   NODE_PATH=tests/stubs node --import tsx --test tests/payroll-pay.integration.test.mjs

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 950000 + Math.floor(Math.random() * 4000) * 2;
const OTHER = P + 1; // a second company
const DIV = P, CASH = P, BANK = P;
const MONTH = "2026-11";
const user = { id: 1, legal_business_id: P };
let pool, core, owner, ops;
let nextEmp = P * 10;

async function cleanup() {
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const b of [P, OTHER]) {
    for (const t of ["acct_operation_keys", "acct_expense_payments", "acct_expense_shares", "acct_expenses", "acct_document_sequences", "acct_salary_payments",
      "acct_payslips", "acct_statutory_remittances", "acct_employees", "acct_owner_money", "acct_cash_closings", "acct_cash_accounts", "acct_bank_accounts",
      "acct_divisions", "acct_audit_events"]) {
      await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [b]).catch((e) => { if (e.code !== "ER_NO_SUCH_TABLE") throw e; });
    }
    await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [b]);
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
}

const today = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 8 });
  core = await import("../src/lib/payroll/pay-core.ts");
  owner = await import("../src/lib/owner-money-save.ts");
  ops = await import("../src/lib/operation-keys.ts");
  await cleanup();
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?), (?, ?)", [P, `Payroll ${P}`, OTHER, `Other ${OTHER}`]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name) VALUES (?, ?, 'PY', 'Payroll division')", [DIV, P]);
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, division_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status)
                    VALUES (?, ?, ?, ?, 'Counter', 'SHOP_CASH', 'Staff', 1, 1, 'ACTIVE')`, [CASH, P, DIV, `PY${P}`]);
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, can_send)
     VALUES (?, ?, 'BUSINESS', 'Ours', 'Us', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE', 1)`, [BANK, P, `fp-py-${P}`]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) { await cleanup(); await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

/** Sets the drawer's last count (today, saved now) to this many rupees, so earlier tests' cash payments are
 *  inside it; then waits a second so the payments of this test come after it. */
async function drawerHolds(rupees) {
  await pool.query("DELETE FROM acct_cash_closings WHERE legal_business_id = ?", [P]);
  await pool.query(`INSERT INTO acct_cash_closings (legal_business_id, cash_account_id, closing_date, opening_amount, cash_in, cash_out, expected_amount, counted_amount, difference, closed_at, closed_by)
                    VALUES (?, ?, ?, 0, ?, 0, ?, ?, 0, NOW(), 1)`, [P, CASH, today(), rupees, rupees, rupees]);
  await new Promise((r) => setTimeout(r, 1100));
}

/** A person with a draft payslip for MONTH (gross and net in rupees; statutory shares optional). */
async function draft(name, gross, net = gross, x = {}) {
  const emp = ++nextEmp;
  await pool.query("INSERT INTO acct_employees (id, legal_business_id, full_name, monthly_salary, division_id, created_by) VALUES (?, ?, ?, ?, ?, 1)", [emp, P, name, gross, DIV]);
  const [r] = await pool.query(
    `INSERT INTO acct_payslips (legal_business_id, employee_id, salary_month, status, monthly_salary, days_in_month, paid_days, gross, net_pay, emp_pf, er_epf, detail_json, created_by, salary_expense_id, employer_expense_id)
     VALUES (?, ?, ?, ?, ?, 30, 30, ?, ?, ?, ?, '{}', 1, ?, ?)`,
    [P, emp, MONTH, x.status ?? "DRAFT", gross, gross, net, x.empPf ?? 0, x.erPf ?? 0, x.salaryExpense ?? null, x.employerExpense ?? null]);
  return { emp, id: r.insertId, name };
}
const pay = (ids, x = {}) => core.payPayslipsCore(x.pool ?? pool, user, { month: MONTH, ids, kind: "CASH", accountId: CASH, how: "CASH", ...x });
const salaryExpenses = async (name) => Number((await pool.query("SELECT COUNT(*) AS n FROM acct_expenses WHERE legal_business_id = ? AND category = 'SALARY' AND payee_name = ? AND status <> 'VOID'", [P, name]))[0][0].n);
const lowestDrawer = async () => {
  const { drawerCashCheck } = await import("../src/lib/cash-deposit.ts");
  const c = await pool.getConnection();
  try { await c.beginTransaction(); const r = await drawerCashCheck(c, P, CASH, today(), today()); await c.commit(); return r; } finally { c.release(); }
};

test("D18 payroll: two salary runs for the same people at the same moment pay each person once", { skip: !enabled }, async () => {
  await drawerHolds(100000);
  const a = await draft(`Two runs A ${randomUUID().slice(0, 4)}`, 5000), b = await draft(`Two runs B ${randomUUID().slice(0, 4)}`, 4000);
  const [r1, r2] = await Promise.all([pay([a.id, b.id]), pay([b.id, a.id])]);
  const paid = [...r1.paid, ...r2.paid].sort();
  assert.deepEqual(paid, [a.name, b.name].sort(), JSON.stringify([r1, r2]));
  assert.equal([...r1.notPaid, ...r2.notPaid].filter((x) => /already paid/.test(x)).length, 2, "the other run says already paid");
  assert.equal(await salaryExpenses(a.name), 1);
  assert.equal(await salaryExpenses(b.name), 1);
  assert.equal(Number((await pool.query("SELECT COUNT(*) AS n FROM acct_salary_payments WHERE legal_business_id = ? AND employee_id IN (?, ?)", [P, a.emp, b.emp]))[0][0].n), 2);
});

test("D18 payroll: a salary and a cash withdrawal from the same drawer at the same moment cannot take more than it holds", { skip: !enabled }, async () => {
  await drawerHolds(10000);
  await pool.query("DELETE FROM acct_payslips WHERE legal_business_id = ? AND status = 'DRAFT'", [P]);
  const s = await draft(`Race salary ${randomUUID().slice(0, 4)}`, 6000);
  const withdrawal = { direction: "OUT", amount: 600_000n, date: today(), note: "", reference: "", kind: "CASH", accountId: CASH, how: "CASH",
    place: { divisionId: null, branchId: null }, separate: false, ownerAccountId: null, opKey: ops.formKey(randomUUID()) };
  const [salary, out] = await Promise.all([pay([s.id]), owner.saveOwnerMoneyCore(pool, user, withdrawal)]);
  const salaryPaid = salary.paid.length === 1, withdrawn = out.outcome === "saved";
  assert.equal(Number(salaryPaid) + Number(withdrawn), 1, `exactly one fits: ${JSON.stringify({ salary, out })}`);
  const after = await lowestDrawer();
  assert.ok(after.lowest >= 0n, `the drawer never goes below nothing (lowest ${after.lowest})`);
  assert.equal(after.lowest, 400000n, "₹10,000 − ₹6,000 = ₹4,000 left");
});

test("D18 payroll: a partly completed run reports paid, not paid and still unpaid separately", { skip: !enabled }, async () => {
  await drawerHolds(100000);
  await pool.query("DELETE FROM acct_payslips WHERE legal_business_id = ? AND status = 'DRAFT'", [P]);
  const a = await draft(`Part A ${randomUUID().slice(0, 4)}`, 3000), zero = await draft(`Part Zero ${randomUUID().slice(0, 4)}`, 0, 0), c = await draft(`Part C ${randomUUID().slice(0, 4)}`, 2000);
  const r = await pay([a.id, zero.id]);
  assert.deepEqual(r.paid, [a.name]);
  assert.equal(r.notPaid.length, 1); assert.match(r.notPaid[0], new RegExp(`${zero.name}: no salary`));
  assert.equal(r.stillUnpaid, 2, "the zero one and C are still to be paid");
  const words = core.payResultWords(r);
  assert.equal(words.ok, false);
  assert.match(words.text, /Paid: .*Not paid: .*Still to be paid this month: 2\./);
  assert.equal(await salaryExpenses(c.name), 0);
});

test("D18 payroll: the commit's reply is lost -> read again and told paid (confirmed), never paid twice", { skip: !enabled }, async () => {
  await drawerHolds(100000);
  const a = await draft(`Lost reply ${randomUUID().slice(0, 4)}`, 2500);
  const lossy = { getConnection: async () => { const c = await pool.getConnection(); return new Proxy(c, { get(t, k) {
    if (k === "commit") return async () => { await t.commit(); throw Object.assign(new Error("Connection lost: The server closed the connection."), { code: "PROTOCOL_CONNECTION_LOST" }); };
    const v = t[k]; return typeof v === "function" ? v.bind(t) : v; } }); }, query: (...a) => pool.query(...a) };
  const r = await pay([a.id], { pool: lossy });
  assert.deepEqual(r.paid, [`${a.name} (confirmed after a connection problem)`], JSON.stringify(r));
  assert.deepEqual(r.notPaid, []);
  const again = await pay([a.id]);
  assert.match(again.notPaid[0] ?? "", /already paid/);
  assert.equal(await salaryExpenses(a.name), 1);
});

// ---- Statutory dues ----
async function salaryExpense(biz, amount, x = {}) {
  const [r] = await pool.query(
    `INSERT INTO acct_expenses (legal_business_id, expense_no, expense_date, category, description, payee_name, amount, created_by, status, division_id, allocation_level)
     VALUES (?, ?, '2026-11-30', ?, 'Salary', 'Staff', ?, 1, ?, ?, 'DIVISION')`, [biz, `SAL-${randomUUID().slice(0, 8)}`, x.category ?? "SALARY", amount, x.status ?? "CONFIRMED", DIV]);
  return r.insertId;
}
const remit = () => core.remitStatutoryCore(pool, user, { month: MONTH, statute: "PF", challan: "CH-1", paidOn: today(), kind: "BANK", accountId: BANK, how: "BANK_TRANSFER" });
const remittances = async () => Number((await pool.query("SELECT COUNT(*) AS n FROM acct_statutory_remittances WHERE legal_business_id = ?", [P]))[0][0].n);
const marked = async () => Number((await pool.query("SELECT COUNT(*) AS n FROM acct_payslips WHERE legal_business_id = ? AND pf_remittance_id IS NOT NULL", [P]))[0][0].n);
const resetPf = async () => { await pool.query("UPDATE acct_payslips SET status = 'DRAFT' WHERE legal_business_id = ? AND status = 'PAID' AND pf_remittance_id IS NULL", [P]); };

test("D18 statutory regression: a share whose salary expense is missing, cancelled, of another company or the wrong kind stops the whole remittance", { skip: !enabled }, async () => {
  await resetPf();
  const goodExp = await salaryExpense(P, 10000);
  await draft(`PF good ${randomUUID().slice(0, 4)}`, 10000, 8800, { status: "PAID", empPf: 1200, salaryExpense: goodExp });
  const r0 = await remittances(), m0 = await marked();
  const cases = [
    ["missing", null, /expense this PF belongs to is missing/],
    ["cancelled", await salaryExpense(P, 9000, { status: "VOID" }), /was cancelled/],
    ["other company", await salaryExpense(OTHER, 9000), /not in this company's books/],
    ["wrong kind", await salaryExpense(P, 9000, { category: "RENT" }), /not a salary expense/],
  ];
  for (const [what, expenseId, words] of cases) {
    const bad = await draft(`PF bad ${what} ${randomUUID().slice(0, 4)}`, 9000, 7920, { status: "PAID", empPf: 1080, salaryExpense: expenseId });
    const r = await remit();
    assert.equal(r.ok, false, what); assert.match(r.message, words, what);
    assert.equal(await remittances(), r0, `${what}: no remittance`);
    assert.equal(await marked(), m0, `${what}: no payslip marked remitted`);
    assert.equal(Number((await pool.query("SELECT COUNT(*) AS n FROM acct_expense_payments WHERE legal_business_id = ? AND expense_id = ?", [P, goodExp]))[0][0].n), 0, `${what}: the good share was not paid either`);
    await pool.query("UPDATE acct_payslips SET status = 'DRAFT' WHERE id = ?", [bad.id]); // out of the way for the next case
  }
});

test("D18 statutory: a sound remittance: liability = payments = bank movement = remittance; then nothing is owing", { skip: !enabled }, async () => {
  const r = await remit();
  assert.equal(r.ok, true, JSON.stringify(r));
  const [[rem]] = await pool.query("SELECT amount FROM acct_statutory_remittances WHERE id = ?", [r.remittanceId]);
  const [[pays]] = await pool.query("SELECT COUNT(*) AS n, SUM(amount) AS total, SUM(bank_account_id = ? AND payment_method = 'BANK_TRANSFER') AS bank FROM acct_expense_payments WHERE legal_business_id = ? AND payment_reference = 'CH-1' AND status = 'RECORDED'", [BANK, P]);
  assert.equal(String(rem.amount), "1200.00");
  assert.equal(String(pays.total), "1200.00");
  assert.equal(Number(pays.n), 1); assert.equal(Number(pays.bank), 1);
  const again = await remit();
  assert.equal(again.ok, false); assert.match(again.message, /Nothing is owing/);
});

test("D18 statutory: a share larger than is still owing on its expense (already paid elsewhere) stops the remittance", { skip: !enabled }, async () => {
  const exp = await salaryExpense(P, 5000);
  await pool.query(`INSERT INTO acct_expense_payments (legal_business_id, expense_id, payment_date, payment_method, payment_source, bank_account_id, amount, status, created_by)
                    VALUES (?, ?, '2026-12-01', 'BANK_TRANSFER', 'BUSINESS_BANK', ?, 4500, 'RECORDED', 1)`, [P, exp, BANK]);
  await draft(`PF overpaid ${randomUUID().slice(0, 4)}`, 5000, 4400, { status: "PAID", empPf: 600, salaryExpense: exp });
  const r0 = await remittances();
  const r = await remit();
  assert.equal(r.ok, false); assert.match(r.message, /less is still owing/);
  assert.equal(await remittances(), r0);
});
