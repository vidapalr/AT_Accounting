// Author: Ravi Shanker Vidapalapati
// Created (23 Dec 2026, tracker 4.5): festival list and festival reorder suggestions through the real routines on a
// real test database: a double press saves one festival; removing keeps history; suggestions use last year's dates of
// the same festival from the list, sales less returns, and only the person's own places.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 950000 + Math.floor(Math.random() * 4000) * 2;
const DIV1 = B, DIV2 = B + 1, USER = B;
const TODAY = "2026-10-20";
let pool, data;
let n = 0;

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  data = await import("../src/lib/festival-data.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [B, `Festival ${B}`]);
  await pool.query("INSERT INTO acct_app_users (id, full_name, email, password_hash, status) VALUES (?, 'Owner', ?, 'x', 'ACTIVE')", [USER, `fest-${B}@t.test`]);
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
  const SAREE = await item(DIV1, "Saree"), LAMP = await item(DIV2, "Lamp");
  const move = (v, loc, div, date, type, q) => pool.query(`INSERT INTO acct_stock_movements (legal_business_id, division_id, location_id, variant_id, movement_date, movement_type,
      source_type, source_id, source_line_id, quantity_change, unit_cost, total_cost, created_by) VALUES (?, ?, ?, ?, ?, ?, 'TEST', 1, ?, ?, 0, 0, ?)`,
    [B, div, loc, v, date, type, ++n, q, USER]);
  // Last year's Diwali was 18–22 Oct 2025 (5 days). Saree: 30 sold in the 30 days before, 15 during (lift 3).
  await move(SAREE, L1, DIV1, "2025-09-01", "PURCHASE_RECEIPT", 200);
  await move(SAREE, L1, DIV1, "2025-10-01", "SALE", -30);
  await move(SAREE, L1, DIV1, "2025-10-20", "SALE", -17);
  await move(SAREE, L1, DIV1, "2025-10-21", "SALES_RETURN", 2);
  // Now: 30 sold in the last 30 days (1 a day); 200 − 45 − 30 − 115 = 10 in stock.
  await move(SAREE, L1, DIV1, "2026-10-10", "SALE", -30);
  await move(SAREE, L1, DIV1, "2026-01-05", "ADJUSTMENT_OUT", -115);
  // Lamp in division 2: sold 10 during last year's festival only.
  await move(LAMP, L2, DIV2, "2025-09-01", "PURCHASE_RECEIPT", 10);
  await move(LAMP, L2, DIV2, "2025-10-19", "SALE", -10);
});

after(async () => {
  if (!enabled) return;
  // Clean-up may fail (posted journals keep their user); the connections are closed either way, so the suite ends.
  try {
    for (const t of ["acct_stock_movements", "acct_product_variants", "acct_products", "acct_inventory_locations", "acct_festivals", "acct_audit_events"])
      await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [B]);
    await pool.query("DELETE FROM acct_app_users WHERE id = ?", [USER]).catch(() => undefined); // kept when posted journals name it
    await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [B]);
  } finally {
    await pool.end();
    await (await import("../src/lib/db.ts")).db.end();
  }
});

test("a double press saves one festival; a wrong date is refused; removing keeps history", { skip: !enabled }, async () => {
  const f = { name: "Diwali", startsOn: "2026-11-06", endsOn: "2026-11-10" };
  const both = await Promise.all([data.saveFestival(pool, B, USER, f, TODAY), data.saveFestival(pool, B, USER, { ...f, name: " diwali " }, TODAY)]);
  assert.equal(both.filter((r) => r.ok).length, 1, JSON.stringify(both));
  assert.match(both.find((r) => !r.ok).error, /already in the list/);
  const bad = await data.saveFestival(pool, B, USER, { name: "X", startsOn: "2026-11-10", endsOn: "2026-11-06" }, TODAY);
  assert.equal(bad.ok, false);
  const old = await data.saveFestival(pool, B, USER, { name: "Holi", startsOn: "2026-03-03", endsOn: "2026-03-04" }, TODAY);
  assert.equal((await data.removeFestival(pool, B, USER, old.id)).ok, true);
  assert.equal((await data.removeFestival(pool, B, USER, old.id)).ok, true); // second press: already removed, no second history row
  const list = await data.loadFestivals(pool, B);
  // Changed 1 Jan 2027 (GitHub run 53116215892 saved "diwali"): the two presses race, and either may be the one saved.
  // Before: the test expected the first ("Diwali") every time. Now: exactly one, and it is the one that was saved.
  const saved = both.find((r) => r.ok);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, saved.id);
  assert.equal(list[0].name.toLowerCase(), "diwali");
  const [h] = await pool.query("SELECT action FROM acct_audit_events WHERE legal_business_id = ? AND subject_type = 'FESTIVAL' ORDER BY id", [B]);
  assert.deepEqual(h.map((r) => r.action), ["FESTIVAL_ADDED", "FESTIVAL_ADDED", "FESTIVAL_REMOVED"]);
  // Another company never sees this list.
  assert.deepEqual(await data.loadFestivals(pool, B + 1), []);
});

test("suggestions use last year's Diwali from the list, sales less returns, and the person's own places", { skip: !enabled }, async () => {
  assert.equal((await data.saveFestival(pool, B, USER, { name: "Diwali", startsOn: "2025-10-18", endsOn: "2025-10-22" }, TODAY)).ok, true);
  const owner = await data.loadFestivalPlans({ legal_business_id: B, role: "GROUP_OWNER" }, TODAY);
  assert.equal(owner.plans.length, 1);
  const p = owner.plans[0];
  assert.deepEqual(p.lastYear, { startsOn: "2025-10-18", endsOn: "2025-10-22", fromList: true });
  assert.equal(p.daysUntil, 17);
  const saree = p.suggestions.find((s) => s.name.startsWith("Saree"));
  // 1 a day now × 17 days + 1 × 3 (lift) × 5 days = 32; 10 in stock → order 22
  assert.equal(saree.lift, 3);
  assert.equal(saree.onHand, 10);
  assert.equal(saree.suggest, 22);
  const lamp = p.suggestions.find((s) => s.name.startsWith("Lamp"));
  assert.equal(lamp.suggest, 10); // 2 a day last festival × 5 days, none in stock
  const manager = await data.loadFestivalPlans({ legal_business_id: B, role: "DIVISION_MANAGER", scope: { all: false, divisions: [DIV1], branches: [] } }, TODAY);
  assert.deepEqual(manager.plans[0].suggestions.map((s) => s.name.split(" ")[0]), ["Saree"]);
});
