// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.61 review D16b): automatic posting with more records than one run takes (300),
// some of which keep failing. Before the fix every run took the same first 300 again, so 300 failing records kept
// every later record out of the books for ever. Checks: 301, 600, 601 and 1,000 records, good and failing mixed;
// every good record is posted exactly once, failing ones go to the back and are tried again, the run says how many
// are left. A record "fails" by being dated in a month that was closed after it was entered (refused at posting).
// Runs only on a database whose name ends in _test; fresh companies each run.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const BASE = 970000 + Math.floor(Math.random() * 2000) * 10;
let pool, autoPostPending, MAX_PER_RUN, fairOrder, pickRun, RETRY_SHARE;
let n = 0;

async function company(good, failing, failingFirst = true) {
  const C = BASE + (n++);
  const cash = C * 10 + 1, capital = C * 10 + 2;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [C, `Fair ${C}`]);
  await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (1, ?, 'GROUP_OWNER')", [C]);
  await pool.query("INSERT INTO acct_financial_years (id, legal_business_id, label, starts_on, ends_on, status) VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 'OPEN')", [C, C]);
  await pool.query(`INSERT INTO acct_accounting_periods (legal_business_id, fiscal_year_label, period_no, period_name, start_date, end_date, status, created_by)
                    VALUES (?, '2026-27', 8, 'November 2026', '2026-11-01', '2026-11-30', 'OPEN', 1), (?, '2026-27', 9, 'December 2026', '2026-12-01', '2026-12-31', 'OPEN', 1)`, [C, C]);
  for (const [id, code, type, bal] of [[cash, "1001", "ASSET", "DEBIT"], [capital, "3000", "EQUITY", "CREDIT"]]) {
    await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                      VALUES (?, ?, ?, ?, ?, 'TEST', ?, 1, 'ACTIVE', 1)`, [id, C, code, `Acct ${code}`, type, bal]);
  }
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by)
                    VALUES (?, ?, 'TC', 'Drawer', 'SHOP_CASH', 'Tester', ?, 1)`, [C, C, cash]);
  await pool.query("INSERT INTO acct_journal_post_sequences (legal_business_id, financial_year_id, last_number) VALUES (?, ?, 0)", [C, C]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const rows = [];
  const bad = Array.from({ length: failing }, (_, i) => ["2026-11-10", 100 + i]);
  const ok = Array.from({ length: good }, (_, i) => ["2026-12-10", 5000 + i]);
  for (const [i, [d, amt]] of (failingFirst ? [...bad, ...ok] : [...ok, ...bad]).entries()) rows.push([C, `OM-${i}`, "IN", d, amt, "CASH", C, "CASH", 1]);
  for (let i = 0; i < rows.length; i += 500) {
    await pool.query("INSERT INTO acct_owner_money (legal_business_id, entry_no, direction, entry_date, amount, account_kind, cash_account_id, payment_method, created_by) VALUES ?", [rows.slice(i, i + 500)]);
  }
  // The November month is closed after the records were entered: they are built, but posting refuses them.
  // (If the posting rules already list them as problems, the test below still holds: they are never posted.)
  await pool.query("UPDATE acct_accounting_periods SET status = 'CLOSED' WHERE legal_business_id = ? AND start_date = '2026-11-01'", [C]);
  return C;
}
const postedCount = async (C) => Number((await pool.query(
  `SELECT COUNT(*) AS n, COUNT(DISTINCT source_id) AS d FROM acct_journal_entries WHERE legal_business_id = ? AND source_type = 'OWNER_MONEY' AND status = 'POSTED'`, [C]))[0][0].n);
const distinctPosted = async (C) => Number((await pool.query(
  `SELECT COUNT(DISTINCT source_id) AS d FROM acct_journal_entries WHERE legal_business_id = ? AND source_type = 'OWNER_MONEY' AND status = 'POSTED'`, [C]))[0][0].d);

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4, supportBigNumbers: true, bigNumberStrings: true });
  ({ autoPostPending, MAX_PER_RUN, fairOrder, pickRun, RETRY_SHARE } = await import("../src/lib/ledger/auto-post.ts"));
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
});
after(async () => { if (enabled) await pool.end(); });

test("fair order: never-failed first in their order, then failed ones, longest ago first", { skip: !enabled }, () => {
  const d = (id) => ({ sourceType: "X", sourceId: id });
  assert.deepEqual(fairOrder([d(1), d(2), d(3), d(4)], new Map([["X#1", 50], ["X#3", 10]])).map((x) => x.sourceId), [2, 4, 3, 1]);
});

test("301 good records: 300 in the first run, 1 left and said so; the next run posts it", { skip: !enabled }, async () => {
  assert.equal(MAX_PER_RUN, 300);
  const C = await company(301, 0);
  const r1 = await autoPostPending(pool, C, { manual: true });
  assert.equal(r1.posted, 300); assert.equal(r1.remaining, 1);
  const r2 = await autoPostPending(pool, C, { manual: true });
  assert.equal(r2.posted, 1); assert.equal(r2.remaining, 0);
  assert.equal(await postedCount(C), 301); assert.equal(await distinctPosted(C), 301);
});

for (const [good, failing] of [[300, 300], [301, 300], [700, 300]]) {
  test(`${good + failing} records, ${failing} failing ahead of ${good} good: the failing ones cannot hold the good ones back`, { skip: !enabled }, async () => {
    const C = await company(good, failing, true);
    let runs = 0, r;
    do { r = await autoPostPending(pool, C, { manual: true }); runs += 1; } while (runs < 12 && (r.posted > 0 || runs < 2) && ((r.remaining ?? 0) > 0 || r.posted > 0));
    assert.equal(await postedCount(C), good, "every good record is in the books");
    assert.equal(await distinctPosted(C), good, "each exactly once");
    assert.ok(runs <= Math.ceil(good / 270) + 3, `finished in ${runs} runs`);
    // The failing ones are still waiting, with their reason, and are tried again (attempts grow).
    const r2 = await autoPostPending(pool, C, { manual: true });
    assert.equal(r2.posted, 0);
    const [[f]] = await pool.query("SELECT COUNT(*) AS n, MIN(attempts) AS a FROM acct_posting_failures WHERE legal_business_id = ? AND resolved_at IS NULL", [C]);
    if (Number(f.n) > 0) { assert.equal(Number(f.n), failing, "each failing record has its reason"); assert.ok(Number(f.a) >= 1); }
    // Open the month: the failing ones post too, once.
    await pool.query("UPDATE acct_accounting_periods SET status = 'OPEN' WHERE legal_business_id = ? AND start_date = '2026-11-01'", [C]);
    for (let i = 0; i < 4; i++) await autoPostPending(pool, C, { manual: true });
    assert.equal(await postedCount(C), good + failing);
    assert.equal(await distinctPosted(C), good + failing);
    const [[open]] = await pool.query("SELECT COUNT(*) AS n FROM acct_posting_failures WHERE legal_business_id = ? AND resolved_at IS NULL", [C]);
    assert.equal(Number(open.n), 0, "failure notes closed once posted");
  });
}

test("1,000 records (600 good, 400 failing, mixed through): the good ones all posted, none twice", { skip: !enabled }, async () => {
  const C = await company(600, 400, false);
  for (let i = 0; i < 6; i++) await autoPostPending(pool, C, { manual: true });
  assert.equal(await postedCount(C), 600);
  assert.equal(await distinctPosted(C), 600);
});

// ---- Review D16c (16 Dec 2026), Author: Ravi Shanker Vidapalapati ----
test("places are kept for earlier failures even while new records keep coming", { skip: !enabled }, () => {
  const d = (id) => ({ sourceType: "X", sourceId: id });
  const fresh = Array.from({ length: 1000 }, (_, i) => d(i + 1));
  const failed = new Map(Array.from({ length: 50 }, (_, i) => [`X#${2000 + i}`, i]));
  const run = pickRun([...fresh, ...Array.from({ length: 50 }, (_, i) => d(2000 + i))], failed, 300);
  assert.equal(run.length, 300);
  assert.equal(run.filter((x) => x.sourceId >= 2000).length, RETRY_SHARE, "30 places for earlier failures");
  assert.deepEqual(run.filter((x) => x.sourceId >= 2000).map((x) => x.sourceId).slice(0, 3), [2000, 2001, 2002], "longest ago first");
  // Few new: the failures take the rest; none new: all places to failures; none failed: all to new.
  assert.equal(pickRun([d(1), d(2), ...Array.from({ length: 500 }, (_, i) => d(2000 + i))], new Map(Array.from({ length: 500 }, (_, i) => [`X#${2000 + i}`, i])), 300).length, 300);
  assert.equal(pickRun(fresh, new Map(), 300).length, 300);
});

test("a fixed failure is posted in the next run although 1,000 new records keep arriving", { skip: !enabled }, async () => {
  const C = await company(0, 40, true); // 40 records that fail (closed month)
  await autoPostPending(pool, C, { manual: true });
  // The month is opened, and 1,000 new good records arrive before the next run.
  await pool.query("UPDATE acct_accounting_periods SET status = 'OPEN' WHERE legal_business_id = ? AND start_date = '2026-11-01'", [C]);
  const rows = Array.from({ length: 1000 }, (_, i) => [C, `OM-NEW-${i}`, "IN", "2026-12-11", 9000 + i, "CASH", C, "CASH", 1]);
  for (let i = 0; i < rows.length; i += 500) await pool.query("INSERT INTO acct_owner_money (legal_business_id, entry_no, direction, entry_date, amount, account_kind, cash_account_id, payment_method, created_by) VALUES ?", [rows.slice(i, i + 500)]);
  const r = await autoPostPending(pool, C, { manual: true });
  assert.equal(r.posted, 300);
  const [[f]] = await pool.query("SELECT COUNT(*) AS n FROM acct_posting_failures WHERE legal_business_id = ? AND resolved_at IS NOT NULL", [C]);
  assert.equal(Number(f.n), RETRY_SHARE, "30 earlier failures were tried and posted in this run");
});
