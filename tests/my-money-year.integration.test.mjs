// Author: Ravi Shanker Vidapalapati
// Created (1 Jan 2027, tracker: My money Year statements): the tax package through the real routines
// (loadYearPackage, loadYearLines, businessEquity, businessBanks, yearWorkbook) on a real test database (migration 157
// applied): the business's posted books give the owner's profit share and money in the business; My money gives the
// accounts, loans and investments; earlier income counts once; removed lines and another owner's rows never count;
// the check from the start agrees to the rupee; the Excel file carries the same figures.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 860000 + Math.floor(Math.random() * 4000) * 2;
const OWNER = B, OTHER = B + 1;
const ACC = { bank: B * 10 + 1, capital: B * 10 + 2, investor: B * 10 + 3, sales: B * 10 + 4, costs: B * 10 + 5 };
const R = (r) => BigInt(Math.round(r * 100));
const TODAY = "2027-01-20", START = "2027-01-01";
let pool, year, excel, n = 0;

async function journal(date, debitAcc, creditAcc, amount) {
  n += 1;
  const [j] = await pool.query(`INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, journal_no, entry_date, description, source_type, source_id, status, created_by)
     VALUES (?, ?, ?, ?, 'Test', 'MANUAL', NULL, 'DRAFT', 1)`, [B, B, `J-${B}-${n}`, date]);
  await pool.query("INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, debit, credit) VALUES (?, ?, 1, ?, ?, '0.00'), (?, ?, 2, ?, '0.00', ?)",
    [j.insertId, B, debitAcc, amount, j.insertId, B, creditAcc, amount]);
  await pool.query("UPDATE acct_journal_entries SET status = 'POSTED', posted_at = NOW(), posted_by = 1 WHERE id = ?", [j.insertId]);
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  year = await import("../src/lib/my-money-year-data.ts");
  excel = await import("../src/lib/my-money-year-excel.ts");
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, email, password_hash, status) VALUES (1, 'Test owner', 'owner1@x.test', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name, legal_form) VALUES (?, ?, 'PROPRIETORSHIP')", [B, `Year ${B}`]);
  await pool.query("INSERT INTO acct_financial_years (id, legal_business_id, label, starts_on, ends_on, status) VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 'OPEN')", [B, B]);
  for (const [id, code, type, bal, name] of [[ACC.bank, "1010", "ASSET", "DEBIT", "Bank"], [ACC.capital, "3000", "EQUITY", "CREDIT", "Owner capital"],
    [ACC.investor, "3200", "EQUITY", "CREDIT", "Investor capital"], [ACC.sales, "4000", "REVENUE", "CREDIT", "Sales"], [ACC.costs, "6000", "EXPENSE", "DEBIT", "Costs"]]) {
    await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                      VALUES (?, ?, ?, ?, ?, 'TEST', ?, 1, 'ACTIVE', 1)`, [id, B, code, name, type, bal]);
  }
  await pool.query(`INSERT INTO acct_bank_accounts (legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, gl_account_id)
     VALUES (?, 'BUSINESS', 'SBI current', 'Abhiram Group', 'State Bank of India', 'SBIN0004361', 'CURRENT', 'x', 'x', 'x', '0263', ?, 1, 'VERIFIED', 'ACTIVE', ?)`, [B, `fp-year-${B}`, ACC.bank]);
  await journal("2026-05-01", ACC.bank, ACC.capital, "100000.00");   // owner puts in 1,00,000
  await journal("2026-06-01", ACC.bank, ACC.investor, "50000.00");   // an investor's money: not the owner's
  await journal("2026-12-20", ACC.bank, ACC.sales, "30000.00");      // sales before the My money start
  await journal("2027-01-10", ACC.bank, ACC.sales, "20000.00");      // after the start
  await journal("2027-01-11", ACC.costs, ACC.bank, "5000.00");

  // My money: one bank, one loan, one fund, a Form 16, earlier income.
  const [a] = await pool.query(`INSERT INTO acct_owner_accounts (legal_business_id, owner_user_id, account_name, kind, opening_balance, opening_date, status)
     VALUES (?, ?, 'Canara savings', 'BANK', '10000.00', '2026-12-31', 'ACTIVE')`, [B, OWNER]);
  const bank = a.insertId;
  await pool.query(`INSERT INTO acct_owner_accounts (legal_business_id, owner_user_id, account_name, kind, opening_balance, opening_date, status)
     VALUES (?, ?, 'Not mine', 'BANK', '999999.00', '2026-12-31', 'ACTIVE')`, [B, OTHER]);
  await pool.query("INSERT INTO acct_personal_settings (legal_business_id, owner_user_id, start_date) VALUES (?, ?, ?)", [B, OWNER, START]);
  await pool.query("INSERT INTO acct_personal_start_balances (legal_business_id, owner_user_id, account_id, start_date, balance, found_balance) VALUES (?, ?, ?, ?, '10000.00', '10000.00')", [B, OWNER, bank, START]);
  const [l] = await pool.query(`INSERT INTO acct_personal_loans (legal_business_id, owner_user_id, direction, party_name, start_date, opening_outstanding, emi_amount, emi_day)
     VALUES (?, ?, 'TAKEN', 'Canara home loan', ?, '50000.00', '5000.00', 12)`, [B, OWNER, START]);
  await pool.query(`INSERT INTO acct_personal_investments (legal_business_id, owner_user_id, kind, name, opening_invested, current_value, value_on)
     VALUES (?, ?, 'MUTUAL_FUND', 'SBI Small Cap', '20000.00', '22000.00', ?)`, [B, OWNER, TODAY]);
  const entry = (d, kind, amount, interest, category, loan = null) => pool.query(
    "INSERT INTO acct_personal_entries (legal_business_id, owner_user_id, entry_date, kind, amount, interest_amount, account_id, category, loan_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [B, OWNER, d, kind, amount, interest, bank, category, loan]);
  await entry("2027-01-05", "EXPENSE", "1000.00", "0.00", "Groceries");
  await entry("2027-01-06", "INCOME", "200.00", "0.00", "Interest");
  await entry("2027-01-12", "LOAN_PAID", "5000.00", "1000.00", null, l.insertId);
  await pool.query(`INSERT INTO acct_personal_form16 (legal_business_id, owner_user_id, tax_year, employer_name, employer_tan, period_from, period_to, gross_salary, standard_deduction, taxable_salary, tds)
     VALUES (?, ?, 2026, 'Cigniti Technologies', 'HYDC00982C', '2026-04-01', '2026-06-04', '455616.09', '75000.00', '380616.09', '27572.00')`, [B, OWNER]);
  const line = (owner, kind, amount, status = "ACTIVE") => pool.query(
    "INSERT INTO acct_personal_year_lines (legal_business_id, owner_user_id, tax_year, kind, amount, received_on, note, status) VALUES (?, ?, 2026, ?, ?, '2026-12-27', 'Canara', ?)", [B, owner, kind, amount, status]);
  await line(OWNER, "INTEREST_SAVINGS", "329.00");
  await line(OWNER, "DIVIDEND", "5000.00", "REMOVED");   // removed: never counts
  await line(OTHER, "INTEREST_SAVINGS", "77777.00");     // another owner's: never counts
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});

after(async () => {
  if (!enabled) return;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  // Posted journals cannot be deleted; a fresh random company id is used each run.
  for (const t of ["acct_personal_year_lines", "acct_personal_form16", "acct_personal_entries", "acct_personal_investments", "acct_personal_loans",
    "acct_personal_start_balances", "acct_personal_settings", "acct_owner_accounts", "acct_bank_accounts"])
    await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [B]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  await pool.end(); (await import("../src/lib/db.ts")).db.end?.();
});

test("Year statements: profit share and money in the business from the books; earlier income once; the check agrees", { skip: !enabled }, async () => {
  const y = await year.loadYearPackage(pool, B, OWNER, 2026, TODAY);
  const inc = Object.fromEntries(y.pnl.income.map((l) => [l.label, l.amount]));
  assert.equal(inc["Salary (after the standard deduction)"], R(380616.09));
  assert.equal(inc["Abhiram Group: your share of the profit so far"], R(45000), "30,000 + 20,000 sales - 5,000 costs");
  assert.equal(inc.Interest, R(529), "200 in My money + 329 earlier; the removed line and another owner's line are left out");
  assert.equal(y.equityNow, R(145000), "1,00,000 put in + 45,000 profit; the investor's 50,000 is not the owner's");
  assert.deepEqual(y.banks.map((b) => [b.label, b.balance]), [["SBI current", R(195000)]]);
  const assets = Object.fromEntries(y.balance.assets.map((l) => [l.label, l.amount]));
  assert.equal(assets["Canara savings"], R(4200), "10,000 - 1,000 + 200 - 5,000");
  assert.equal(assets["Not mine"], undefined, "another owner's account");
  assert.equal(y.balance.netWorth, R(4200 + 22000 + 145000 - 46000));
  assert.equal(y.check.opening, R(10000 - 50000 + 20000 + 130000), "start: money in the business was 1,30,000 on 31 Dec");
  assert.equal(y.check.businessShare, R(15000), "profit from the start: 20,000 - 5,000");
  assert.equal(y.check.gap, 0n, JSON.stringify(y.check, (k, v) => (typeof v === "bigint" ? v.toString() : v)));
  assert.equal(y.tax.paid.salaryTds, R(27572));
  assert.equal(y.itr.otherSources, R(529));
});

test("Year statements: the Excel file carries the same figures, one sheet per part", { skip: !enabled }, async () => {
  const y = await year.loadYearPackage(pool, B, OWNER, 2026, TODAY);
  const buf = await excel.yearWorkbook(y, "Test owner");
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  assert.deepEqual(wb.worksheets.map((s) => s.name), ["Profit and loss", "Balance sheet", "Portfolio", "ITR figures", "Abhiram Group", "Earlier this year"]);
  const find = (sheet, label) => { let v; wb.getWorksheet(sheet).eachRow((r) => { if (r.getCell(1).value === label) v = r.getCell(2).value; }); return v; };
  assert.equal(find("Balance sheet", "What I own, less what I owe"), 125200);
  assert.equal(find("Profit and loss", "Total income"), Number(y.pnl.totalIncome) / 100);
  assert.equal(find("Abhiram Group", "Net value to you (in the balance sheet)"), 145000);
});
