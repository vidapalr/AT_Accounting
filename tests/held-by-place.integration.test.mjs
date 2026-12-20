// Author: Ravi Shanker Vidapalapati
// Created (19 Dec 2026, tracker 1.74): "Money held by the group" read from a real test database (loadHeldLines):
// only the group's own bank and drawer accounts, posted entries up to the date, reversed entries and reversals left
// out, another company's lines never counted.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const C = 900000 + Math.floor(Math.random() * 4000) * 2;
const ACC = { bank: C * 10 + 1, drawer: C * 10 + 2, invBank: C * 10 + 3, sales: C * 10 + 4 };
const BR2 = C;
let pool, load, rows, flows, n = 0;

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  ({ loadHeldLines: load, loadStockFlows: flows } = await import("../src/lib/held-by-place-data.ts"));
  ({ heldRows: rows } = await import("../src/lib/held-by-place.ts"));
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const b of [C, C + 1]) {
    await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [b, `Held ${b}`]);
    await pool.query("INSERT INTO acct_financial_years (id, legal_business_id, label, starts_on, ends_on, status) VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 'OPEN')", [b, b]);
    await pool.query(`INSERT INTO acct_accounting_periods (id, legal_business_id, fiscal_year_label, period_no, period_name, start_date, end_date, status, created_by)
                      VALUES (?, ?, '2026-27', 9, 'December 2026', '2026-12-01', '2026-12-31', 'OPEN', 1)`, [b, b]);
  }
  for (const [id, code, type, bal] of [[ACC.bank, "1100", "ASSET", "DEBIT"], [ACC.drawer, "1001", "ASSET", "DEBIT"], [ACC.invBank, "1199", "ASSET", "DEBIT"], [ACC.sales, "4000", "REVENUE", "CREDIT"]]) {
    await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                      VALUES (?, ?, ?, ?, ?, 'TEST', ?, 1, 'ACTIVE', 1)`, [id, C, code, `Acct ${code}`, type, bal]);
  }
  const bank = (id, owner, gl) => pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, gl_account_id)
     VALUES (?, ?, ?, 'A', 'A', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE', ?)`, [id, C, owner, `fp-held-${id}`, gl]);
  await bank(C, "BUSINESS", ACC.bank);
  await bank(C + 1, "INVESTOR", ACC.invBank);
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status)
                    VALUES (?, ?, ?, 'Counter', 'SHOP_CASH', 'Staff', ?, 1, 'ACTIVE')`, [C, C, `H${C}`, ACC.drawer]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) { await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

/** A posted entry of `amount` rupees: money account debited (in) or credited (out), the other side to sales. */
async function entry(biz, money, amount, { out = false, date = "2026-12-10", source = "SALES_RECEIPT", branch = BR2 } = {}) {
  n += 1;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  const [j] = await pool.query(`INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, accounting_period_id, journal_no, entry_date, description, source_type, source_id, status, created_by)
     VALUES (?, ?, ?, ?, ?, 'test', ?, ?, 'DRAFT', 1)`, [biz, biz, biz, `H-${C}-${n}`, date, source, n]);
  const a = out ? ["0.00", amount] : [amount, "0.00"];
  await pool.query(`INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, division_id, branch_id, debit, credit)
     VALUES (?, ?, 1, ?, 1, ?, ?, ?), (?, ?, 2, ?, 1, ?, ?, ?)`, [j.insertId, biz, money, branch, a[0], a[1], j.insertId, biz, ACC.sales, branch, a[1], a[0]]);
  await pool.query("UPDATE acct_journal_entries SET status = 'POSTED', posted_at = NOW(), posted_by = 1 WHERE id = ?", [j.insertId]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  return j.insertId;
}

test("1.74: held by the group for Branch 2 = sales in its group accounts, minus paid out; reversed, later-dated, investor-bank and other-company lines left out", { skip: !enabled }, async () => {
  await entry(C, ACC.bank, "200000.00");                                         // sales into the group bank
  await entry(C, ACC.drawer, "5000.00");                                         // cash sales into the drawer
  await entry(C, ACC.bank, "150000.00", { out: true, source: "PURCHASE_PAYMENT" }); // bills paid by the group
  await entry(C, ACC.bank, "99000.00", { source: "FUNDING_RECEIPT" });            // investor money for Branch 2
  await entry(C, ACC.invBank, "77777.00");                                        // the investor's own bank: not the group's
  await entry(C, ACC.bank, "1234.00", { date: "2026-12-20" });                   // after the date asked
  await entry(C + 1, ACC.bank, "8888.00");                                        // another company
  const wrong = await entry(C, ACC.bank, "3000.00");                              // entered wrongly, then reversed
  await pool.query("INSERT INTO acct_journal_reversals (legal_business_id, original_journal_id, reversal_journal_id, reversal_reason, reversed_by) VALUES (?, ?, ?, 'test', 1)", [C, wrong, wrong]);
  const lines = await load(C, "2026-12-19", pool);
  const r = rows(lines, { divisions: [{ id: 1, name: "Sarees" }], branches: [{ id: BR2, name: "Branch 2", divisionId: 1 }] }, "Group");
  const b2 = r.find((x) => x.key === `b${BR2}`).total;
  assert.equal(b2.tookIn, 20500000n);
  assert.equal(b2.investorIn, 9900000n);
  assert.equal(b2.paidFor, 15000000n);
  assert.equal(b2.held, 15400000n, "₹2,00,000 + ₹5,000 + ₹99,000 − ₹1,50,000 = ₹1,54,000");
  assert.equal(r[0].total.held, 15400000n);
});

test("1.74 part 2: stock sent to and from a branch is read at cost, by the shop's branch, up to the date; the warehouse and another company are left out", { skip: !enabled }, async () => {
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query(`INSERT INTO acct_inventory_locations (id, legal_business_id, division_id, branch_id, location_code, location_name, location_type, created_by)
                    VALUES (?, ?, 1, NULL, 'WH', 'Warehouse', 'CENTRAL_WAREHOUSE', 1), (?, ?, 1, ?, 'B2', 'Branch 2 shop', 'RETAIL', 1)`, [C, C, C + 1, C, BR2]);
  let line = 0;
  const mv = (biz, loc, type, cost, date = "2026-12-15") => pool.query(`INSERT INTO acct_stock_movements (legal_business_id, division_id, location_id, variant_id, movement_date, movement_type, source_type, source_id, source_line_id, quantity_change, unit_cost, total_cost, created_by)
     VALUES (?, 1, ?, 1, ?, ?, 'STOCK_TRANSFER', 1, ?, ?, 1000, ?, 1)`, [biz, loc, date, type, ++line, type === "TRANSFER_IN" ? 20 : -20, cost]);
  await mv(C, C, "TRANSFER_OUT", "20000.00");          // the warehouse sends 20 sarees
  await mv(C, C + 1, "TRANSFER_IN", "20000.00");       // Branch 2 receives them
  await mv(C, C + 1, "TRANSFER_OUT", "-5000.00");      // Branch 2 sends 5 back (a negative cost is read as its size)
  await mv(C, C + 1, "TRANSFER_IN", "999.00", "2026-12-25"); // after the date asked
  await mv(C, C + 1, "SALE", "3000.00");               // a sale is not a transfer
  await mv(C + 1, C + 1, "TRANSFER_IN", "777.00");     // another company
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const f = await flows(C, "2026-12-19", pool);
  assert.deepEqual(f.get(BR2), { inCost: 2000000n, outCost: 500000n });
  assert.equal(f.size, 1, "the warehouse (no branch) is not a branch line");
});
