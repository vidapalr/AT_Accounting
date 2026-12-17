// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.61 review D16-04 / D16-05): putting a finding right on a real database, with a real
// record (an Owner money entry) that the posting rules can build. Each defect the review found has its test here:
//   D16-04  a corrected record's reversal and replacement are saved together; if the replacement cannot be made,
//           nothing changes; two owners pressing at once give one replacement; a later fix never reverses an earlier
//           fix's replacement; the replacement is checked against the record;
//   D16-05  for a duplicate, the copy that matches the record is kept (not the oldest); a cancelled record is reversed
//           only when its cancellation is confirmed (no record failing to build).
// Runs only on a database whose name ends in _test; uses fresh company numbers each run.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const C = 990000 + Math.floor(Math.random() * 4000) * 2;
const ACC = { cash: C * 10 + 1, capital: C * 10 + 2 };
const DRAWER = C;
let pool, getBooksIntegrity, fixCheck, buildLedgerDrafts, postDrafts;
const owner = { id: 1, legal_business_id: C };
const today = "2026-12-16";
const ok = (r, key) => r.checks.find((c) => c.key === key);
const count2 = async (sql, args) => Number((await pool.query(sql, args))[0][0].n);
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

async function live(sourceId) {
  const [rows] = await pool.query(
    `SELECT j.id, j.journal_no, CAST(SUM(l.debit) AS CHAR) AS amount FROM acct_journal_entries j
       JOIN acct_journal_lines l ON l.journal_entry_id = j.id
      WHERE j.legal_business_id = ? AND j.source_type = 'OWNER_MONEY' AND j.source_id = ? AND j.status = 'POSTED'
        AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.original_journal_id = j.id)
      GROUP BY j.id ORDER BY j.id`, [C, sourceId]);
  return rows;
}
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
let omSeq = 0;
async function ownerMoney(amount, x = {}) {
  omSeq += 1;
  const [r] = await pool.query(
    `INSERT INTO acct_owner_money (legal_business_id, entry_no, direction, entry_date, amount, account_kind, cash_account_id, payment_method, created_by)
     VALUES (?, ?, 'IN', '2026-12-10', ?, 'CASH', ?, 'CASH', 1)`, [C, `OM-T${omSeq}`, amount, x.drawer ?? DRAWER]);
  return r.insertId;
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6, supportBigNumbers: true, bigNumberStrings: true });
  ({ getBooksIntegrity } = await import("../src/lib/ledger/integrity.ts"));
  ({ fixCheck } = await import("../src/lib/ledger/integrity-fix.ts"));
  ({ buildLedgerDrafts } = await import("../src/lib/ledger/source-events.ts"));
  ({ postDrafts } = await import("../src/lib/ledger/post-drafts.ts"));
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [C, `Fix ${C}`]);
  await pool.query("INSERT INTO acct_financial_years (id, legal_business_id, label, starts_on, ends_on, status) VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 'OPEN')", [C, C]);
  await pool.query(`INSERT INTO acct_accounting_periods (id, legal_business_id, fiscal_year_label, period_no, period_name, start_date, end_date, status, created_by)
                    VALUES (?, ?, '2026-27', 9, 'December 2026', '2026-12-01', '2026-12-31', 'OPEN', 1)`, [C, C]);
  for (const [id, code, type, bal] of [[ACC.cash, "1001", "ASSET", "DEBIT"], [ACC.capital, "3000", "EQUITY", "CREDIT"]]) {
    await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                      VALUES (?, ?, ?, ?, ?, 'TEST', ?, 1, 'ACTIVE', 1)`, [id, C, code, `Acct ${code}`, type, bal]);
  }
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by)
                    VALUES (?, ?, 'TC', 'Test drawer', 'SHOP_CASH', 'Tester', ?, 1)`, [DRAWER, C, ACC.cash]);
  await pool.query("INSERT INTO acct_journal_post_sequences (legal_business_id, financial_year_id, last_number) VALUES (?, ?, 0)", [C, C]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) await pool.end(); });

test("D16-05B: of two live entries for one record, the one matching the record is kept, though it is the newer", { skip: !enabled }, async () => {
  const id = await ownerMoney("700.00");
  // The older entry is wrong (₹500): written by hand as the posting rules would have at an earlier amount.
  await pool.query("UPDATE acct_owner_money SET amount = '500.00' WHERE id = ?", [id]);
  assert.equal((await postNow()).posted.length, 1);
  await pool.query("UPDATE acct_owner_money SET amount = '700.00' WHERE id = ?", [id]);
  // Plant the duplicate (as an old double post would have left): a draft with the ₹700 lines, then posted.
  const [[e]] = await pool.query("SELECT financial_year_id, accounting_period_id FROM acct_journal_entries WHERE legal_business_id = ? AND source_id = ? LIMIT 1", [C, id]);
  const [ins] = await pool.query(
    `INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, accounting_period_id, journal_no, entry_date, description, source_type, source_id, status, created_by)
     VALUES (?, ?, ?, 'DUP-700', '2026-12-10', 'second copy', 'OWNER_MONEY', ?, 'DRAFT', 1)`, [C, e.financial_year_id, e.accounting_period_id, id]);
  await pool.query("INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, debit, credit) VALUES (?, ?, 1, ?, '700.00', '0.00'), (?, ?, 2, ?, '0.00', '700.00')",
    [ins.insertId, C, ACC.cash, ins.insertId, C, ACC.capital]);
  await pool.query("UPDATE acct_journal_entries SET status = 'POSTED', posted_at = NOW(), posted_by = 1 WHERE id = ?", [ins.insertId]);

  const r = await getBooksIntegrity(pool, C, today);
  const dup = ok(r, "duplicates");
  assert.equal(dup.findings.length, 1, JSON.stringify(dup.findings, (k, v) => typeof v === "bigint" ? String(v) : v));
  assert.equal(dup.findings[0].fix, "reverse-entry");
  assert.notEqual(dup.findings[0].ref, "DUP-700", "the newer, matching copy is NOT the one offered for reversal");
  // Two owners press at the same moment: reversed once.
  const both = await Promise.all([fixCheck(pool, owner, "duplicates", today), fixCheck(pool, owner, "duplicates", today)]);
  assert.equal(both[0].fixed + both[1].fixed, 1, JSON.stringify(both));
  const left = await live(id);
  assert.deepEqual(left.map((x) => [x.journal_no, x.amount]), [["DUP-700", "700.00"]], "the ₹700 copy stays");
  assert.equal(ok(await getBooksIntegrity(pool, C, today), "duplicates").ok, true);
  assert.equal(ok(await getBooksIntegrity(pool, C, today), "mirrors").ok, true, "the reversal is the exact mirror");
});

test("D16-04: a changed record is reversed and posted again together; two owners at once give one replacement", { skip: !enabled }, async () => {
  const id = await ownerMoney("1000.00");
  await postNow();
  await pool.query("UPDATE acct_owner_money SET amount = '1250.00' WHERE id = ?", [id]);
  const r = await getBooksIntegrity(pool, C, today);
  const f = ok(r, "changed").findings.find((x) => x.sourceId === id);
  assert.ok(f && f.journalIds?.length === 1, JSON.stringify(ok(r, "changed")));
  const both = await Promise.all([fixCheck(pool, owner, "changed", today), fixCheck(pool, owner, "changed", today)]);
  assert.equal(both[0].fixed + both[1].fixed, 1, JSON.stringify(both));
  assert.equal(both[0].already + both[1].already, 1, "the second finds the entry already reversed and changes nothing");
  const left = await live(id);
  assert.equal(left.length, 1, "exactly one live entry: the earlier fix's replacement was not reversed");
  assert.equal(left[0].amount, "1250.00", "the replacement carries the record's current amount");
  // Press again later: nothing to do, nothing reversed.
  const again = await fixCheck(pool, owner, "changed", today);
  assert.equal(again.fixed, 0);
  assert.deepEqual((await live(id)).map((x) => x.id), left.map((x) => x.id));
});

test("D16-04: if the replacement cannot be posted, the reversal is not kept either: the original stays live", { skip: !enabled }, async () => {
  const id = await ownerMoney("300.00");
  await postNow();
  const [before] = await pool.query("SELECT COUNT(*) AS n FROM acct_journal_reversals WHERE legal_business_id = ?", [C]);
  await pool.query("UPDATE acct_owner_money SET amount = '350.00' WHERE id = ?", [id]);
  // The capital account becomes a heading: the record still builds, but posting it is refused.
  await pool.query("UPDATE acct_chart_of_accounts SET is_posting_account = 0 WHERE id = ?", [ACC.capital]);
  try {
    const s = await fixCheck(pool, owner, "changed", today);
    assert.equal(s.fixed, 0, JSON.stringify(s));
    assert.equal(s.failed.length >= 1, true, "reported as not done, never as done");
    const left = await live(id);
    assert.deepEqual(left.map((x) => x.amount), ["300.00"], "the original entry is still live, unreversed");
    const [after] = await pool.query("SELECT COUNT(*) AS n FROM acct_journal_reversals WHERE legal_business_id = ?", [C]);
    assert.equal(Number(after[0].n), Number(before[0].n), "no reversal was kept");
  } finally {
    await pool.query("UPDATE acct_chart_of_accounts SET is_posting_account = 1 WHERE id = ?", [ACC.capital]);
  }
  assert.equal((await fixCheck(pool, owner, "changed", today)).fixed, 1, "once the account is fixed, the same button works");
  assert.deepEqual((await live(id)).map((x) => x.amount), ["350.00"]);
});

test("D16-05C: a record that cannot be read now is not treated as cancelled; a confirmed cancellation is reversed", { skip: !enabled }, async () => {
  const id = await ownerMoney("90.00");
  await postNow();
  // The drawer it names is gone: the record cannot be built, so its cancellation is not confirmed.
  await pool.query("UPDATE acct_owner_money SET cash_account_id = 1 WHERE id = ?", [id]);
  let r = await getBooksIntegrity(pool, C, today);
  const f = ok(r, "cancelled").findings.find((x) => x.sourceId === id);
  assert.ok(f, JSON.stringify(ok(r, "cancelled")));
  assert.equal(f.fix, undefined, "not confirmed: check by hand");
  assert.equal((await fixCheck(pool, owner, "cancelled", today)).fixed, 0);
  assert.equal((await live(id)).length, 1, "still live");
  // Now really removed: confirmed, reversed.
  await pool.query("DELETE FROM acct_owner_money WHERE id = ?", [id]);
  r = await getBooksIntegrity(pool, C, today);
  assert.equal(ok(r, "cancelled").findings.find((x) => x.sourceId === id)?.fix, "reverse-entry");
  assert.equal((await fixCheck(pool, owner, "cancelled", today)).fixed, 1);
  assert.equal((await live(id)).length, 0);
  r = await getBooksIntegrity(pool, C, today);
  assert.equal(ok(r, "trial").ok, true);
  assert.equal(ok(r, "mirrors").ok, true);
});

// ---- Review D16b (16 Dec 2026), Author: Ravi Shanker Vidapalapati ----
test("D16b: a record in the books twice that cannot be matched is held: no check or button changes it", { skip: !enabled }, async () => {
  const id = await ownerMoney("400.00");
  await postNow();
  const [[e]] = await pool.query("SELECT financial_year_id, accounting_period_id FROM acct_journal_entries WHERE legal_business_id = ? AND source_id = ? LIMIT 1", [C, id]);
  const [ins] = await pool.query(
    `INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, accounting_period_id, journal_no, entry_date, description, source_type, source_id, status, created_by)
     VALUES (?, ?, ?, 'DUP-400', '2026-12-10', 'second copy', 'OWNER_MONEY', ?, 'DRAFT', 1)`, [C, e.financial_year_id, e.accounting_period_id, id]);
  await pool.query("INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, debit, credit) VALUES (?, ?, 1, ?, '400.00', '0.00'), (?, ?, 2, ?, '0.00', '400.00')",
    [ins.insertId, C, ACC.cash, ins.insertId, C, ACC.capital]);
  await pool.query("UPDATE acct_journal_entries SET status = 'POSTED', posted_at = NOW(), posted_by = 1 WHERE id = ?", [ins.insertId]);
  // The record changes: now neither copy matches it, and it also shows as "changed".
  await pool.query("UPDATE acct_owner_money SET amount = '450.00' WHERE id = ?", [id]);
  const r = await getBooksIntegrity(pool, C, today);
  const dup = ok(r, "duplicates").findings.find((f) => f.sourceId === id);
  assert.ok(dup); assert.equal(dup.fix, undefined);
  for (const f of ["changed", "cancelled", "balanced", "lines", "accounts", "dates"].flatMap((k) => ok(r, k).findings.filter((x) => x.sourceId === id))) {
    assert.equal(f.fix, undefined, f.text);
  }
  // Every button, including the one the older "Put these right" now runs (changed, then cancelled), by two owners at once.
  const results = await Promise.all(["duplicates", "changed", "cancelled", "balanced", "changed", "duplicates"].map((k) => fixCheck(pool, owner, k, today)));
  assert.equal(await count2(`SELECT COUNT(*) AS n FROM acct_journal_reversals r JOIN acct_journal_entries o ON o.id = r.original_journal_id WHERE r.legal_business_id = ? AND o.source_id = ? AND o.source_type = 'OWNER_MONEY'`, [C, id]), 0, JSON.stringify(results));
  assert.equal((await live(id)).length, 2, "both copies untouched until a person decides");
  // A person reverses the wrong copy by hand (here: the older one); then the record is no longer held and "changed" works.
  const { reverseJournalInTx } = await import("../src/lib/ledger/reverse-in-tx.ts");
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[first]] = await conn.query("SELECT id FROM acct_journal_entries WHERE legal_business_id = ? AND source_type = 'OWNER_MONEY' AND source_id = ? ORDER BY id LIMIT 1", [C, id]);
    assert.equal((await reverseJournalInTx(conn, { businessId: C, userId: 1, journalId: Number(first.id), reason: "Duplicate removed by hand" })).ok, true);
    await conn.commit();
  } finally { conn.release(); }
  assert.equal((await fixCheck(pool, owner, "changed", today)).fixed, 1);
  assert.deepEqual((await live(id)).map((x) => x.amount), ["450.00"]);
});

test("D16b: one correction path: the older button runs the shared routine and is no longer on the Health screen", () => {
  const { readFileSync } = require("node:fs");
  const lib = readFileSync(new URL("../src/lib/posting-retry-actions.ts", import.meta.url), "utf8");
  const action = lib.slice(lib.indexOf("export async function reverseStaleEntriesAction"));
  // Review D16d: an old page's button carries no reviewed findings, so it changes nothing and asks to reopen Health.
  assert.match(action, /redirect\("\/accounting\/health\?changed=reopen#integrity"\)/);
  assert.doesNotMatch(lib, /autoReverseForEdit|getSyncStatus|fixCheck/, "no second implementation left");
  const page = readFileSync(new URL("../src/app/(workspace)/accounting/health/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(page, /reverseStaleEntriesAction/);
  assert.match(page, /href="#integrity"/);
});

// ---- Review D16c (16 Dec 2026), Author: Ravi Shanker Vidapalapati: the moment between the check and the press ----
async function plantCopy(id, amount, no) {
  const [[e]] = await pool.query("SELECT financial_year_id, accounting_period_id FROM acct_journal_entries WHERE legal_business_id = ? AND source_id = ? AND source_type = 'OWNER_MONEY' LIMIT 1", [C, id]);
  const [ins] = await pool.query(
    `INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, accounting_period_id, journal_no, entry_date, description, source_type, source_id, status, created_by)
     VALUES (?, ?, ?, ?, '2026-12-10', 'copy', 'OWNER_MONEY', ?, 'DRAFT', 1)`, [C, e.financial_year_id, e.accounting_period_id, no, id]);
  await pool.query("INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, debit, credit) VALUES (?, ?, 1, ?, ?, '0.00'), (?, ?, 2, ?, '0.00', ?)",
    [ins.insertId, C, ACC.cash, amount, ins.insertId, C, ACC.capital, amount]);
  await pool.query("UPDATE acct_journal_entries SET status = 'POSTED', posted_at = NOW(), posted_by = 1 WHERE id = ?", [ins.insertId]);
  return ins.insertId;
}
const reversalsOf = (id) => count2(`SELECT COUNT(*) AS n FROM acct_journal_reversals r JOIN acct_journal_entries o ON o.id = r.original_journal_id WHERE r.legal_business_id = ? AND o.source_type = 'OWNER_MONEY' AND o.source_id = ?`, [C, id]);

test("D16c: the record changes between the check and the press: the duplicate is not reversed", { skip: !enabled }, async () => {
  const { fixFindings } = await import("../src/lib/ledger/integrity-fix.ts");
  const id = await ownerMoney("610.00");
  await pool.query("UPDATE acct_owner_money SET amount = '600.00' WHERE id = ?", [id]);
  await postNow();                                            // wrong copy ₹600
  await pool.query("UPDATE acct_owner_money SET amount = '610.00' WHERE id = ?", [id]);
  await plantCopy(id, "610.00", `C610-${id}`);                // right copy ₹610
  const check = ok(await getBooksIntegrity(pool, C, today), "duplicates");
  const f = check.findings.find((x) => x.sourceId === id);
  assert.equal(f.fix, "reverse-entry"); assert.equal(f.liveIds.length, 2); assert.ok(f.recordSig);
  // Between the check and the press, the record is edited to ₹600: the ₹600 copy would now be the right one.
  await pool.query("UPDATE acct_owner_money SET amount = '600.00' WHERE id = ?", [id]);
  const s = await fixFindings(pool, owner, check, [f]);
  assert.equal(s.fixed, 0); assert.match(s.failed[0], /figures changed since the check/);
  assert.equal(await reversalsOf(id), 0, "nothing reversed");
});

test("D16c: another copy appears, or the kept copy is reversed, between the check and the press: nothing changes", { skip: !enabled }, async () => {
  const { fixFindings } = await import("../src/lib/ledger/integrity-fix.ts");
  const { reverseJournalInTx } = await import("../src/lib/ledger/reverse-in-tx.ts");
  const id = await ownerMoney("720.00");
  await pool.query("UPDATE acct_owner_money SET amount = '700.00' WHERE id = ?", [id]);
  await postNow();
  await pool.query("UPDATE acct_owner_money SET amount = '720.00' WHERE id = ?", [id]);
  const kept = await plantCopy(id, "720.00", `C720-${id}`);
  let check = ok(await getBooksIntegrity(pool, C, today), "duplicates");
  let f = check.findings.find((x) => x.sourceId === id);
  await plantCopy(id, "720.00", `C720b-${id}`);              // a third copy appears
  let s = await fixFindings(pool, owner, check, [f]);
  assert.equal(s.fixed, 0); assert.match(s.failed[0], /entries changed/);
  assert.equal(await reversalsOf(id), 0);
  // Fresh check (three copies, two match: left for a person). A person reverses one matching copy by hand; check again.
  const conn = await pool.getConnection();
  try { await conn.beginTransaction(); await reverseJournalInTx(conn, { businessId: C, userId: 1, journalId: kept, reason: "by hand" }); await conn.commit(); } finally { conn.release(); }
  check = ok(await getBooksIntegrity(pool, C, today), "duplicates");
  f = check.findings.find((x) => x.sourceId === id);
  assert.equal(f.fix, "reverse-entry");
  // Between this check and the press, the kept copy is reversed by someone else: the set differs, nothing changes.
  const keepNow = f.liveIds.find((x) => !f.journalIds.includes(x));
  const c2 = await pool.getConnection();
  try { await c2.beginTransaction(); await reverseJournalInTx(c2, { businessId: C, userId: 1, journalId: keepNow, reason: "by hand" }); await c2.commit(); } finally { c2.release(); }
  s = await fixFindings(pool, owner, check, [f]);
  assert.equal(s.fixed, 0);
  assert.equal((await live(id)).length, 1, "the last live copy is never reversed by the stale finding");
});

test("D16c: a changed record edited again between the check and the press is not reposted from the older view", { skip: !enabled }, async () => {
  const { fixFindings } = await import("../src/lib/ledger/integrity-fix.ts");
  const id = await ownerMoney("800.00");
  await postNow();
  await pool.query("UPDATE acct_owner_money SET amount = '810.00' WHERE id = ?", [id]);
  const check = ok(await getBooksIntegrity(pool, C, today), "changed");
  const f = check.findings.find((x) => x.sourceId === id);
  await pool.query("UPDATE acct_owner_money SET amount = '820.00' WHERE id = ?", [id]);
  const s = await fixFindings(pool, owner, check, [f]);
  assert.equal(s.fixed, 0); assert.match(s.failed[0], /figures changed/);
  assert.deepEqual((await live(id)).map((x) => x.amount), ["800.00"], "untouched");
  assert.ok((await fixCheck(pool, owner, "changed", today)).fixed >= 1, "a fresh check puts it right");
  assert.deepEqual((await live(id)).map((x) => x.amount), ["820.00"]);
});

// ---- Review D16d (16 Dec 2026), Author: Ravi Shanker Vidapalapati: only what the owner reviewed is put right ----
test("D16d: a finding that appears after the screen was opened is never put right unseen; the new list must be confirmed", { skip: !enabled }, async () => {
  const { findingsStamp } = await import("../src/lib/ledger/integrity-rules.ts");
  const a = await ownerMoney("130.00"); await postNow();
  await pool.query("UPDATE acct_owner_money SET amount = '131.00' WHERE id = ?", [a]);
  // The owner opens Health: one changed record.
  const seen = ok(await getBooksIntegrity(pool, C, today), "changed");
  const stamp = findingsStamp(seen.findings, "changed");
  // While the screen is open, another record changes.
  const b = await ownerMoney("140.00"); await postNow();
  await pool.query("UPDATE acct_owner_money SET amount = '141.00' WHERE id = ?", [b]);
  const s = await fixCheck(pool, owner, "changed", today, stamp);
  // Review D16e: a stamp made without the check's name (another check) is refused too.
  assert.equal((await fixCheck(pool, owner, "changed", today, findingsStamp(seen.findings))).fixed, 0);
  assert.ok(s.changed >= 2, JSON.stringify(s)); assert.equal(s.fixed, 0);
  assert.deepEqual((await live(a)).map((x) => x.amount), ["130.00"], "the reviewed one is not changed either");
  assert.deepEqual((await live(b)).map((x) => x.amount), ["140.00"], "the unseen one is not changed");
  // The owner looks again and confirms the new list: both are put right.
  const again = ok(await getBooksIntegrity(pool, C, today), "changed");
  const s2 = await fixCheck(pool, owner, "changed", today, findingsStamp(again.findings, "changed"));
  assert.ok(s2.fixed >= 2);
  assert.deepEqual((await live(a)).map((x) => x.amount), ["131.00"]); assert.deepEqual((await live(b)).map((x) => x.amount), ["141.00"]);
  // The screen action requires the stamp and the page sends it.
  const { readFileSync } = require("node:fs");
  assert.match(readFileSync(new URL("../src/lib/integrity-fix-actions.ts", import.meta.url), "utf8"), /if \(!reviewed\) redirect/);
  assert.match(readFileSync(new URL("../src/app/(workspace)/accounting/health/page.tsx", import.meta.url), "utf8"), /name="stamp" value=\{findingsStamp\(c\.findings, c\.key\)\}/);
});
