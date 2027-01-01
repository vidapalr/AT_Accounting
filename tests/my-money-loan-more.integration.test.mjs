// Author: Ravi Shanker Vidapalapati
// Created (1 Jan 2027, owner 1 Jan 13:01 and 13:16, migration 158): through the real loaders on a real test database:
// the brother's spending on the owner's SBI card added to his loan ("lent more", paid from the card) and his payment
// straight to the card ("received", into the card) keep the card and the loan in step; the card due 20 days after the
// bill gives the exact date; the Year statements check still agrees to the rupee.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 1020000 + Math.floor(Math.random() * 4000) * 2;
const OWNER = B;
const R = (r) => BigInt(Math.round(r * 100));
let pool, money, year, card, loan;

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  money = await import("../src/lib/personal-money-data.ts");
  year = await import("../src/lib/my-money-year-data.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name, legal_form) VALUES (?, ?, 'PROPRIETORSHIP')", [B, `Loan more ${B}`]);
  const [c] = await pool.query(`INSERT INTO acct_owner_accounts (legal_business_id, owner_user_id, account_name, kind, credit_limit, bill_day, due_day, due_after_days, opening_balance, opening_date)
     VALUES (?, ?, 'SBI credit card', 'CREDIT_CARD', '100000.00', 18, NULL, 20, '-34842.13', '2026-12-31')`, [B, OWNER]);
  card = c.insertId;
  const [l] = await pool.query(`INSERT INTO acct_personal_loans (legal_business_id, owner_user_id, direction, party_name, start_date, opening_outstanding)
     VALUES (?, ?, 'GIVEN', 'Brother - SBI card', '2027-01-01', '34842.13')`, [B, OWNER]);
  loan = l.insertId;
  await pool.query("INSERT INTO acct_personal_settings (legal_business_id, owner_user_id, start_date) VALUES (?, ?, '2027-01-01')", [B, OWNER]);
  await pool.query("INSERT INTO acct_personal_start_balances (legal_business_id, owner_user_id, account_id, start_date, balance, found_balance) VALUES (?, ?, ?, '2027-01-01', '-34842.13', '-34842.13')", [B, OWNER, card]);
  const entry = (d, kind, amount) => pool.query(
    "INSERT INTO acct_personal_entries (legal_business_id, owner_user_id, entry_date, kind, amount, interest_amount, account_id, loan_id) VALUES (?, ?, ?, ?, ?, '0.00', ?, ?)",
    [B, OWNER, d, kind, amount, card, loan]);
  await entry("2027-01-10", "LOAN_GIVEN", "2000.00");     // he spends 2,000 more on the card
  await entry("2027-01-15", "LOAN_RECEIVED", "5000.00");  // he pays 5,000 straight to the card
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});

after(async () => {
  if (!enabled) return;
  for (const t of ["acct_personal_entries", "acct_personal_start_balances", "acct_personal_settings", "acct_personal_loans", "acct_owner_accounts"])
    await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [B]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [B]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  await pool.end(); (await import("../src/lib/db.ts")).db.end?.();
});

test("lent more from the card and his payment to the card move the card and his loan together", { skip: !enabled }, async () => {
  const d = await money.loadPersonalMoney(pool, B, OWNER, "2027-01-20");
  const c = d.accounts.find((a) => a.id === card);
  const l = d.loans.find((x) => x.id === loan);
  assert.equal(c.balance, R(-31842.13), "34,842.13 + 2,000 - 5,000 owed");
  assert.equal(l.outstanding, R(31842.13), "he owes exactly what the card owes");
  assert.equal(c.dueAfterDays, 20);
  // The 18 Jan bill's cycle began before the My money start, so its amount is the card's own; its due date is known.
  assert.deepEqual(c.card.billUnknown, { billOn: "2027-01-18", dueOn: "2027-02-07" }, "the 18 Jan bill is due 20 days later");
  assert.equal(c.card.nextDue, "2027-02-07");
});

test("the Year statements check agrees after lent more and received", { skip: !enabled }, async () => {
  const y = await year.loadYearPackage(pool, B, OWNER, 2026, "2027-01-20");
  assert.equal(y.check.gap, 0n, JSON.stringify(y.check, (k, v) => (typeof v === "bigint" ? v.toString() : v)));
  assert.equal(y.balance.netWorth, 0n, "owed on the card = owed to him by his brother");
});
