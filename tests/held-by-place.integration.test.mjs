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
let pool, load, rows, n = 0;

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  ({ loadHeldLines: load } = await import("../src/lib/held-by-place-data.ts"));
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
  const wrong = await entry(C, ACC.bank, "3000.00");                              // entered wrongly on 10 Dec
  const rev = await entry(C, ACC.bank, "3000.00", { out: true, date: "2026-12-12", source: "JOURNAL_REVERSAL" }); // reversed on 12 Dec
  await pool.query("INSERT INTO acct_journal_reversals (legal_business_id, original_journal_id, reversal_journal_id, reversal_reason, reversed_by) VALUES (?, ?, ?, 'test', 1)", [C, wrong, rev]);
  // Review D25-08: as of 11 Dec the wrong entry still counts (the books then had it); from 12 Dec its reversal takes it off.
  const on11 = rows(await load(C, "2026-12-11", pool), { divisions: [{ id: 1, name: "Sarees" }], branches: [{ id: BR2, name: "Branch 2", divisionId: 1 }] }, "Group");
  assert.equal(on11.find((x) => x.key === `b${BR2}`).total.held, 15700000n, "₹1,54,000 + ₹3,000 on 11 Dec");
  const lines = await load(C, "2026-12-19", pool);
  const r = rows(lines, { divisions: [{ id: 1, name: "Sarees" }], branches: [{ id: BR2, name: "Branch 2", divisionId: 1 }] }, "Group");
  const b2 = r.find((x) => x.key === `b${BR2}`).total;
  assert.equal(b2.tookIn, 20500000n);
  assert.equal(b2.investorIn, 9900000n);
  assert.equal(b2.paidFor, 15000000n);
  assert.equal(b2.paidBills, 15000000n, "of which supplier bills (review D37-01: the investment counts these through the stock)");
  assert.equal(b2.held, 15400000n, "₹2,00,000 + ₹5,000 + ₹99,000 − ₹1,50,000 = ₹1,54,000");
  assert.equal(r[0].total.held, 15400000n);
});


test("1.74 part 2: stock a branch got from the warehouse, traced to its bill and split by who paid it; stock sent back comes off", { skip: !enabled }, async () => {
  const { loadStockFunding } = await import("../src/lib/stock-funding-data.ts");
  const W = C, S2 = C + 1, OTHER_BR = C + 2;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query(`INSERT INTO acct_inventory_locations (id, legal_business_id, division_id, branch_id, location_code, location_name, location_type, created_by)
                    VALUES (?, ?, 1, NULL, 'WH', 'Central warehouse', 'CENTRAL_WAREHOUSE', 1), (?, ?, 1, ?, 'B2', 'Branch 2 shop', 'RETAIL', 1), (?, ?, 1, ?, 'B3', 'Other shop', 'RETAIL', 1)`,
    [W, C, S2, C, BR2, OTHER_BR, C, BR2 + 1]);
  // Bill A: 20 sarees, ₹20,000; paid ₹15,000 by the group and ₹5,000 by the investor. Bill B: 10, ₹5,000, not paid.
  for (const [id, no, total] of [[C, "BILL-A", "20000.00"], [C + 1, "BILL-B", "5000.00"]]) {
    await pool.query(`INSERT INTO acct_purchase_headers (id, legal_business_id, division_id, supplier_id, receiving_location_id, purchase_no, invoice_date, status, created_by)
                      VALUES (?, ?, 1, 1, ?, ?, '2026-12-10', 'POSTED', 1)`, [id, C, W, no]);
    await pool.query(`INSERT INTO acct_purchase_lines (legal_business_id, division_id, purchase_id, line_no, variant_id, quantity, unit_cost, line_amount) VALUES (?, 1, ?, 1, ?, 1, 1, ?)`, [C, id, id === C ? 1 : 2, total]);
  }
  await pool.query(`INSERT INTO acct_purchase_payments (legal_business_id, division_id, purchase_id, payment_no, payment_date, amount, payment_method, payment_source, status, created_by)
                    VALUES (?, 1, ?, ?, '2026-12-11', '15000.00', 'BANK_TRANSFER', 'BUSINESS_BANK', 'VERIFIED', 1), (?, 1, ?, ?, '2026-12-11', '5000.00', 'BANK_TRANSFER', 'INVESTOR_BANK', 'VERIFIED', 1),
                           (?, 1, ?, ?, '2026-12-30', '5000.00', 'BANK_TRANSFER', 'BUSINESS_BANK', 'VERIFIED', 1)`,
    [C, C, `PA-${C}`, C, C, `PB-${C}`, C, C + 1, `PC-${C}`]);
  await pool.query(`INSERT INTO acct_stock_transfers (id, legal_business_id, division_id, transfer_no, from_location_id, to_location_id, transfer_date, status, created_by)
                    VALUES (?, ?, 1, 'TRF-1', ?, ?, '2026-12-12', 'RECEIVED', 1), (?, ?, 1, 'TRF-2', ?, ?, '2026-12-14', 'RECEIVED', 1), (?, ?, 1, 'TRF-3', ?, ?, '2026-12-13', 'RECEIVED', 1)`,
    [C, C, W, S2, C + 1, C, S2, W, C + 2, C, W, S2]);
  let line = 0;
  const mv = (loc, type, variant, qty, cost, src, date) => pool.query(`INSERT INTO acct_stock_movements (legal_business_id, division_id, location_id, variant_id, movement_date, movement_type, source_type, source_id, source_line_id, quantity_change, unit_cost, total_cost, created_by)
     VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1)`, [C, loc, variant, date, type, type.startsWith("PURCHASE") ? "PURCHASE" : "STOCK_TRANSFER", src, ++line, qty, cost]);
  await mv(W, "PURCHASE_RECEIPT", 1, 20, "20000.00", C, "2026-12-10");
  await mv(W, "PURCHASE_RECEIPT", 2, 10, "5000.00", C + 1, "2026-12-10");
  await mv(W, "TRANSFER_OUT", 1, -12, "12000.00", C, "2026-12-12");      // 12 of bill A to Branch 2
  await mv(S2, "TRANSFER_IN", 1, 12, "12000.00", C, "2026-12-12");
  await mv(W, "TRANSFER_OUT", 2, -4, "2000.00", C + 2, "2026-12-13");    // 4 of bill B (unpaid by the date) to Branch 2
  await mv(S2, "TRANSFER_IN", 2, 4, "2000.00", C + 2, "2026-12-13");
  await mv(S2, "TRANSFER_OUT", 1, -2, "2000.00", C + 1, "2026-12-14");   // Branch 2 sends 2 back to the warehouse
  await mv(W, "TRANSFER_IN", 1, 2, "2000.00", C + 1, "2026-12-14");
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const f = (await loadStockFunding(pool, C, "2026-12-19")).get(BR2);
  // Got ₹12,000 of A (¾ group, ¼ investor) + ₹2,000 of B (owed) = ₹14,000. The 2 sent back were bill A sarees, so they
  // take off exactly ₹1,500 group and ₹500 investor (25 Dec 2026, review D36-04: traced by lot; before, an average took
  // 1/7 off every part, including bill B's "owed", which never went back).
  assert.equal(f.cost, 1200000n);
  assert.equal(f.group + f.investor + f.owner + f.owed, f.cost, "the parts add up");
  assert.deepEqual({ group: f.group, investor: f.investor, owed: f.owed }, { group: 750000n, investor: 250000n, owed: 200000n });
  assert.equal((await loadStockFunding(pool, C + 1, "2026-12-19")).size, 0, "another company sees nothing");
});

// Added 24 Dec 2026 (owner 18:39, "Investment moves with the stock"): read from the real stock movements. Failed on
// 37d439a (a move between branches was not counted: Branch 2 kept ₹12,000 and the other shop showed nothing).
test("stock moved from one branch to another takes its part of the investment with it, at cost", { skip: !enabled }, async () => {
  const { loadStockFunding } = await import("../src/lib/stock-funding-data.ts");
  const S2 = C + 1, S3 = C + 2, BR3 = BR2 + 1; // S3 is the "Other shop" location of branch BR3
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query(`INSERT INTO acct_stock_transfers (id, legal_business_id, division_id, transfer_no, from_location_id, to_location_id, transfer_date, status, created_by)
                    VALUES (?, ?, 1, 'TRF-B2-B3', ?, ?, '2026-12-15', 'RECEIVED', 1)`, [C + 9, C, S2, S3]);
  const mv = (loc, type, qty, cost) => pool.query(`INSERT INTO acct_stock_movements (legal_business_id, division_id, location_id, variant_id, movement_date, movement_type, source_type, source_id, source_line_id, quantity_change, unit_cost, total_cost, created_by)
     VALUES (?, 1, ?, 1, '2026-12-15', ?, 'STOCK_TRANSFER', ?, ?, ?, 1, ?, 1)`, [C, loc, type, C + 9, 900 + qty, qty, cost]);
  await mv(S2, "TRANSFER_OUT", -4, "4000.00"); // Branch 2 sends 4 sarees (₹4,000 at cost) to the other shop
  await mv(S3, "TRANSFER_IN", 4, "4000.00");
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const all = await loadStockFunding(pool, C, "2026-12-19");
  // The 4 moved are bill A sarees (¾ group, ¼ investor): ₹3,000 group and ₹1,000 investor go with them (traced by lot,
  // review D36-04). Branch 2 keeps ₹8,000: group 4,500, investor 1,500, and bill B's ₹2,000 still owed.
  // 25 Dec 2026 (review D38): with the set-off part and the part paid from the branch itself (none here).
  assert.deepEqual(all.get(BR2), { cost: 800000n, group: 450000n, investor: 150000n, owner: 0n, owed: 200000n, setoff: 0n, paidHere: 0n });
  assert.deepEqual(all.get(BR3), { cost: 400000n, group: 300000n, investor: 100000n, owner: 0n, owed: 0n, setoff: 0n, paidHere: 0n });
  // Before the move date nothing has moved.
  assert.equal((await loadStockFunding(pool, C, "2026-12-14")).get(BR3), undefined);
});

// Added 21 Dec 2026 (review D25-F04): read from the real stock movements, a later receipt of the same bill is its own
// lot at its own time. Failed on 568c55b (it was added into the first receipt, so the earlier dispatch took it).
test("D25-F04 regression: bill C +1, 2 sent, +1 later on the same bill: the later piece stays, the extra one is flagged", { skip: !enabled }, async () => {
  const { placeMoves } = await import("../src/lib/stock-funding-data.ts");
  const { traceBills } = await import("../src/lib/stock-trail.ts");
  const W2 = C + 3;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query(`INSERT INTO acct_inventory_locations (id, legal_business_id, division_id, branch_id, location_code, location_name, location_type, created_by)
                    VALUES (?, ?, 1, NULL, 'W2', 'Second warehouse', 'CENTRAL_WAREHOUSE', 1)`, [W2, C]);
  await pool.query(`INSERT INTO acct_purchase_headers (id, legal_business_id, division_id, supplier_id, receiving_location_id, purchase_no, invoice_date, status, created_by)
                    VALUES (?, ?, 1, 1, ?, 'BILL-C', '2026-12-15', 'POSTED', 1)`, [C + 2, C, W2]);
  await pool.query(`INSERT INTO acct_stock_transfers (id, legal_business_id, division_id, transfer_no, from_location_id, to_location_id, transfer_date, status, created_by)
                    VALUES (?, ?, 1, 'TRF-4', ?, ?, '2026-12-15', 'RECEIVED', 1)`, [C + 3, C, W2, C + 1]);
  let n = 100;
  const mv = (type, qty, cost, src) => pool.query(`INSERT INTO acct_stock_movements (legal_business_id, division_id, location_id, variant_id, movement_date, movement_type, source_type, source_id, source_line_id, quantity_change, unit_cost, total_cost, created_by)
     VALUES (?, 1, ?, 3, '2026-12-15', ?, ?, ?, ?, ?, 1, ?, 1)`, [C, W2, type, type.startsWith("PURCHASE") ? "PURCHASE" : "STOCK_TRANSFER", src, ++n, qty, cost]);
  await mv("PURCHASE_RECEIPT", 1, "100.00", C + 2);   // morning: +1
  await mv("TRANSFER_OUT", -2, "200.00", C + 3);      // 2 sent
  await mv("PURCHASE_RECEIPT", 1, "100.00", C + 2);   // later: +1 on the same bill (a correction)
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const { ins, outs } = await placeMoves(pool, C, W2, "2026-12-19");
  assert.equal(ins.filter((i) => i.billRef === "BILL-C").length, 2, "two receipts, two lots");
  const { trails: [t], unmatched } = traceBills(ins, outs, new Set(["BILL-C"]));
  assert.equal(t.leftQtyMilli, 1000n, "the later receipt's piece is still at the warehouse");
  assert.equal(t.steps[0].qtyMilli, 1000n, "only the morning piece went with TRF-4");
  assert.equal(unmatched.length, 1, "the second piece sent had nothing to cover it: flagged");
  assert.equal(unmatched[0].ref, "TRF-4");
});

// Author: Ravi Shanker Vidapalapati
// Created (25 Dec 2026, review D38, D37-01 / D36-04 residuals), read from the real tables (dated after the other tests'
// dates so their figures are untouched). A branch of its own (BR4) buys ₹10,000 straight in and pays it from its
// drawer; pays a ₹500 advance on a bill whose stock has not come; gets ₹1,000 of stock settled by set-off; and
// returns a fully unpaid ₹2,000 bill to the supplier. Expected: the ₹10,000 counts once, the advance counts when paid,
// the set-off is not the group's cash, the returned stock leaves nothing owed. Failed on c4e90fa.
test("D38: direct purchase once, advance when paid, set-off not group cash, returned unpaid stock not owed", { skip: !enabled }, async () => {
  const { loadStockFundingDetail } = await import("../src/lib/stock-funding-data.ts");
  const { addLine, NO_HELD } = await import("../src/lib/held-by-place.ts");
  const { branchInvestment } = await import("../src/lib/branch-investment.ts");
  const BR4 = BR2 + 4, S4 = C + 4, base = C + 40;
  const [D_, E_, F_, G_] = [base, base + 1, base + 2, base + 3];
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query(`INSERT INTO acct_inventory_locations (id, legal_business_id, division_id, branch_id, location_code, location_name, location_type, created_by)
                    VALUES (?, ?, 1, ?, 'B4', 'Branch 4 shop', 'RETAIL', 1)`, [S4, C, BR4]);
  for (const [id, no, total] of [[D_, "BILL-D", "10000.00"], [E_, "BILL-E", "500.00"], [F_, "BILL-F", "1000.00"], [G_, "BILL-G", "2000.00"]]) {
    await pool.query(`INSERT INTO acct_purchase_headers (id, legal_business_id, division_id, supplier_id, receiving_location_id, purchase_no, invoice_date, status, created_by)
                      VALUES (?, ?, 1, 1, ?, ?, '2026-12-20', 'POSTED', 1)`, [id, C, S4, no]);
    await pool.query(`INSERT INTO acct_purchase_lines (legal_business_id, division_id, purchase_id, line_no, variant_id, quantity, unit_cost, line_amount) VALUES (?, 1, ?, 1, ?, 1, 1, ?)`, [C, id, 40 + id - base, total]);
  }
  // Payments: D ₹10,000 and E ₹500 from Branch 4's drawer (with their books entries); F settled by set-off.
  const pay = async (bill, amount, method, source) => (await pool.query(`INSERT INTO acct_purchase_payments (legal_business_id, division_id, purchase_id, payment_no, payment_date, amount, payment_method, payment_source, status, created_by)
      VALUES (?, 1, ?, ?, '2026-12-20', ?, ?, ?, 'VERIFIED', 1)`, [C, bill, `PD-${bill}`, amount, method, source]))[0].insertId;
  for (const [bill, amount] of [[D_, "10000.00"], [E_, "500.00"]]) {
    const id = await pay(bill, amount, "CASH", "BUSINESS_CASH");
    n += 1;
    const [j] = await pool.query(`INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, accounting_period_id, journal_no, entry_date, description, source_type, source_id, status, created_by)
       VALUES (?, ?, ?, ?, '2026-12-20', 'test', 'PURCHASE_PAYMENT', ?, 'DRAFT', 1)`, [C, C, C, `H-${C}-${n}`, id]);
    await pool.query(`INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, division_id, branch_id, debit, credit)
       VALUES (?, ?, 1, ?, 1, ?, 0, ?), (?, ?, 2, ?, 1, ?, ?, 0)`, [j.insertId, C, ACC.drawer, BR4, amount, j.insertId, C, ACC.sales, BR4, amount]);
    await pool.query("UPDATE acct_journal_entries SET status = 'POSTED', posted_at = NOW(), posted_by = 1 WHERE id = ?", [j.insertId]);
  }
  await pay(F_, "1000.00", "SET_OFF", "BUSINESS_BANK");
  let line = 5000;
  const mv = (variant, type, qty, cost, src, sourceType) => pool.query(`INSERT INTO acct_stock_movements (legal_business_id, division_id, location_id, variant_id, movement_date, movement_type, source_type, source_id, source_line_id, quantity_change, unit_cost, total_cost, created_by)
     VALUES (?, 1, ?, ?, '2026-12-21', ?, ?, ?, ?, ?, 1, ?, 1)`, [C, S4, variant, type, sourceType, src, ++line, qty, cost]);
  await mv(40, "PURCHASE_RECEIPT", 1, "10000.00", D_, "PURCHASE");
  await mv(42, "PURCHASE_RECEIPT", 1, "1000.00", F_, "PURCHASE");
  await mv(43, "PURCHASE_RECEIPT", 2, "2000.00", G_, "PURCHASE");
  await mv(43, "PURCHASE_RETURN", -2, "2000.00", G_, "PURCHASE_EDIT"); // all of bill G goes back to the supplier
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");

  const { got } = await loadStockFundingDetail(pool, C, "2026-12-22");
  const s = got.get(BR4);
  assert.deepEqual(s, { cost: 1100000n, group: 1000000n, investor: 0n, owner: 0n, owed: 0n, setoff: 100000n, paidHere: 1000000n });
  // The branch's money: ₹10,500 paid out from its drawer (₹10,000 bill + ₹500 advance).
  let h = NO_HELD;
  for (const l of await load(C, "2026-12-22")) if (l.branchId === BR4) h = addLine(h, l);
  assert.equal(h.paidBills, 1050000n);
  const node = { key: "B4", label: "Branch 4", level: 2, divisionId: 1, branchId: BR4, stillIn: 0n, people: [], own: [],
    totals: { ownerIn: 0n, ownerBack: 0n, investorsIn: 0n, investorsBack: 0n, profitPaid: 0n } };
  const b = branchInvestment(node, h, s);
  assert.equal(b.groupPaid, 1050000n, "₹10,000 once plus the ₹500 advance; the set-off is not group cash");
  assert.equal(b.paidAhead, 50000n, "the advance is shown as paid ahead of its stock");
});
