// Author: Ravi Shanker Vidapalapati
// Created (22 Dec 2026, tracker 1.76): My money > Business and tax through the real routines (loadBusinessForOwner,
// loadForm16s, saveForm16, removeForm16, ownerTax) on a real test database (migration 150 applied): the profit share
// from the posted books of this tax year only; money between the owner and the business, only this owner's; Form 16
// saved with its PDF, a second press refused, changed, removed, never another owner's; the tax adds salary, profit share
// and other income, and leaves out salary TDS already in the tax statement; a company's own tax is not added.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 850000 + Math.floor(Math.random() * 4000) * 2;
const CO = B + 1; // a company, not a proprietorship
const OWNER = B, OTHER = B + 1;
const R = (r) => BigInt(Math.round(r * 100));
const YEAR = 2026, TODAY = "2026-12-22";
const DIR = mkdtempSync(path.join(tmpdir(), "f16-"));
process.env.PRIVATE_DIR = DIR;
let pool, data, tax, adv, MINE, THEIRS, DRAWER;
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const form = {
  employerName: "Acme Software Pvt Ltd", employerTan: "HYDA12345B", periodFrom: "2026-04-01", periodTo: "2026-09-30",
  grossSalary: R(900000), exemptions: R(50000), standardDeduction: R(75000), otherDeductions: 0n, taxableSalary: R(775000), tds: R(40000),
};

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  data = await import("../src/lib/my-money-business-data.ts");
  tax = await import("../src/lib/my-money-tax.ts");
  adv = await import("../src/lib/tax/advance-tax.ts");
  const c = await pool.getConnection();
  await c.query("SET FOREIGN_KEY_CHECKS = 0");
  await c.query("INSERT INTO acct_legal_businesses (id, legal_name, legal_form) VALUES (?, ?, 'PROPRIETORSHIP'), (?, ?, 'COMPANY')", [B, `Tax ${B}`, CO, `Co ${CO}`]);
  // Review D34 (23 Dec 2026): Form 16 saves keep a history line by the owner, so the owners are real app users here.
  for (const uid of [OWNER, OTHER]) await c.query("INSERT INTO acct_app_users (id, full_name, email, password_hash, status) VALUES (?, ?, ?, 'x', 'ACTIVE')", [uid, `Owner ${uid}`, `mmt-${uid}@t.test`]);
  // Books: sales 10,00,000 and running costs 2,00,000 in this tax year; last year's sale and a draft do not count.
  const acc = { cash: B * 10 + 1, sales: B * 10 + 2, rent: B * 10 + 3 };
  for (const [id, code, type, bal] of [[acc.cash, "1100", "ASSET", "DEBIT"], [acc.sales, "4000", "REVENUE", "CREDIT"], [acc.rent, "6100", "EXPENSE", "DEBIT"]])
    await c.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                   VALUES (?, ?, ?, ?, ?, 'TEST', ?, 1, 'ACTIVE', 1)`, [id, B, code, `Acct ${code}`, type, bal]);
  let n = 0;
  const journal = async (date, debitAcc, creditAcc, amount, status = "POSTED") => {
    n += 1;
    const [j] = await c.query(`INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, journal_no, entry_date, description, status, created_by)
                               VALUES (?, 1, ?, ?, 'Test', 'DRAFT', 1)`, [B, `T-${B}-${n}`, date]);
    await c.query("INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, debit, credit) VALUES (?, ?, 1, ?, ?, '0.00'), (?, ?, 2, ?, '0.00', ?)",
      [j.insertId, B, debitAcc, amount, j.insertId, B, creditAcc, amount]);
    if (status === "POSTED") await c.query("UPDATE acct_journal_entries SET status = 'POSTED', posted_at = NOW(), posted_by = 1 WHERE id = ?", [j.insertId]);
  };
  await journal("2026-06-15", acc.cash, acc.sales, "1000000.00");
  await journal("2026-07-01", acc.rent, acc.cash, "200000.00");
  await journal("2026-03-31", acc.cash, acc.sales, "999999.00"); // last tax year
  await journal("2026-08-01", acc.cash, acc.sales, "555555.00", "DRAFT"); // not posted

  const ownerAcc = async (owner, name) => (await c.query(
    "INSERT INTO acct_owner_accounts (legal_business_id, owner_user_id, account_name, kind, opening_balance, status) VALUES (?, ?, ?, 'BANK', 0, 'ACTIVE')", [B, owner, name]))[0].insertId;
  MINE = await ownerAcc(OWNER, "My SBI"); THEIRS = await ownerAcc(OTHER, "Partner's bank");
  const om = (dir, date, amount, account) => c.query(
    "INSERT INTO acct_owner_money (legal_business_id, entry_no, direction, entry_date, amount, account_kind, payment_method, created_by, owner_account_id) VALUES (?, ?, ?, ?, ?, 'BANK', 'BANK_TRANSFER', 1, ?)",
    [B, `OM-${B}-${dir}-${date}-${amount}`, dir, date, amount, account]);
  await om("IN", "2026-05-01", "50000.00", MINE);
  await om("IN", "2026-05-02", "7000.00", null);       // not linked to any account: the owner's
  await om("OUT", "2026-09-01", "30000.00", MINE);
  await om("OUT", "2026-09-02", "9999.00", THEIRS);    // another owner's
  await om("OUT", "2026-02-01", "8888.00", MINE);      // last tax year
  DRAWER = B * 10 + 9;
  await c.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by) VALUES (?, ?, 'C1', 'Counter', 'SHOP_CASH', 'Staff', 1, 1)`, [DRAWER, B]);
  const closing = (date, out, to, ownerAccount) => c.query(
    `INSERT INTO acct_cash_closings (legal_business_id, cash_account_id, closing_date, opening_amount, cash_in, cash_out, taken_out, expected_amount, counted_amount, difference, closed_by, taken_to, taken_owner_account_id)
     VALUES (?, ?, ?, 0, 0, 0, ?, 0, 0, 0, 1, ?, ?)`, [B, DRAWER, date, out, to, ownerAccount]);
  await closing("2026-10-01", "5000.00", "OWNER", MINE);
  await closing("2026-10-02", "1000.00", "OWNER", THEIRS);  // taken home by the other owner
  await closing("2026-10-03", "4000.00", "BANK", null);     // to the bank, not home
  await c.query(`INSERT INTO acct_expense_payments (legal_business_id, expense_id, payment_date, payment_method, payment_source, amount, status, created_by)
                 VALUES (?, 1, '2026-08-10', 'UPI', 'OWNER_PERSONAL', '3000.00', 'RECORDED', 1), (?, 1, '2026-08-11', 'UPI', 'OWNER_PERSONAL', '777.00', 'VOID', 1),
                        (?, 1, '2026-08-12', 'UPI', 'BUSINESS_BANK', '666.00', 'RECORDED', 1)`, [B, B, B]);
  await c.query(`INSERT INTO acct_purchase_payments (legal_business_id, division_id, purchase_id, payment_no, payment_date, amount, payment_method, payment_source, status, created_by)
                 VALUES (?, 1, 1, ?, '2026-08-15', '2000.00', 'UPI', 'OWNER_PERSONAL', 'VERIFIED', 1), (?, 1, 1, ?, '2026-08-16', '555.00', 'UPI', 'OWNER_PERSONAL', 'DRAFT', 1)`, [B, `PP-${B}-1`, B, `PP-${B}-2`]);
  const entry = (owner, date, amount, category) => c.query(
    "INSERT INTO acct_personal_entries (legal_business_id, owner_user_id, entry_date, kind, amount, account_id, category) VALUES (?, ?, ?, 'INCOME', ?, ?, ?)", [B, owner, date, amount, MINE, category]);
  await entry(OWNER, "2026-06-30", "50000.00", "Salary from business");
  await entry(OWNER, "2026-07-30", "10000.00", "Drawings from business");
  await entry(OWNER, "2026-08-30", "120000.00", "Rent received");
  await entry(OWNER, "2026-09-30", "5000.00", "Interest");
  await entry(OWNER, "2026-09-30", "40000.00", "Agriculture");          // exempt: left to the accountant
  await entry(OTHER, "2026-08-30", "99000.00", "Rent received");        // another owner's
  await entry(OWNER, "2026-03-30", "11000.00", "Rent received");        // last tax year
  // The tax statement (same PAN for a proprietor) carries the employer's salary TDS again, and a bank's TDS.
  await c.query(`INSERT INTO acct_tax_statement_lines (legal_business_id, tax_year, line_kind, party_name, tan, amount_paid, tax_amount, read_at)
                 VALUES (?, ?, 'TDS', 'Acme', 'HYDA12345B', '900000.00', '40000.00', NOW()), (?, ?, 'TDS', 'Bank', 'MUMB54321C', '25000.00', '2500.00', NOW()),
                        (?, ?, 'TDS', 'Co bank', 'MUMB54321C', '1.00', '3333.00', NOW())`, [B, YEAR, B, YEAR, CO, YEAR]);
  await c.query(`INSERT INTO acct_tax_challans (legal_business_id, tax_year, kind, paid_on, amount, status) VALUES (?, ?, 'ADVANCE', '2026-06-14', '50000.00', 'ACTIVE'),
                 (?, ?, 'ADVANCE', '2026-09-14', '9999.00', 'CANCELLED'), (?, ?, 'ADVANCE', '2026-06-14', '7777.00', 'ACTIVE')`, [B, YEAR, B, YEAR, CO, YEAR]);
  await c.query("SET FOREIGN_KEY_CHECKS = 1");
  c.release();
});

after(async () => {
  if (!enabled) return;
  const c = await pool.getConnection();
  await c.query("SET FOREIGN_KEY_CHECKS = 0");
  // Posted journals cannot be deleted (the database refuses), so the books and the company stay; a fresh random
  // company id is used each run.
  for (const t of ["acct_personal_form16", "acct_tax_challans", "acct_tax_statement_lines", "acct_personal_entries", "acct_purchase_payments", "acct_expense_payments",
    "acct_cash_closings", "acct_cash_accounts", "acct_owner_money", "acct_owner_accounts", "acct_audit_events", "acct_personal_history"])
    await c.query(`DELETE FROM ${t} WHERE legal_business_id IN (?, ?)`, [B, CO]);
  await c.query("DELETE FROM acct_app_users WHERE id IN (?, ?)", [OWNER, OTHER]);
  await c.query("SET FOREIGN_KEY_CHECKS = 1");
  c.release();
  await pool.end(); (await import("../src/lib/db.ts")).db.end?.();
  rmSync(DIR, { recursive: true, force: true });
});

test("1.76: the profit share comes from this tax year's posted books; money in and out is only this owner's", { skip: !enabled }, async () => {
  const b = await data.loadBusinessForOwner(pool, B, OWNER, YEAR, TODAY);
  assert.equal(b.from, "2026-04-01");
  assert.equal(b.upTo, TODAY);
  assert.equal(b.netProfit, R(800000), "sales 10,00,000 less costs 2,00,000; last year's sale and the draft left out");
  assert.equal(b.investorShares, 0n, "no investor agreements");
  assert.equal(b.yourShare, R(800000));
  assert.equal(b.projectedShare, adv.projectYearProfit(R(800000), YEAR, TODAY).projected);
  assert.equal(b.putIn, R(57000), "into the business from my account and an unlinked one");
  assert.equal(b.takenOut, R(30000 + 5000), "taken from the business, and shop cash taken home; not the other owner's, not the bank's, not last year's");
  assert.equal(b.costsYouPaid, R(3000 + 2000), "recorded / verified payments from my own pocket only");
  assert.equal(b.salaryEntries, R(50000));
  assert.equal(b.drawingEntries, R(10000));
  assert.equal(b.notTakenYet, R(800000 - 35000), "My money's own drawings note is not taken off a second time");
  assert.equal(b.otherIncome, R(125000), "rent and interest of this year; agriculture, another owner's and last year's left out");
});

test("1.76: before the tax year starts nothing is read as profit", { skip: !enabled }, async () => {
  const b = await data.loadBusinessForOwner(pool, B, OWNER, 2027, TODAY);
  assert.equal(b.started, false);
  assert.equal(b.netProfit, 0n);
  assert.equal(b.projectedShare, 0n);
});

test("1.76: a Form 16 is saved with its PDF; a second press adds nothing; another owner cannot see, change or remove it", { skip: !enabled }, async () => {
  const both = await Promise.all([
    data.saveForm16(pool, { businessId: B, ownerId: OWNER, taxYear: YEAR, id: null, f: form, readByAssistant: true, file: { buffer: PDF, name: "form16.pdf" } }),
    data.saveForm16(pool, { businessId: B, ownerId: OWNER, taxYear: YEAR, id: null, f: form, readByAssistant: true, file: { buffer: PDF, name: "form16.pdf" } }),
  ]);
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true]);
  assert.match(both.find((r) => !r.ok).problem, /already saved/);
  const list = await data.loadForm16s(pool, B, OWNER, YEAR);
  assert.equal(list.length, 1);
  assert.equal(list[0].taxableSalary, R(775000));
  assert.equal(list[0].hasFile, true);
  assert.equal(list[0].readByAssistant, true);
  const [[row]] = await pool.query("SELECT file_key, file_size, file_sha256 FROM acct_personal_form16 WHERE id = ?", [list[0].id]);
  assert.equal(Number(row.file_size), PDF.length);
  const { readStoredFile } = await import("../src/lib/document-storage.ts");
  assert.match(String(row.file_key), new RegExp(`^personal/${B}/${OWNER}/`), "kept in the owner's own folder (review D34)");
  assert.deepEqual(await readStoredFile(String(row.file_key)), PDF, "the PDF kept is the one uploaded");

  assert.deepEqual(await data.loadForm16s(pool, B, OTHER, YEAR), [], "another owner sees nothing");
  assert.deepEqual(await data.loadForm16s(pool, B, OWNER, YEAR - 1), [], "another tax year sees nothing");
  const theirs = await data.saveForm16(pool, { businessId: B, ownerId: OTHER, taxYear: YEAR, id: list[0].id, f: { ...form, tds: 0n }, readByAssistant: false, file: null });
  assert.equal(theirs.ok, false);
  assert.equal(await data.removeForm16(pool, B, OTHER, list[0].id), false);
  assert.equal((await data.loadForm16s(pool, B, OWNER, YEAR))[0].tds, R(40000), "unchanged");
});

// Added 24 Dec 2026 (review D35-01, P0), Ravi Shanker Vidapalapati. Failed on 81f72c4: the Form 16 history (with the
// employer, salary and tax figures) was in the shared history, so another owner's SQL backup and Audit > Changes had it.
test("D35-01: Form 16 history is private: never in the shared history, never in another owner's backup; in the owner's own", { skip: !enabled }, async () => {
  const [shared] = await pool.query("SELECT action, details_json FROM acct_audit_events WHERE legal_business_id = ? AND subject_type LIKE 'PERSONAL\\_%'", [B]);
  assert.deepEqual(shared, [], "no private line in the shared history");
  const [mine] = await pool.query("SELECT owner_user_id, action, details_json FROM acct_personal_history WHERE legal_business_id = ? AND subject_type = 'PERSONAL_FORM16' ORDER BY id", [B]);
  assert.ok(mine.length >= 1, "the owner's own history has it");
  assert.ok(mine.every((r) => Number(r.owner_user_id) === OWNER));
  assert.match(String(mine[0].details_json), /Acme Software/);
  const { dumpSql } = await import("../src/lib/backup-dump.ts");
  const take = async (person) => { let out = ""; for await (const part of dumpSql(pool, async () => {}, B, person)) out += part; return out; };
  const theirs = await take(OTHER);
  // (The business's own tax statement, Form 26AS of its PAN, is a company record and stays in a company copy; the
  // Form 16 details are the owner's: full employer name, file, history.)
  assert.doesNotMatch(theirs, /Acme Software Pvt Ltd|PERSONAL_FORM16|form16\.pdf/, "another owner's backup has none of it");
  const own = await take(OWNER);
  assert.match(own, /Acme Software/, "the owner's own backup keeps their history");
  // Audit > Changes reads the shared history with the same rule.
  const { notPrivate } = await import("../src/lib/private-history-rule.ts");
  await pool.query(`INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
                    VALUES (?, ?, 'FORM16_SAVED', 'PERSONAL_FORM16', 1, '{"employer":"Old line"}')`, [B, OWNER]);
  const [listed] = await pool.query(`SELECT COUNT(*) AS n FROM acct_audit_events e WHERE e.legal_business_id = ? AND ${notPrivate("e")} AND e.details_json LIKE '%Old line%'`, [B]);
  assert.equal(Number(listed[0].n), 0, "an old private line in the shared history is never listed");
  assert.doesNotMatch(await take(OTHER), /Old line/, "nor copied into a backup");
});

test("1.76: a file that is not a PDF is refused and nothing is saved", { skip: !enabled }, async () => {
  const before = (await data.loadForm16s(pool, B, OWNER, YEAR)).length;
  const r = await data.saveForm16(pool, { businessId: B, ownerId: OWNER, taxYear: YEAR, id: null, f: { ...form, employerName: "Other Ltd" }, readByAssistant: false, file: { buffer: Buffer.from("hello"), name: "x.pdf" } });
  assert.equal(r.ok, false);
  assert.equal((await data.loadForm16s(pool, B, OWNER, YEAR)).length, before);
});

test("1.76: the tax adds salary, the projected profit share and other income; salary TDS is counted once", { skip: !enabled }, async () => {
  const b = await data.loadBusinessForOwner(pool, B, OWNER, YEAR, TODAY);
  const f16 = await data.loadForm16s(pool, B, OWNER, YEAR);
  const t = await data.ownerTax(B, YEAR, TODAY, b, f16);
  assert.equal(t.proprietor, true);
  assert.equal(t.salary, R(775000));
  assert.equal(t.business, b.projectedShare);
  assert.equal(t.other, R(125000));
  assert.equal(t.total, R(775000) + b.projectedShare + R(125000));
  const expected = adv.estimateTax({ legalForm: "PROPRIETORSHIP", income: t.total, taxYear: YEAR, regime: "NEW" });
  assert.equal(t.estimate.total, expected.total);
  assert.equal(t.paid.salaryTds, R(40000));
  assert.equal(t.paid.businessTds, R(2500), "the employer's TDS in the statement is the Form 16's, not added again");
  assert.equal(t.tdsChecks[0].note, null, "Form 16 and the statement agree for that TAN");
  assert.equal(t.paid.challans, R(50000), "the cancelled challan and the company's are left out");
  assert.equal(t.balance, expected.total - R(92500));
  assert.ok(t.next && t.next.due > TODAY, "the next advance tax date is ahead of today");
});

test("1.76: changing a Form 16 changes the tax; removing it takes it off (kept, not deleted)", { skip: !enabled }, async () => {
  const [f] = await data.loadForm16s(pool, B, OWNER, YEAR);
  const r = await data.saveForm16(pool, { businessId: B, ownerId: OWNER, taxYear: YEAR, id: f.id, f: { ...form, taxableSalary: R(675000), exemptions: R(150000) }, readByAssistant: false, file: null });
  assert.equal(r.ok, true);
  const [g] = await data.loadForm16s(pool, B, OWNER, YEAR);
  assert.equal(g.taxableSalary, R(675000));
  assert.equal(g.hasFile, true, "the PDF stays when no new one is chosen");
  assert.equal(await data.removeForm16(pool, B, OWNER, f.id), true);
  assert.equal(await data.removeForm16(pool, B, OWNER, f.id), false, "a second remove does nothing");
  assert.deepEqual(await data.loadForm16s(pool, B, OWNER, YEAR), []);
  const [[kept]] = await pool.query("SELECT status FROM acct_personal_form16 WHERE id = ?", [f.id]);
  assert.equal(kept.status, "REMOVED");
  const b = await data.loadBusinessForOwner(pool, B, OWNER, YEAR, TODAY);
  const t = await data.ownerTax(B, YEAR, TODAY, b, []);
  assert.equal(t.salary, 0n);
  assert.equal(t.paid.businessTds, R(42500), "with no Form 16, every statement TDS line counts");
});

test("1.76: a company pays its own tax: its profit, TDS and challans are not added to the owner's tax", { skip: !enabled }, async () => {
  const b = await data.loadBusinessForOwner(pool, CO, OWNER, YEAR, TODAY);
  const t = await data.ownerTax(CO, YEAR, TODAY, { ...b, projectedShare: R(500000), otherIncome: 0n }, [{ ...form, id: 1, fileName: null, hasFile: false, readByAssistant: false }]);
  assert.equal(t.proprietor, false);
  assert.equal(t.business, 0n);
  assert.equal(t.paid.businessTds, 0n);
  assert.equal(t.paid.challans, 0n);
  assert.equal(t.total, R(775000));
  assert.ok(tax.personalTax);
});
