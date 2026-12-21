// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, owner 17:02 "a view of all the items like how we are showing invoices"): the All purchases
// list read from a real test database (listBills, listItems): every bill with its total, returned credit, paid and
// still owed worked out like "Pay supplier bills"; only VERIFIED payments count; drafts show no "owed"; another
// company or division never shows; a branch login sees only its own shops; nothing cut by paging (full count and
// totals of everything matching); search finds supplier, bill and item; impossible dates are ignored.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const C = 910000 + Math.floor(Math.random() * 4000) * 2;
const D = 1, OTHER_DIV = 2;
const WH = C * 10 + 1, SHOP = C * 10 + 2;
const SUP_A = C * 10 + 1, SUP_B = C * 10 + 2;
const VAR_SAREE = C * 10 + 1, VAR_KURTA = C * 10 + 2;
let pool, list;
const scope = { businessId: C, divisionId: D, shopsOnly: false, shopIds: [] };
const all = (over = {}) => ({ q: "", from: null, to: null, status: "all", page: 1, ...over });

async function bill(id, { sup = SUP_A, place = WH, no, supNo = null, date = "2026-12-10", status = "POSTED", lines = [], biz = C, div = D }) {
  await pool.query(`INSERT INTO acct_purchase_headers (id, legal_business_id, division_id, supplier_id, receiving_location_id, purchase_no, supplier_invoice_no, invoice_date, status, created_by)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`, [id, biz, div, sup, place, no, supNo, date, status]);
  let n = 0;
  for (const [variant, qty, cost, amount] of lines) {
    n += 1;
    await pool.query(`INSERT INTO acct_purchase_lines (legal_business_id, division_id, purchase_id, line_no, variant_id, quantity, unit_cost, line_amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [biz, div, id, n, variant, qty, cost, amount]);
  }
}
async function pay(purchase, amount, status) {
  await pool.query(`INSERT INTO acct_purchase_payments (legal_business_id, division_id, purchase_id, payment_no, payment_date, amount, payment_method, payment_source, status, created_by)
                    VALUES (?, ?, ?, ?, '2026-12-11', ?, 'UPI', 'BUSINESS_BANK', ?, 1)`, [C, D, purchase, `P-${purchase}-${status}-${amount}`, amount, status]);
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  list = await import("../src/lib/purchase-list.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const b of [C, C + 1]) await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [b, `Buy ${b}`]);
  await pool.query(`INSERT INTO acct_inventory_locations (id, legal_business_id, division_id, location_code, location_name, location_type, created_by)
                    VALUES (?, ?, ?, 'WH', 'Main store', 'CENTRAL_WAREHOUSE', 1), (?, ?, ?, 'S1', 'Branch shop', 'RETAIL', 1)`, [WH, C, D, SHOP, C, D]);
  await pool.query(`INSERT INTO acct_suppliers (id, legal_business_id, supplier_code, supplier_name, created_by) VALUES (?, ?, 'SA', 'Anand Silks', 1), (?, ?, 'SB', 'Bharat Textiles', 1)`,
    [SUP_A, C, SUP_B, C]);
  await pool.query(`INSERT INTO acct_products (id, legal_business_id, division_id, category_id, product_code, product_name, created_by) VALUES (?, ?, ?, 1, 'P1', 'Kanchi saree', 1), (?, ?, ?, 1, 'P2', 'Cotton kurta', 1)`,
    [C, C, D, C + 1, C, D]);
  await pool.query(`INSERT INTO acct_product_variants (id, legal_business_id, division_id, product_id, sku, size_label, color_name, created_by) VALUES (?, ?, ?, ?, 'SAR-101', NULL, 'Red', 1), (?, ?, ?, ?, 'KUR-202', 'M', NULL, 1)`,
    [VAR_SAREE, C, D, C, VAR_KURTA, C, D, C + 1]);

  // Bill 1: ₹10,000 (2 sarees ₹4,000 + 1 kurta ₹2,000), paid ₹3,000 verified, ₹500 still a draft, ₹1,000 returned.
  await bill(C * 10 + 1, { no: "PUR-1", supNo: "AS/77", lines: [[VAR_SAREE, 2, 4000, "8000.00"], [VAR_KURTA, 1, 2000, "2000.00"]] });
  await pay(C * 10 + 1, "3000.00", "VERIFIED");
  await pay(C * 10 + 1, "500.00", "DRAFT");
  await pay(C * 10 + 1, "700.00", "VOID");
  await pool.query(`INSERT INTO acct_supplier_returns (legal_business_id, division_id, supplier_id, location_id, purchase_id, return_no, return_date, reason, cost_value, agreed_value, status, created_by)
                    VALUES (?, ?, ?, ?, ?, 'RET-1', '2026-12-12', 'DAMAGED', 1000, 1000, 'POSTED', 1)`, [C, D, SUP_A, WH, C * 10 + 1]);
  // Bill 2: ₹1,500 at the branch shop, fully paid.
  await bill(C * 10 + 2, { sup: SUP_B, place: SHOP, no: "PUR-2", date: "2026-12-15", lines: [[VAR_KURTA, 3, 500, "1500.00"]] });
  await pay(C * 10 + 2, "1500.00", "VERIFIED");
  // Bill 3: a draft of ₹999: no "owed".
  await bill(C * 10 + 3, { sup: SUP_B, no: "PUR-3", date: "2026-12-18", status: "DRAFT", lines: [[VAR_SAREE, 1, 999, "999.00"]] });
  // Not ours: another company and another division.
  await bill(C * 10 + 4, { no: "PUR-X", biz: C + 1, lines: [[VAR_SAREE, 9, 9, "81.00"]] });
  await bill(C * 10 + 5, { no: "PUR-Y", div: OTHER_DIV, lines: [[VAR_SAREE, 9, 9, "81.00"]] });
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) { await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

test("All purchases: each bill's total, paid (verified only), returns and still owed agree with Pay supplier bills; drafts owe nothing yet", { skip: !enabled }, async () => {
  const r = await list.listBills(pool, scope, all());
  assert.deepEqual(r.rows.map((b) => b.purchaseNo), ["PUR-3", "PUR-2", "PUR-1"], "newest first; other company and division left out");
  const b1 = r.rows.find((b) => b.purchaseNo === "PUR-1");
  assert.equal(b1.total, 1000000n);
  assert.equal(b1.credit, 100000n);
  assert.equal(b1.paid, 300000n, "draft and void payments are not paid");
  assert.equal(b1.owed, 600000n, "₹10,000 − ₹1,000 returned − ₹3,000 paid");
  assert.equal(b1.items, 2);
  assert.equal(b1.supplierBillNo, "AS/77");
  assert.equal(r.rows.find((b) => b.purchaseNo === "PUR-2").owed, 0n);
  assert.equal(r.rows.find((b) => b.purchaseNo === "PUR-3").owed, null, "a draft is not yet owed");
  assert.equal(r.count, 3);
  assert.equal(r.totals.amount, 1249900n);
  assert.equal(r.totals.paid, 450000n);
  assert.equal(r.totals.owed, 600000n);
});

test("All purchases: a branch login sees only its own shops' bills; with no shops it sees none (never all)", { skip: !enabled }, async () => {
  const mine = await list.listBills(pool, { ...scope, shopsOnly: true, shopIds: [SHOP] }, all());
  assert.deepEqual(mine.rows.map((b) => b.purchaseNo), ["PUR-2"]);
  const none = await list.listBills(pool, { ...scope, shopsOnly: true, shopIds: [] }, all());
  assert.equal(none.count, 0);
  const items = await list.listItems(pool, { ...scope, shopsOnly: true, shopIds: [SHOP] }, all());
  assert.deepEqual(items.rows.map((i) => i.purchaseNo), ["PUR-2"]);
});

test("Items bought: one line per item with the bill and supplier; search finds item name, SKU, supplier and supplier bill number", { skip: !enabled }, async () => {
  const r = await list.listItems(pool, scope, all());
  assert.equal(r.count, 4);
  assert.equal(r.totals.amount, 1249900n);
  assert.equal(r.totals.quantity, "7");
  const saree = r.rows.find((i) => i.purchaseNo === "PUR-1" && i.sku === "SAR-101");
  assert.equal(saree.item, "Kanchi saree · Red");
  assert.equal(saree.quantity, "2");
  assert.equal(saree.amount, 800000n);
  assert.equal(saree.supplier, "Anand Silks");
  assert.equal((await list.listItems(pool, scope, all({ q: "kurta" }))).count, 2);
  assert.equal((await list.listItems(pool, scope, all({ q: "SAR-101" }))).count, 2);
  assert.equal((await list.listBills(pool, scope, all({ q: "Bharat" }))).count, 2);
  assert.equal((await list.listBills(pool, scope, all({ q: "AS/77" }))).count, 1);
  assert.equal((await list.listBills(pool, scope, all({ q: "100%" }))).count, 0, "% is a letter, not 'anything'");
});

test("All purchases: dates and Received/Drafts filter; totals are for everything matching, not only the page", { skip: !enabled }, async () => {
  assert.deepEqual((await list.listBills(pool, scope, all({ from: "2026-12-11", to: "2026-12-16" }))).rows.map((b) => b.purchaseNo), ["PUR-2"]);
  assert.equal((await list.listBills(pool, scope, all({ status: "draft" }))).count, 1);
  assert.equal((await list.listBills(pool, scope, all({ status: "received" }))).count, 2);
  // 105 more bills: page 1 shows 100, page 2 the rest; the count and totals cover all 108.
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (let i = 0; i < 105; i += 1) await bill(C * 10 + 100 + i, { no: `PUR-M${i}`, date: "2026-11-01", lines: [[VAR_KURTA, 1, 100, "100.00"]] });
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const p1 = await list.listBills(pool, scope, all());
  assert.equal(p1.rows.length, 100);
  assert.equal(p1.count, 108);
  assert.equal(p1.pages, 2);
  assert.equal(p1.totals.amount, 1249900n + 1050000n);
  const p2 = await list.listBills(pool, scope, all({ page: 2 }));
  assert.equal(p2.rows.length, 8);
  const seen = new Set([...p1.rows, ...p2.rows].map((b) => b.id));
  assert.equal(seen.size, 108, "every bill on one page or the other, none twice");
  assert.equal((await list.listBills(pool, scope, all({ page: 99 }))).page, 2, "a page past the end shows the last page");
});

test("All purchases: the page address is read safely (impossible dates ignored, odd page numbers made sane)", { skip: !enabled }, async () => {
  const f = list.readFilter({ from: "2027-02-29", to: "2026-12-31", page: "-4", status: "weird", q: "  x ".repeat(40) });
  assert.equal(f.from, null);
  assert.equal(f.to, "2026-12-31");
  assert.equal(f.page, 1);
  assert.equal(f.status, "all");
  assert.ok(f.q.length <= 60);
});
