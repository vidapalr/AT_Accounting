// Author: Ravi Shanker Vidapalapati
// Created (23 Dec 2026, tracker 4.10): through the real routines on a real test database.
// 1. The entries behind each budget figure add up to the figure (budgetEntries against getProfitReport) for the group,
//    a division, a division's own part, the group office and a branch, also past 500 entries (before: the total was
//    of the first 500 only; a line with only a branch was left out of its division).
// 2. A division's and the group's own budgets are saved with the branch budgets in one step; a wrong amount saves
//    nothing.
// 3. Supplier ageing for the whole list agrees with each supplier's balance and with the statement's own ageing.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 940000 + Math.floor(Math.random() * 4000) * 2;
const D1 = B, D2 = B + 1, BR1 = B, BR2 = B + 1, USER = B, SUP1 = B, SUP2 = B + 1;
const MONTH = "2026-11";
let pool, entries, report, save, ledger, stmt;
let jno = 0;
const A = {};

async function journal(date, lines) {
  const [r] = await pool.query(`INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, journal_no, entry_date, description, created_by, status, source_type, source_id)
     VALUES (?, 1, ?, ?, 'test', ?, 'DRAFT', 'TEST', ?)`, [B, `BA-${B}-${++jno}`, date, USER, jno]);
  await pool.query("INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, debit, credit, division_id, branch_id) VALUES ?",
    [lines.map(([acct, dr, cr, div, br], i) => [r.insertId, B, i + 1, acct, dr, cr, div ?? null, br ?? null])]);
  await pool.query("UPDATE acct_journal_entries SET status = 'POSTED', posted_at = NOW(), posted_by = ? WHERE id = ?", [USER, r.insertId]);
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  entries = await import("../src/lib/budget-entries.ts");
  report = await import("../src/lib/reports/report-data.ts");
  save = await import("../src/lib/budget-save.ts");
  ledger = await import("../src/lib/supplier-ledger.ts");
  stmt = await import("../src/lib/supplier-statement.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [B, `Budget ${B}`]);
  await pool.query("INSERT INTO acct_app_users (id, full_name, email, password_hash, status) VALUES (?, 'Owner', ?, 'x', 'ACTIVE')", [USER, `bud-${B}@t.test`]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name) VALUES (?, ?, 'D1', 'Textiles'), (?, ?, 'D2', 'Footwear')", [D1, B, D2, B]);
  await pool.query("INSERT INTO acct_branches (id, legal_business_id, division_id, branch_code, branch_name) VALUES (?, ?, ?, 'B1', 'Main shop')", [BR1, B, D1]);
  await pool.query("INSERT INTO acct_branches (id, legal_business_id, division_id, branch_code, branch_name) VALUES (?, ?, ?, 'B2', 'Second shop')", [BR2, B, D1]);
  for (const [k, code, type, nb] of [["SALES", "4000", "REVENUE", "CREDIT"], ["CASH", "1000", "ASSET", "DEBIT"], ["RENT", "6100", "EXPENSE", "DEBIT"], ["SETUP", "6900", "EXPENSE", "DEBIT"]]) {
    const [r] = await pool.query(`INSERT INTO acct_chart_of_accounts (legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance) VALUES (?, ?, ?, ?, 'X', ?)`, [B, code, code, type, nb]);
    A[k] = r.insertId;
  }
  // 505 sales at the main shop (more than the 500 listed), each ₹10.
  for (let i = 0; i < 505; i++) await journal(`${MONTH}-${String(1 + (i % 28)).padStart(2, "0")}`, [[A.CASH, 10, 0, D1, BR1], [A.SALES, 0, 10, D1, BR1]]);
  // A sale line with only a branch (no division): counts for its division by the profit report's rule.
  await journal(`${MONTH}-05`, [[A.CASH, 70, 0, null, BR2], [A.SALES, 0, 70, null, BR2]]);
  // Division 1's own (warehouse) rent, Footwear's own sale, a group-office rent, and set-up cost (never in running).
  await journal(`${MONTH}-06`, [[A.RENT, 300, 0, D1, null], [A.CASH, 0, 300, D1, null]]);
  await journal(`${MONTH}-07`, [[A.CASH, 40, 0, D2, null], [A.SALES, 0, 40, D2, null]]);
  await journal(`${MONTH}-08`, [[A.RENT, 900, 0, null, null], [A.CASH, 0, 900, null, null]]);
  await journal(`${MONTH}-09`, [[A.SETUP, 5000, 0, null, null], [A.CASH, 0, 5000, null, null]]);
  // A sale in another month is not counted.
  await journal("2026-12-01", [[A.CASH, 999, 0, D1, BR1], [A.SALES, 0, 999, D1, BR1]]);

  // Suppliers: SUP1 billed 1,000 (100 days ago) and 500 (10 days ago), paid 1,200 (checked) and 50 not yet checked.
  await pool.query("INSERT INTO acct_suppliers (id, legal_business_id, supplier_code, supplier_name, created_by) VALUES (?, ?, 'S1', 'Ravi Silks', ?), (?, ?, 'S2', 'Shoe Co', ?)", [SUP1, B, USER, SUP2, B, USER]);
  const bill = async (id, sup, date, amount) => {
    await pool.query(`INSERT INTO acct_purchase_headers (id, legal_business_id, division_id, supplier_id, purchase_no, invoice_date, received_date, receiving_location_id, created_by, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'POSTED')`, [id, B, D1, sup, `PB-${id}`, date, date, USER]);
    await pool.query(`INSERT INTO acct_purchase_lines (legal_business_id, division_id, purchase_id, line_no, variant_id, quantity, unit_cost, line_amount) VALUES (?, ?, ?, 1, 1, 1, ?, ?)`, [B, D1, id, amount, amount]);
  };
  await bill(B, SUP1, "2026-09-14", 1000);
  await bill(B + 1, SUP1, "2026-12-13", 500);
  await bill(B + 2, SUP2, "2026-12-20", 300);
  const pay = (no, bill, amount, status) => pool.query(`INSERT INTO acct_purchase_payments (legal_business_id, division_id, purchase_id, payment_no, payment_date, amount, payment_method, payment_source, created_by, status)
      VALUES (?, ?, ?, ?, '2026-12-01', ?, 'CASH', 'BUSINESS_CASH', ?, ?)`, [B, D1, bill, no, amount, USER, status]);
  await pay(`PP-${B}-1`, B, 1200, "VERIFIED");
  await pay(`PP-${B}-2`, B + 1, 50, "DRAFT");
  // SUP2: returned goods worth 350 against a 300 bill: the supplier owes us 50.
  await pool.query(`INSERT INTO acct_supplier_returns (legal_business_id, division_id, supplier_id, location_id, return_no, return_date, reason, cost_value, agreed_value, created_by, status)
      VALUES (?, ?, ?, 1, ?, '2026-12-21', 'DAMAGED', 350, 350, ?, 'POSTED')`, [B, D1, SUP2, `SR-${B}`, USER]);
});

after(async () => {
  if (!enabled) return;
  // Clean-up may fail (posted journals keep their user); the connections are closed either way, so the suite ends.
  try {
    for (const t of ["acct_budgets", "acct_place_budgets", "acct_purchase_payments", "acct_purchase_lines", "acct_purchase_headers", "acct_supplier_returns",
      "acct_suppliers", "acct_branches", "acct_divisions", "acct_audit_events"])
      await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [B]).catch(() => undefined);
    await pool.query("DELETE FROM acct_app_users WHERE id = ?", [USER]).catch(() => undefined); // kept when posted journals name it
  } finally {
    await pool.end();
    await (await import("../src/lib/db.ts")).db.end();
  }
});

test("the entries behind every budget figure add up to it, also past 500 entries", { skip: !enabled }, async () => {
  const range = { from: `${MONTH}-01`, to: `${MONTH}-30` };
  const scopes = await report.getProfitReport(pool, B, range.from, range.to);
  const fig = (scope, id) => scopes.find((s) => s.scope === scope && (scope === "GROUP" || (scope === "DIVISION" ? s.divisionId === id : s.branchId === id)))?.figures
    ?? { sales: 0n, runningExpenses: 0n };
  const get = (kind, place) => entries.budgetEntries(pool, B, range, kind, place);
  const R = (n) => BigInt(n) * 100n;

  const main = await get("sales", { kind: "branch", id: BR1 });
  assert.equal(main.count, 505);
  assert.equal(main.rows.length, 500);
  assert.equal(main.total, R(5050));
  assert.equal(main.total, fig("BRANCH", BR1).sales);

  const g = fig("GROUP");
  assert.equal((await get("sales", { kind: "group" })).total, g.sales);
  assert.equal((await get("expenses", { kind: "group" })).total, g.runningExpenses);
  assert.equal(g.runningExpenses, R(1200)); // set-up cost left out

  const d1 = fig("DIVISION", D1);
  assert.equal(d1.sales, R(5120)); // includes the branch-only line
  assert.equal((await get("sales", { kind: "division", id: D1 })).total, d1.sales);
  // Division 1's own = division − its branches, as the budget page shows it.
  const own1 = d1.runningExpenses - fig("BRANCH", BR1).runningExpenses - fig("BRANCH", BR2).runningExpenses;
  assert.equal((await get("expenses", { kind: "divisionOwn", id: D1 })).total, own1);
  assert.equal(own1, R(300));
  assert.equal((await get("sales", { kind: "divisionOwn", id: D1 })).total, 0n);
  // A division with no branches: all of it is its own.
  assert.equal((await get("sales", { kind: "divisionOwn", id: D2 })).total, fig("DIVISION", D2).sales);
  // Group office = group − all divisions.
  const officeSpent = g.runningExpenses - fig("DIVISION", D1).runningExpenses - fig("DIVISION", D2).runningExpenses;
  assert.equal((await get("expenses", { kind: "groupOwn" })).total, officeSpent);
  assert.equal(officeSpent, R(900));
});

// 31 Dec 2026 (review D35-05): the form carries every box the page shows (empty is ""), and the version it was opened
// with; full() builds that the way the page does, for the branches and divisions there are now.
async function full(v = {}) {
  const [br] = await pool.query("SELECT id FROM acct_branches WHERE legal_business_id = ?", [B]);
  const [dv] = await pool.query("SELECT id FROM acct_divisions WHERE legal_business_id = ?", [B]);
  const boxes = { own_budgets: "1", sales_group: "", exp_group: "" };
  for (const b of br) { boxes[`sales_${b.id}`] = ""; boxes[`exp_${b.id}`] = ""; }
  for (const d of dv) { boxes[`sales_div${d.id}`] = ""; boxes[`exp_div${d.id}`] = ""; }
  const all = { ...boxes, ...v };
  return { form: (k) => (k in all ? all[k] : null), version: await save.budgetVersion(pool, B, MONTH) };
}
const saveWith = async (f) => save.saveBudgets(pool, B, USER, MONTH, f.form, f.version);

test("own budgets save with branch budgets in one step; a wrong amount saves nothing", { skip: !enabled }, async () => {
  const bad = await saveWith(await full({ [`sales_${BR1}`]: "1000", [`exp_div${D1}`]: "abc" }));
  assert.deepEqual(bad, { ok: false, reason: "invalid" });
  const [none] = await pool.query("SELECT COUNT(*) AS n FROM acct_budgets WHERE legal_business_id = ?", [B]);
  assert.equal(Number(none[0].n), 0);
  const ok = await saveWith(await full({ [`sales_${BR1}`]: "1,000", [`exp_div${D1}`]: "250.50", exp_group: "800" }));
  assert.deepEqual(ok, { ok: true });
  const own = await save.loadPlaceBudgets(pool, B, MONTH);
  assert.deepEqual(own.get(`DIVISION:${D1}`), { sales: 0n, expenses: 25050n });
  assert.deepEqual(own.get("GROUP:0"), { sales: 0n, expenses: 80000n });
  assert.deepEqual(own.get(`DIVISION:${D2}`), { sales: 0n, expenses: 0n }, "an empty box is no budget");
  // Saving again changes, never duplicates.
  assert.deepEqual(await saveWith(await full({ exp_group: "900" })), { ok: true });
  const [rows] = await pool.query("SELECT COUNT(*) AS n FROM acct_place_budgets WHERE legal_business_id = ? AND budget_level = 'GROUP'", [B]);
  assert.equal(Number(rows[0].n), 1);
  assert.deepEqual((await save.loadPlaceBudgets(pool, B, MONTH)).get("GROUP:0"), { sales: 0n, expenses: 90000n });
  const [h] = await pool.query("SELECT COUNT(*) AS n FROM acct_audit_events WHERE legal_business_id = ? AND action = 'BUDGETS_SAVED'", [B]);
  assert.equal(Number(h[0].n), 2);
});

// Author: Ravi Shanker Vidapalapati
// Created (31 Dec 2026, review D35-05): an old budget form never overwrites a newer budget. Each failed on fc8183c /
// 1784589 (the old form wrote zero over the other owner's figure).
test("D35-05: a form opened before another owner saved is refused; their figure stays", { skip: !enabled }, async () => {
  const old = await full({ [`sales_${BR2}`]: "5000" });        // owner A opens the page
  assert.deepEqual(await saveWith(await full({ exp_group: "1234" })), { ok: true }); // owner B saves meanwhile
  assert.deepEqual(await saveWith(old), { ok: false, reason: "changed" });
  assert.deepEqual((await save.loadPlaceBudgets(pool, B, MONTH)).get("GROUP:0"), { sales: 0n, expenses: 123400n }, "B's figure kept");
  const [[b2]] = await pool.query("SELECT COUNT(*) AS n FROM acct_budgets WHERE legal_business_id = ? AND branch_id = ? AND sales_target = 500000", [B, BR2]);
  assert.equal(Number(b2.n), 0, "nothing of A's form was saved");
  assert.deepEqual(await saveWith({ form: old.form, version: null }), { ok: false, reason: "changed" }, "no version: refused");
});

test("D35-05: a division added after the form was opened: the old form is refused, never zeroing the new budget", { skip: !enabled }, async () => {
  const old = await full({ exp_group: "1234" });
  const D3 = B + 2;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name) VALUES (?, ?, 'D3', 'Third')", [D3, B]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  try {
    // Owner B sets the new division's budget.
    assert.deepEqual(await saveWith(await full({ [`exp_div${D3}`]: "700", exp_group: "1234" })), { ok: true });
    assert.deepEqual(await saveWith(old), { ok: false, reason: "changed" });
    assert.deepEqual((await save.loadPlaceBudgets(pool, B, MONTH)).get(`DIVISION:${D3}`), { sales: 0n, expenses: 70000n });
    // Even with the right version, a form missing a box the page now shows is refused (not read as 0).
    const now = await full({ exp_group: "1234" });
    const missing = { form: (k) => (k === `exp_div${D3}` || k === `sales_div${D3}` ? null : now.form(k)), version: now.version };
    assert.deepEqual(await saveWith(missing), { ok: false, reason: "changed" });
    assert.deepEqual((await save.loadPlaceBudgets(pool, B, MONTH)).get(`DIVISION:${D3}`), { sales: 0n, expenses: 70000n });
  } finally {
    await pool.query("DELETE FROM acct_place_budgets WHERE legal_business_id = ? AND division_id = ?", [B, D3]);
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    await pool.query("DELETE FROM acct_divisions WHERE id = ?", [D3]);
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  }
});

test("D35-05: two owners saving the same opened page at once: one saves, the other is refused", { skip: !enabled }, async () => {
  const a = await full({ exp_group: "1111" });
  const b = await full({ exp_group: "2222" });
  const both = await Promise.all([saveWith(a), saveWith(b)]);
  assert.equal(both.filter((r) => r.ok).length, 1, JSON.stringify(both));
  assert.equal(both.filter((r) => !r.ok && r.reason === "changed").length, 1);
  const g = (await save.loadPlaceBudgets(pool, B, MONTH)).get("GROUP:0").expenses;
  assert.ok(g === 111100n || g === 222200n);
});

test("supplier ageing for the list agrees with balances and with each statement", { skip: !enabled }, async () => {
  const today = "2026-12-23";
  const [ages, balances] = await Promise.all([ledger.loadSupplierAgeing(pool, B, today), ledger.loadSupplierBalances(pool, B)]);
  const a1 = ages.get(SUP1);
  // 1,200 paid goes against the oldest (1,000) bill, then 200 of the 500: 300 left, 10 days old. The unchecked 50 is not counted.
  assert.deepEqual([a1.upTo30, a1.from31to60, a1.from61to90, a1.over90, a1.totalDue], [30000n, 0n, 0n, 0n, 30000n]);
  assert.equal(a1.totalDue, balances.get(SUP1).balance);
  const a2 = ages.get(SUP2);
  assert.equal(a2.totalDue, 0n);
  assert.equal(a2.unusedCredit, 5000n);
  assert.equal(-a2.unusedCredit, balances.get(SUP2).balance);
  // Same as the supplier's own statement.
  for (const id of [SUP1, SUP2]) {
    const ev = await ledger.loadSupplierEvents(pool, B, id);
    const bills = ev.filter((e) => e.kind === "BILL").map((e) => ({ date: e.date, amount: e.amount }));
    const red = ev.reduce((s, e) => (e.kind === "PAYMENT" || e.kind === "RETURN" ? s + e.amount : e.kind === "REFUND" ? s - e.amount : s), 0n);
    assert.deepEqual(stmt.ageDues(bills, red, today), ages.get(id));
  }
});
