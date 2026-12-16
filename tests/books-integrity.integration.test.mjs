// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.61): the books integrity check on a real database. Clean books pass; each planted
// fault is found exactly where it is; another company's faults never show; a failing database is never "all OK".
// Runs only on a database whose name ends in _test.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
// Fresh company numbers each run: posted entries are protected by the database (they can never be deleted), so a
// run never removes them; it simply uses new companies.
const A = 950000 + Math.floor(Math.random() * 40000) * 2, B = A + 1;
let pool, getBooksIntegrity;

async function wipe() {
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const b of [A, B]) {
    // Only what the guards allow: draft entries. Posted entries stay (the database refuses to delete them).
    await pool.query("DELETE l FROM acct_journal_lines l JOIN acct_journal_entries j ON j.id = l.journal_entry_id WHERE j.legal_business_id = ? AND j.status = 'DRAFT'", [b]);
    await pool.query("DELETE FROM acct_journal_entries WHERE legal_business_id = ? AND status = 'DRAFT'", [b]);
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
}

async function company(id) {
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [id, `Integrity ${id}`]).catch(async () => {
    await pool.query("INSERT INTO acct_legal_businesses (id, legal_name, business_code) VALUES (?, ?, ?)", [id, `Integrity ${id}`, `I${id}`]);
  });
  await pool.query("INSERT INTO acct_financial_years (id, legal_business_id, label, starts_on, ends_on, status) VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 'OPEN')", [id, id]);
  await pool.query(`INSERT INTO acct_accounting_periods (id, legal_business_id, fiscal_year_label, period_no, period_name, start_date, end_date, status, created_by)
                    VALUES (?, ?, '2026-27', 9, 'December 2026', '2026-12-01', '2026-12-31', 'OPEN', 1)`, [id, id]);
  const acct = (aid, code, posting) => pool.query(
    `INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
     VALUES (?, ?, ?, ?, ?, 'TEST', ?, ?, 'ACTIVE', 1)`, [aid, id, code, `Acct ${code}`, code.startsWith("1") ? "ASSET" : "REVENUE", code.startsWith("1") ? "DEBIT" : "CREDIT", posting]);
  await acct(id * 10 + 1, "1100", 1);
  await acct(id * 10 + 2, "4000", 1);
  await acct(id * 10 + 3, "1000", 0); // a heading
  await pool.query("INSERT INTO acct_journal_post_sequences (legal_business_id, financial_year_id, last_number) VALUES (?, ?, 0)", [id, id]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
}

let seq = 0;
/** Writes an entry as a draft with its lines, then posts it (the only way the guards allow). */
async function entry(biz, { no, date = "2026-12-10", lines, source = null, sourceId = null, post = true, createdHoursAgo = 0, year = biz }) {
  seq += 1;
  const [r] = await pool.query(
    `INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, accounting_period_id, journal_no, entry_date, description, source_type, source_id, status, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, 'test entry', ?, ?, 'DRAFT', 1, CURRENT_TIMESTAMP - INTERVAL ? HOUR)`,
    [biz, year, biz, no ?? `T-${seq}`, date, source, sourceId, createdHoursAgo]);
  const id = r.insertId;
  let n = 0;
  for (const [code, debit, credit] of lines) {
    n += 1;
    const accountId = biz * 10 + ({ "1100": 1, "4000": 2, "1000": 3 }[code]);
    await pool.query(`INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, debit, credit) VALUES (?, ?, ?, ?, ?, ?)`, [id, biz, n, accountId, debit, credit]);
  }
  if (post) await pool.query("UPDATE acct_journal_entries SET status = 'POSTED', posted_at = NOW(), posted_by = 1 WHERE id = ?", [id]);
  return id;
}
const ok = (r, key) => r.checks.find((c) => c.key === key);

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4, supportBigNumbers: true, bigNumberStrings: true });
  ({ getBooksIntegrity } = await import("../src/lib/ledger/integrity.ts"));
  await wipe(); // drafts and settings only: the guards refuse to delete posted entries, which this test keeps
  // Entries name who made them; the test database may have no users yet.
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
});
after(async () => { if (enabled) { await wipe(); await pool.end(); } });

test("clean books: every check passes; empty books say so", { skip: !enabled }, async () => {
  await company(A);
  let r = await getBooksIntegrity(pool, A, "2026-12-16");
  assert.equal(r.empty, true, "nothing in the books yet");
  await entry(A, { no: "AG-JV-2026-27-000001", lines: [["1100", "250.00", "0.00"], ["4000", "0.00", "250.00"]] });
  await pool.query("UPDATE acct_journal_post_sequences SET last_number = 1 WHERE legal_business_id = ?", [A]);
  r = await getBooksIntegrity(pool, A, "2026-12-16");
  assert.equal(r.empty, false);
  assert.equal(r.allOk, true, JSON.stringify(r.checks.filter((c) => !c.ok)));
  assert.deepEqual(r.trialBalance, { debit: 25_000n, credit: 25_000n });
});

test("every planted fault is found where it is, and another company's faults never show", { skip: !enabled }, async () => {
  await company(B);
  // Company B gets an unbalanced entry: it must not appear in A's report.
  await entry(B, { no: "B-UNBAL", lines: [["1100", "5.00", "0.00"], ["4000", "0.00", "4.00"]] });

  await entry(A, { no: "A-UNBAL", lines: [["1100", "100.00", "0.00"], ["4000", "0.00", "99.99"]] });
  await entry(A, { no: "A-ONE-LINE", lines: [["1100", "0.00", "0.00"]] });
  await entry(A, { no: "A-HEADING", lines: [["1000", "10.00", "0.00"], ["4000", "0.00", "10.00"]] });
  await entry(A, { no: "A-OUT-OF-MONTH", date: "2026-11-30", lines: [["1100", "1.00", "0.00"], ["4000", "0.00", "1.00"]] });
  await entry(A, { no: "A-DUP-1", source: "SALES_INVOICE", sourceId: 77, lines: [["1100", "50.00", "0.00"], ["4000", "0.00", "50.00"]] });
  await entry(A, { no: "A-DUP-2", source: "SALES_INVOICE", sourceId: 77, lines: [["1100", "50.00", "0.00"], ["4000", "0.00", "50.00"]] });
  // Review D16b: a THIRD copy of the same record; SQL and screen must both count one record.
  await entry(A, { no: "A-DUP-3", source: "SALES_INVOICE", sourceId: 77, lines: [["1100", "50.00", "0.00"], ["4000", "0.00", "50.00"]] });
  // A reversal that is not a mirror: original 30, "reversal" 20.
  const orig = await entry(A, { no: "A-ORIG", lines: [["1100", "30.00", "0.00"], ["4000", "0.00", "30.00"]] });
  const rev = await entry(A, { no: "A-REV", source: "JOURNAL_REVERSAL", sourceId: orig, lines: [["1100", "0.00", "20.00"], ["4000", "20.00", "0.00"]] });
  await pool.query("INSERT INTO acct_journal_reversals (legal_business_id, original_journal_id, reversal_journal_id, reversal_reason, reversed_by) VALUES (?, ?, ?, 'test', 1)", [A, orig, rev]);
  // A system draft left two days ago (listed), a person's draft of the same age (never listed, review D16-05A);
  // the counter behind the highest number, with numbers 2 to 8 missing.
  await entry(A, { no: "D-OLD", post: false, createdHoursAgo: 48, source: "SALES_INVOICE", sourceId: 999, lines: [["1100", "1.00", "0.00"]] });
  await entry(A, { no: "D-PERSON", post: false, createdHoursAgo: 48, lines: [["1100", "1.00", "0.00"]] });
  await entry(A, { no: "AG-JV-2026-27-000009", lines: [["1100", "2.00", "0.00"], ["4000", "0.00", "2.00"]] });

  const r = await getBooksIntegrity(pool, A, "2026-12-16");
  const refs = (k) => ok(r, k).findings.map((f) => f.ref).sort();
  assert.deepEqual(refs("balanced"), ["A-ONE-LINE", "A-UNBAL"]);
  assert.deepEqual(refs("lines"), ["A-ONE-LINE"], "a zero line");
  assert.deepEqual(refs("accounts"), ["A-HEADING"]);
  assert.deepEqual(refs("dates"), ["A-OUT-OF-MONTH"]);
  // Sales invoice 77 does not exist, so neither copy can be matched to it: one finding, left for a person (D16-05B).
  assert.deepEqual(refs("duplicates"), ["A-DUP-1"]);
  assert.equal(ok(r, "duplicates").findings[0].fix, undefined);
  assert.deepEqual(refs("mirrors"), ["A-REV"]);
  assert.deepEqual(refs("drafts"), ["D-OLD"]);
  assert.deepEqual(refs("counter"), ["2026-27", "2026-27 gaps"]);
  assert.match(ok(r, "counter").findings[1].text, /7 number\(s\) missing.*2, 3, 4, 5, 6, 7, 8/);
  assert.equal(ok(r, "trial").findings[0].amountPaise, 1n, "₹0.01 out, to the paisa");
  assert.equal(ok(r, "sheet").ok, false);
  // Nothing of company B.
  assert.equal(JSON.stringify(r.checks.map((c) => c.findings.map((f) => f.ref))).includes("B-UNBAL"), false);
  const rb = await getBooksIntegrity(pool, B, "2026-12-16");
  assert.deepEqual(ok(rb, "balanced").findings.map((f) => f.ref), ["B-UNBAL"]);
});

/*
 * Change (16 Dec 2026, tracker 1.61 review D16-06), Ravi Shanker Vidapalapati: the SQL and the screen must agree not
 * only OK / PROBLEM but on how many and which journals. Before: only OK / PROBLEM was compared.
 */
export async function sqlAgreesWithScreen() {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../scripts/books-integrity-check.sql", import.meta.url), "utf8");
  const [rows] = await pool.query(sql);
  for (const biz of [A, B]) {
    const report = await getBooksIntegrity(pool, biz, "2026-12-16");
    const mine = rows.filter((r) => Number(r.company) === biz);
    assert.equal(mine.length, 12, "twelve checks per company");
    for (const r of mine) {
      const c = ok(report, r.check_name);
      const where = `${biz} ${r.check_name}`;
      assert.ok(c, r.check_name);
      assert.equal(r.result === "OK", c.ok, `${where}: SQL ${r.result}, screen ${c.ok ? "OK" : "PROBLEM"}`);
      const sqlNos = String(r.detail ?? "").split(/, |; /).filter(Boolean).map((x) => x.replace(/ \(.*\)$/, "").replace(/^.*: /, ""));
      if (["balanced", "lines", "accounts", "dates", "drafts", "mirrors", "numbers"].includes(r.check_name)) {
        assert.equal(Number(r.how_many), c.findings.length, `${where}: how many`);
        // The SQL's detail column keeps its first 500 characters: a full list is compared whole, a cut one name by name.
        const screen = new Set(c.findings.map((f) => f.ref));
        const listed = [...new Set(sqlNos)];
        if (listed.length >= Number(r.how_many)) assert.deepEqual(listed.sort(), [...screen].sort(), `${where}: which journals`);
        else for (const no of listed.slice(0, -1)) assert.ok(screen.has(no), `${where}: ${no} on the screen`);
      }
      if (["counter", "types", "duplicates"].includes(r.check_name)) assert.equal(Number(r.how_many), c.findings.length, `${where}: how many`);
      if (r.check_name === "balanced") assert.equal(BigInt(Math.round(Number(r.amount_rupees) * 100)), c.findings.reduce((t, f) => t + (f.amountPaise ?? 0n), 0n), `${where}: amount`);
      if (r.check_name === "duplicates") {
        // SQL lists every journal of each record in the books twice; the screen names them in its text.
        const text = c.findings.map((f) => f.text + " " + f.ref).join(" ");
        for (const no of sqlNos) assert.ok(text.includes(no), `${where}: ${no} on the screen`);
      }
    }
  }
}

test("the live SQL check (scripts/books-integrity-check.sql) gives the same answer as the screen: result, count, journals", { skip: !enabled }, sqlAgreesWithScreen);

test("a database failure is never reported as clean books", { skip: !enabled }, async () => {
  const broken = { query: async () => { throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }); } };
  await assert.rejects(() => getBooksIntegrity(broken, A, "2026-12-16"), /ECONNREFUSED/);
});

test("large books: 3,000 entries are checked in one pass", { skip: !enabled }, async () => {
  const values = [];
  for (let i = 0; i < 3000; i++) values.push([A, A, A, `BULK-${i}`, "2026-12-11", "bulk", "DRAFT", 1]);
  await pool.query("INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, accounting_period_id, journal_no, entry_date, description, status, created_by) VALUES ?", [values]);
  const [ids] = await pool.query("SELECT id FROM acct_journal_entries WHERE legal_business_id = ? AND journal_no LIKE 'BULK-%'", [A]);
  const lines = ids.flatMap(({ id }) => [[id, A, 1, A * 10 + 1, "1.00", "0.00"], [id, A, 2, A * 10 + 2, "0.00", "1.00"]]);
  await pool.query("INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, debit, credit) VALUES ?", [lines]);
  await pool.query("UPDATE acct_journal_entries SET status = 'POSTED' WHERE legal_business_id = ? AND journal_no LIKE 'BULK-%'", [A]);
  const t = Date.now();
  const r = await getBooksIntegrity(pool, A, "2026-12-16");
  assert.ok(Date.now() - t < 20_000, `took ${Date.now() - t} ms`);
  assert.equal(ok(r, "balanced").findings.some((f) => f.ref.startsWith("BULK-")), false, "every bulk entry balances");
});

// ---- Part B (16 Dec 2026, tracker 1.61): putting findings right, by reversal only ----
// Review D16-05B: when the right copy cannot be told, the fix changes nothing (the matching case: integrity-fix test).
test("put right: duplicates that cannot be matched to their record are left for a person, even pressed twice at once", { skip: !enabled }, async () => {
  const { fixCheck } = await import("../src/lib/ledger/integrity-fix.ts");
  const owner = { id: 1, legal_business_id: A };
  const both = await Promise.all([fixCheck(pool, owner, "duplicates", "2026-12-16"), fixCheck(pool, owner, "duplicates", "2026-12-16")]);
  assert.equal(both[0].fixed + both[1].fixed, 0, "nothing reversed");
  const [[n]] = await pool.query("SELECT COUNT(*) AS n FROM acct_journal_reversals r JOIN acct_journal_entries o ON o.id = r.original_journal_id WHERE o.journal_no IN ('A-DUP-1', 'A-DUP-2', 'A-DUP-3') AND r.legal_business_id = ?", [A]);
  assert.equal(Number(n.n), 0);
});

test("put right: unbalanced and heading-account entries reversed; trial balance back to zero; posted entries never edited", { skip: !enabled }, async () => {
  const { fixCheck } = await import("../src/lib/ledger/integrity-fix.ts");
  const owner = { id: 1, legal_business_id: A };
  const [before] = await pool.query("SELECT id, journal_no, entry_date, status FROM acct_journal_entries WHERE legal_business_id = ? AND journal_no IN ('A-UNBAL', 'A-HEADING') ORDER BY id", [A]);
  const s1 = await fixCheck(pool, owner, "balanced", "2026-12-16");
  assert.equal(s1.fixed, 1, JSON.stringify(s1)); // A-UNBAL; A-ONE-LINE has a zero line only: nothing to undo
  const s2 = await fixCheck(pool, owner, "accounts", "2026-12-16");
  assert.equal(s2.fixed, 1, JSON.stringify(s2));
  const r = await getBooksIntegrity(pool, A, "2026-12-16");
  assert.equal(ok(r, "balanced").findings.some((f) => f.ref === "A-UNBAL"), false);
  assert.equal(ok(r, "accounts").ok, true);
  assert.equal(ok(r, "trial").ok, true, "the 1 paisa difference is gone");
  const [after] = await pool.query("SELECT id, journal_no, entry_date, status FROM acct_journal_entries WHERE legal_business_id = ? AND journal_no IN ('A-UNBAL', 'A-HEADING') ORDER BY id", [A]);
  assert.deepEqual(after, before, "the original entries are unchanged (still posted, kept as they were)");
});

test("put right: an entry in a month that is not set up is left alone and reported as closed; drafts removed; counter raised", { skip: !enabled }, async () => {
  const { fixCheck } = await import("../src/lib/ledger/integrity-fix.ts");
  const owner = { id: 1, legal_business_id: A };
  const d = await fixCheck(pool, owner, "dates", "2026-12-16");
  assert.deepEqual([d.fixed, d.closed.length], [0, 1], JSON.stringify(d));
  const [[still]] = await pool.query("SELECT COUNT(*) AS n FROM acct_journal_reversals r JOIN acct_journal_entries o ON o.id = r.original_journal_id WHERE o.journal_no = 'A-OUT-OF-MONTH' AND r.legal_business_id = ?", [A]);
  assert.equal(Number(still.n), 0, "nothing half-done");
  assert.equal((await fixCheck(pool, owner, "drafts", "2026-12-16")).fixed, 1, "the system draft only");
  const [[person]] = await pool.query("SELECT COUNT(*) AS n FROM acct_journal_entries WHERE legal_business_id = ? AND journal_no = 'D-PERSON'", [A]);
  assert.equal(Number(person.n), 1, "a person's draft is never removed (D16-05A)");
  assert.equal((await fixCheck(pool, owner, "counter", "2026-12-16")).fixed, 1);
  const r = await getBooksIntegrity(pool, A, "2026-12-16");
  assert.equal(ok(r, "drafts").ok, true);
  assert.deepEqual(ok(r, "counter").findings.map((f) => f.ref), ["2026-27 gaps"], "counter raised; the missing numbers are still reported (no fix)");
  // After the fixes and a rerun, the SQL and the screen still agree, check by check.
  await sqlAgreesWithScreen();
  // Another company's findings were never touched.
  const rb = await getBooksIntegrity(pool, B, "2026-12-16");
  assert.deepEqual(ok(rb, "balanced").findings.map((f) => f.ref), ["B-UNBAL"]);
  assert.equal((await fixCheck(pool, owner, "mirrors", "2026-12-16")).failed.length, 1, "no automatic fix for a reversal that is not a mirror");
});

// ---- Review D16c (16 Dec 2026), Author: Ravi Shanker Vidapalapati ----
test("a year's counter row is missing: the screen and the SQL both report it; nothing is renumbered", { skip: !enabled }, async () => {
  const [[seq]] = await pool.query("SELECT financial_year_id, last_number FROM acct_journal_post_sequences WHERE legal_business_id = ?", [B]);
  await pool.query("DELETE FROM acct_journal_post_sequences WHERE legal_business_id = ?", [B]);
  try {
    const r = await getBooksIntegrity(pool, B, "2026-12-16");
    const f = ok(r, "counter").findings.find((x) => /no number counter/.test(x.text));
    assert.ok(f, JSON.stringify(ok(r, "counter").findings));
    assert.equal(f.fix, undefined);
    await sqlAgreesWithScreen();
    const { fixCheck } = await import("../src/lib/ledger/integrity-fix.ts");
    assert.equal((await fixCheck(pool, { id: 1, legal_business_id: B }, "counter", "2026-12-16")).fixed, 0, "no automatic renumbering");
  } finally {
    await pool.query("INSERT INTO acct_journal_post_sequences (legal_business_id, financial_year_id, last_number) VALUES (?, ?, ?)", [B, seq.financial_year_id, seq.last_number]);
  }
});
