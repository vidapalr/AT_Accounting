// Author: Ravi Shanker Vidapalapati
// Created (31 Dec 2026, phase 1 financial integrity; owner 31 Dec 18:02 on Accounting health): through the real
// routines on a real test database.
// 1. Cash and bank against the books: money the Account Balances page does not list (owner money) is set aside, a
//    correction is counted with the record it corrected, and only what is left unexplained is a difference, with the
//    record that causes it named. On 5cee86a this account showed the whole owner money as a difference and no record.
// 2. "Could not be posted": a record posted afterwards by any screen is no longer listed, and posting marks its note
//    solved. On 5cee86a it stayed listed.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const C = 9900000 + Math.floor(Math.random() * 100000) * 2;
const ACC = { cash: C * 10 + 1, capital: C * 10 + 2, adv: C * 10 + 3 };
const DRAWER = C;
let pool, appDb, getCashTieOut, openPostingFailures, buildLedgerDrafts, postDrafts;

async function postNow() {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const built = await buildLedgerDrafts(conn, C);
    const r = await postDrafts(conn, { businessId: C, userId: 1, drafts: built.drafts, chart: built.chart, auditAction: "TEST_POSTED" });
    await conn.commit();
    return r;
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}
let jn = 0;
/** A posted journal written by hand (as another screen, or an older version, would have left it). */
async function journal(type, id, cashPaise, other = ACC.adv) {
  const amt = (Math.abs(cashPaise) / 100).toFixed(2);
  const [ins] = await pool.query(
    `INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, accounting_period_id, journal_no, entry_date, description, source_type, source_id, status, created_by)
     VALUES (?, ?, ?, ?, '2026-12-10', 'test', ?, ?, 'DRAFT', 1)`, [C, C, C, `HT-${C}-${++jn}`, type, id]);
  const cashDr = cashPaise > 0;
  await pool.query("INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, debit, credit) VALUES (?, ?, 1, ?, ?, ?), (?, ?, 2, ?, ?, ?)",
    [ins.insertId, C, ACC.cash, cashDr ? amt : "0.00", cashDr ? "0.00" : amt, ins.insertId, C, other, cashDr ? "0.00" : amt, cashDr ? amt : "0.00"]);
  await pool.query("UPDATE acct_journal_entries SET status = 'POSTED', posted_at = NOW(), posted_by = 1 WHERE id = ?", [ins.insertId]);
  return ins.insertId;
}
async function reverse(originalId, type, id, cashPaise) {
  const rid = await journal("JOURNAL_REVERSAL", originalId, -cashPaise);
  await pool.query("INSERT INTO acct_journal_reversals (legal_business_id, original_journal_id, reversal_journal_id, reversal_reason, reversed_by) VALUES (?, ?, ?, 'test', 1)", [C, originalId, rid]);
  return rid;
}
async function advance(no, amount) {
  const [r] = await pool.query(
    `INSERT INTO acct_staff_advances (legal_business_id, employee_id, advance_no, given_on, amount, paid_from, cash_account_id, payment_method, created_by)
     VALUES (?, 1, ?, '2026-12-10', ?, 'CASH', ?, 'CASH', 1)`, [C, no, amount, DRAWER]);
  return r.insertId;
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6, supportBigNumbers: true, bigNumberStrings: true });
  appDb = (await import("../src/lib/db.ts")).db;
  ({ getCashTieOut } = await import("../src/lib/reports/cash-tieout.ts"));
  ({ openPostingFailures } = await import("../src/lib/ledger/posting-failures.ts"));
  ({ buildLedgerDrafts } = await import("../src/lib/ledger/source-events.ts"));
  ({ postDrafts } = await import("../src/lib/ledger/post-drafts.ts"));
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [C, `Trace ${C}`]);
  await pool.query("INSERT INTO acct_financial_years (id, legal_business_id, label, starts_on, ends_on, status) VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 'OPEN')", [C, C]);
  await pool.query(`INSERT INTO acct_accounting_periods (id, legal_business_id, fiscal_year_label, period_no, period_name, start_date, end_date, status, created_by)
                    VALUES (?, ?, '2026-27', 9, 'December 2026', '2026-12-01', '2026-12-31', 'OPEN', 1)`, [C, C]);
  for (const [id, code, type, bal] of [[ACC.cash, "1001", "ASSET", "DEBIT"], [ACC.capital, "3000", "EQUITY", "CREDIT"], [ACC.adv, "1300", "ASSET", "DEBIT"]]) {
    await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                      VALUES (?, ?, ?, ?, ?, 'TEST', ?, 1, 'ACTIVE', 1)`, [id, C, code, `Acct ${code}`, type, bal]);
  }
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by)
                    VALUES (?, ?, 'TC', 'Trace drawer', 'SHOP_CASH', 'Tester', ?, 1)`, [DRAWER, C, ACC.cash]);
  await pool.query("INSERT INTO acct_journal_post_sequences (legal_business_id, financial_year_id, last_number) VALUES (?, ?, 0)", [C, C]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => {
  if (!enabled) return;
  try {
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const t of ["acct_journal_reversals", "acct_journal_lines", "acct_journal_entries", "acct_posting_failures", "acct_owner_money", "acct_staff_advances",
      "acct_cash_accounts", "acct_chart_of_accounts", "acct_journal_post_sequences", "acct_accounting_periods", "acct_financial_years", "acct_audit_events"])
      await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [C]).catch(() => undefined);
    await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [C]).catch(() => undefined);
  } finally { await pool.end(); await appDb.end(); }
});

test("owner money is set aside, a correction counts with its record, and only the unexplained record is a difference", { skip: !enabled }, async () => {
  // ₹1,000 owner money put into the drawer (a kind the Account Balances page does not list), posted the normal way.
  await pool.query(`INSERT INTO acct_owner_money (legal_business_id, entry_no, direction, entry_date, amount, account_kind, cash_account_id, payment_method, created_by)
                    VALUES (?, 'OM-HT1', 'IN', '2026-12-10', '1000.00', 'CASH', ?, 'CASH', 1)`, [C, DRAWER]);
  await postNow();
  // Staff advance A1 ₹300: in the books once, plus an older wrong copy that was reversed (a correction).
  const a1 = await advance("ADV-HT1", "300.00");
  await journal("STAFF_ADVANCE", a1, -30000);
  const wrong = await journal("STAFF_ADVANCE", a1, -45000);
  await reverse(wrong, "STAFF_ADVANCE", a1, -45000);
  // Staff advance A2 ₹200: in the records, never in the books.
  const a2 = await advance("ADV-HT2", "200.00");

  const row = (await getCashTieOut(appDb, C)).find((r) => r.key === `CASH:${DRAWER}`);
  assert.ok(row, "the drawer is compared");
  assert.equal(row.recordsNet, -50000n);
  assert.equal(row.booksNet, 70000n);
  assert.equal(row.rawDifference, -120000n, "the old figure: the whole gap");
  assert.deepEqual(row.why, [{ label: "Owner money put in or taken out", amount: 100000n }]);
  assert.equal(row.difference, -20000n, "only A2 is unexplained");
  assert.deepEqual(row.docs.map((d) => [d.key, d.records, d.books]), [[`ADV:${a2}`, -20000n, 0n]]);
  assert.match(row.docs[0].label, /Staff advance ADV-HT2/);
  // Once A2 is in the books, the account agrees.
  await journal("STAFF_ADVANCE", a2, -20000);
  const after2 = (await getCashTieOut(appDb, C)).find((r) => r.key === `CASH:${DRAWER}`);
  assert.equal(after2.difference, 0n);
  assert.deepEqual(after2.docs, []);
});

test("a record posted afterwards is no longer listed as 'could not be posted', whichever screen posted it", { skip: !enabled }, async () => {
  const [om] = await pool.query(`INSERT INTO acct_owner_money (legal_business_id, entry_no, direction, entry_date, amount, account_kind, cash_account_id, payment_method, created_by)
                                 VALUES (?, 'OM-HT2', 'IN', '2026-12-11', '50.00', 'CASH', ?, 'CASH', 1)`, [C, DRAWER]);
  await pool.query("INSERT INTO acct_posting_failures (legal_business_id, source_type, source_id, reason) VALUES (?, 'OWNER_MONEY', ?, 'accounting period is not open')", [C, om.insertId]);
  // A stale note from before this change: the record was posted by hand, the note never marked solved.
  await pool.query("INSERT INTO acct_posting_failures (legal_business_id, source_type, source_id, reason) VALUES (?, 'STAFF_ADVANCE', 999999, 'accounting period is not open')", [C]);
  const listed = async () => (await openPostingFailures(appDb, C)).map((f) => `${f.source_type}:${f.source_id}`).sort();
  assert.deepEqual(await listed(), [`OWNER_MONEY:${om.insertId}`, "STAFF_ADVANCE:999999"]);
  await journal("STAFF_ADVANCE", 999999, -100);
  await postNow(); // the posting run (or the Ledger page) posts the owner money
  assert.deepEqual(await listed(), [], "both gone: one posted by the run, one found posted already");
  const [[n]] = await pool.query("SELECT COUNT(*) AS n FROM acct_posting_failures WHERE legal_business_id = ? AND source_type = 'OWNER_MONEY' AND resolved_at IS NULL", [C]);
  assert.equal(Number(n.n), 0, "posting marks its own note solved");
  // A record whose journal was reversed is still listed as not in the books.
  await pool.query("INSERT INTO acct_posting_failures (legal_business_id, source_type, source_id, reason) VALUES (?, 'STAFF_ADVANCE', 888888, 'x')", [C]);
  const j = await journal("STAFF_ADVANCE", 888888, -100);
  await reverse(j, "STAFF_ADVANCE", 888888, -100);
  assert.deepEqual(await listed(), ["STAFF_ADVANCE:888888"]);
});
