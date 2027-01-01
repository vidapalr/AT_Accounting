// Author: Ravi Shanker Vidapalapati
// Created (23 Dec 2026, tracker 4.7): the Forecasts page's figures through the real loader on a real test database.
// Sales come from posted ledger lines only (a draft does not count); days before the first posted entry are not taken
// as zero; money uses only the business's own banks and drawers, without opening balances or investor banks; items
// count sales less returns in the person's own places only.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 960000 + Math.floor(Math.random() * 4000) * 2;
const DIV1 = B, DIV2 = B + 1, USER = B;
const TODAY = "2026-12-20"; // a Sunday
const add = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const isSunday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;
let pool, data;
let jno = 0;

async function journal(date, lines, { status = "POSTED", source = "SALE" } = {}) {
  const [r] = await pool.query(
    `INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, journal_no, entry_date, description, created_by, status, source_type, source_id)
     VALUES (?, 1, ?, ?, 'test', ?, 'DRAFT', ?, ?)`, [B, `FC-${B}-${++jno}`, date, USER, source, jno]);
  // Lines go into a draft, then it is posted, as the app does (the database refuses lines on a posted journal).
  await pool.query("INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, debit, credit) VALUES ?",
    [lines.map(([account, debit, credit], i) => [r.insertId, B, i + 1, account, debit, credit])]);
  if (status !== "DRAFT") await pool.query("UPDATE acct_journal_entries SET status = ?, posted_at = NOW(), posted_by = ? WHERE id = ?", [status, USER, r.insertId]);
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  data = await import("../src/lib/forecast-data.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [B, `Forecast ${B}`]);
  const acct = async (code, type, nb) => {
    const [r] = await pool.query(`INSERT INTO acct_chart_of_accounts (legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance)
      VALUES (?, ?, ?, ?, 'X', ?)`, [B, code, code, type, nb]);
    return r.insertId;
  };
  const SALES = await acct("4000", "REVENUE", "CREDIT"), BANKGL = await acct("1100", "ASSET", "DEBIT"),
    CASHGL = await acct("1000", "ASSET", "DEBIT"), INVGL = await acct("1150", "ASSET", "DEBIT"), EXP = await acct("6100", "EXPENSE", "DEBIT"),
    CAPITAL = await acct("3000", "EQUITY", "CREDIT");
  const bank = (own, gl) => pool.query(`INSERT INTO acct_bank_accounts (legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code,
      account_type, account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, gl_account_id, status)
      VALUES (?, ?, ?, 'x', 'Bank', 'X', 'CURRENT', 'x', 'x', 'x', '1234', ?, ?, ?, 'ACTIVE')`, [B, own, own, `${B}${own}`, USER, gl]);
  await bank("BUSINESS", BANKGL);
  await bank("INVESTOR", INVGL);
  await pool.query(`INSERT INTO acct_cash_accounts (legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status)
    VALUES (?, 'C1', 'Drawer', 'SHOP_CASH', 'x', ?, ?, 'ACTIVE')`, [B, CASHGL, USER]);

  // Opening balance of 1,00,000 in the bank on the first day (not part of the pace).
  const first = add(TODAY, -139);
  await journal(first, [[BANKGL, 100000, 0], [CAPITAL, 0, 100000]], { source: "OPENING_BALANCE" });
  // Every day: Sundays sell 700, other days 100, all into the drawer; rent of 150 a day from the bank.
  for (let d = add(first, 1); d <= TODAY; d = add(d, 1)) {
    const amt = isSunday(d) ? 700 : 100;
    await journal(d, [[CASHGL, amt, 0], [SALES, 0, amt]]);
    await journal(d, [[EXP, 150, 0], [BANKGL, 0, 150]], { source: "EXPENSE" });
  }
  // A draft sale (not posted) and investor money must not count.
  await journal(TODAY, [[CASHGL, 99999, 0], [SALES, 0, 99999]], { status: "DRAFT" });
  await journal(TODAY, [[INVGL, 50000, 0], [CAPITAL, 0, 50000]], { source: "FUNDING" });

  // Stock: two divisions, one place each (numbers below each movement).
  const place = async (div) => {
    const [r] = await pool.query(`INSERT INTO acct_inventory_locations (legal_business_id, division_id, location_code, location_name, location_type, created_by, status)
      VALUES (?, ?, ?, ?, 'RETAIL', ?, 'ACTIVE')`, [B, div, `L${div}`, `Shop ${div}`, USER]);
    return r.insertId;
  };
  const L1 = await place(DIV1), L2 = await place(DIV2);
  const item = async (div, name) => {
    const [p] = await pool.query("INSERT INTO acct_products (legal_business_id, division_id, category_id, product_code, product_name, created_by) VALUES (?, ?, 1, ?, ?, ?)",
      [B, div, `P${name}`, name, USER]);
    const [v] = await pool.query("INSERT INTO acct_product_variants (legal_business_id, division_id, product_id, sku, created_by, status) VALUES (?, ?, ?, ?, ?, 'ACTIVE')",
      [B, div, p.insertId, `S${name}${B}`, USER]);
    return v.insertId;
  };
  const SAREE = await item(DIV1, "Saree"), SHIRT = await item(DIV2, "Shirt");
  const move = (v, loc, div, date, type, q) => pool.query(`INSERT INTO acct_stock_movements (legal_business_id, division_id, location_id, variant_id, movement_date, movement_type, source_type, source_id, source_line_id, quantity_change, unit_cost, total_cost, created_by)
      VALUES (?, ?, ?, ?, ?, ?, 'TEST', 1, ?, ?, 0, 0, ?)`, [B, div, loc, v, date, type, ++jno, q, USER]);
  await move(SAREE, L1, DIV1, add(TODAY, -60), "PURCHASE_RECEIPT", 100);
  await move(SAREE, L1, DIV1, add(TODAY, -40), "SALE", -40); // older than 30 days: not in the pace
  await move(SAREE, L1, DIV1, add(TODAY, -10), "SALE", -36);
  await move(SAREE, L1, DIV1, add(TODAY, -5), "SALES_RETURN", 6); // net sold in 30 days: 30 -> 1 a day; on hand 30
  await move(SHIRT, L2, DIV2, add(TODAY, -60), "PURCHASE_RECEIPT", 10);
  await move(SHIRT, L2, DIV2, add(TODAY, -3), "SALE", -9); // 0.3 a day, 1 left -> 3 days
  // Review D35-04 (1 Jan 2027): records dated after today never count. A receipt of 1,000 sarees and a sale of 5
  // shirts dated later, a big sale today (not a complete day) and money dated later.
  await move(SAREE, L1, DIV1, add(TODAY, 5), "PURCHASE_RECEIPT", 1000);
  await move(SHIRT, L2, DIV2, add(TODAY, 2), "SALE", -5);
  await journal(TODAY, [[CASHGL, 500000, 0], [SALES, 0, 500000]]);
  await journal(add(TODAY, 3), [[CASHGL, 800000, 0], [SALES, 0, 800000]]);
});

after(async () => {
  if (!enabled) return;
  // Clean-up may fail (posted journals keep their user); the connections are closed either way, so the suite ends.
  try {
    // Posted journals cannot be deleted (the database refuses, as in the app); the company id is random and unused again.
    for (const t of ["acct_bank_accounts", "acct_cash_accounts", "acct_stock_movements", "acct_product_variants", "acct_products", "acct_inventory_locations"])
      await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [B]);
  } finally {
    await pool.end();
    await (await import("../src/lib/db.ts")).db.end();
  }
});

// Changed 1 Jan 2027 (review D35-04): the figures stop at yesterday, the last complete day (stock on hand at today);
// records dated later never count. Before: today's part-day and later-dated records counted.
test("forecasts read posted sales, own money without opening or investor banks, and items in the person's places", { skip: !enabled }, async () => {
  const f = await data.loadForecasts({ legal_business_id: B, role: "GROUP_OWNER" }, TODAY);
  const LAST = add(TODAY, -1);
  assert.equal(f.lastDay, LAST);
  // Next 30 days from today (20 Dec, a Sunday, to 18 Jan): 5 Sundays at 700, 25 days at 100. The draft of 99,999,
  // today's 5,00,000 and the 8,00,000 dated later are not history.
  assert.equal(f.sales.next30, (5n * 700n + 25n * 100n) * 100n);
  assert.equal(f.sales.accuracy.method, 0);
  // Money: pace over the 90 complete days to yesterday, without the opening, today's sale or the later one.
  const sales90 = Array.from({ length: 90 }, (_, i) => (isSunday(add(LAST, -i)) ? 700 : 100)).reduce((a, b) => a + b, 0);
  const pace = BigInt(Math.trunc(((sales90 - 90 * 150) * 100) / 90));
  assert.equal(f.money.averageDailyChange, pace);
  assert.equal(f.money.daysOfHistory, 90);
  assert.equal(f.money.state, pace > 0n ? "GROWING" : pace === 0n ? "STEADY" : "FALLING");
  // Items: the owner sees both; shirt first (3 days), saree at 30 days: the 1,000 sarees and the 5 shirts dated later
  // are neither on hand nor sold.
  assert.deepEqual(f.runningOut.map((i) => [i.name.split(" ")[0], i.onHand, i.daysLeft]), [["Shirt", 1, 3], ["Saree", 30, 30]]);
  // A manager of division 2 sees only the shirt.
  const m = await data.loadForecasts({ legal_business_id: B, role: "DIVISION_MANAGER", scope: { all: false, divisions: [DIV2], branches: [] } }, TODAY);
  assert.deepEqual(m.runningOut.map((i) => i.name.split(" ")[0]), ["Shirt"]);
});

test("a company with no posted entries gets 'not enough history', never zero forecasts", { skip: !enabled }, async () => {
  const f = await data.loadForecasts({ legal_business_id: B + 1, role: "GROUP_OWNER" }, TODAY);
  assert.equal(f.firstDay, null);
  assert.equal(f.sales.next30, null);
  assert.equal(f.sales.baseline30, null);
  assert.equal(f.money.averageDailyChange, null);
  assert.equal(f.money.state, null, "not enough history: no state, never growing");
  assert.deepEqual(f.runningOut, []);
});
