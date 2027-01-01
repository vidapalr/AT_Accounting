// Author: Ravi Shanker Vidapalapati
// Created (22 Dec 2026, tracker 1.79, owner 20 Dec 18:07 "Buy stock directly for a branch"): purchase orders can be
// delivered straight to a shop. Read through the real routines (loadOrderChoices, deliveryPlaceAllowed) on a test
// database. On 2aec003 (live) only the central warehouse could be chosen or saved.
// - the owner sees the warehouse first, then every active shop of the division, shops marked "(shop)"
// - a branch login sees only its own shop
// - saving refuses a closed shop, another division's shop, another company's place, and a shop the person may not use

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
// Changed 1 Jan 2027 (GitHub run 53116215892: "Duplicate entry '963992' for key 'PRIMARY'"): this suite's two companies
// were picked from 960000-968000, a range five other suites also use in the same run, and companies with posted books
// cannot be deleted, so now and then an id was already taken. Now a range no other suite uses.
const C = 1010000 + Math.floor(Math.random() * 4000) * 2;
const DIV = C * 10 + 1, OTHER_DIV = C * 10 + 2, BR1 = C * 10 + 1, BR2 = C * 10 + 2;
const WH = C * 10 + 1, SHOP1 = C * 10 + 2, SHOP2 = C * 10 + 3, CLOSED = C * 10 + 4, ELSEWHERE = C * 10 + 5, FOREIGN = C * 10 + 6;
let pool, data;
const owner = { id: 1, legal_business_id: C, role: "GROUP_OWNER" };
const branchLogin = { id: 2, legal_business_id: C, role: "BRANCH_MANAGER", scope: { all: false, divisions: [], branches: [{ id: BR1, divisionId: DIV }] } };

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  data = await import("../src/lib/purchase-order-data.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const b of [C, C + 1]) await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [b, `Orders ${b}`]);
  const place = (id, biz, div, branch, code, name, type, status = "ACTIVE") => pool.query(
    `INSERT INTO acct_inventory_locations (id, legal_business_id, division_id, branch_id, location_code, location_name, location_type, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [id, biz, div, branch, code, name, type, status]);
  await place(WH, C, DIV, null, "WH", "Main store", "CENTRAL_WAREHOUSE");
  await place(SHOP1, C, DIV, BR1, "S1", "Kukatpally", "RETAIL");
  await place(SHOP2, C, DIV, BR2, "S2", "Ameerpet", "RETAIL");
  await place(CLOSED, C, DIV, BR2, "S3", "Old shop", "RETAIL", "INACTIVE");
  await place(ELSEWHERE, C, OTHER_DIV, null, "S4", "Other division shop", "RETAIL");
  await place(FOREIGN, C + 1, DIV, null, "S5", "Other company shop", "RETAIL");
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) { await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

test("1.79: the order form offers the warehouse first, then every active shop of the division (marked shop)", { skip: !enabled }, async () => {
  const c = await data.loadOrderChoices(owner, DIV);
  assert.deepEqual(c.locations.map((l) => l.location_name), ["Main store", "Ameerpet (shop)", "Kukatpally (shop)"]);
});

test("1.79: a branch login is offered only its own shop", { skip: !enabled }, async () => {
  const c = await data.loadOrderChoices(branchLogin, DIV);
  assert.deepEqual(c.locations.map((l) => l.id), [SHOP1]);
});

test("1.79: saving accepts the warehouse or an allowed shop; refuses closed, other division, other company and not-allowed places", { skip: !enabled }, async () => {
  const conn = await pool.getConnection();
  try {
    const ok = (u, id) => data.deliveryPlaceAllowed(conn, u, DIV, id);
    assert.equal(await ok(owner, WH), true);
    assert.equal(await ok(owner, SHOP1), true, "straight to a shop");
    assert.equal(await ok(owner, CLOSED), false);
    assert.equal(await ok(owner, ELSEWHERE), false, "another division's shop");
    assert.equal(await ok(owner, FOREIGN), false, "another company's shop");
    assert.equal(await ok(branchLogin, SHOP1), true);
    assert.equal(await ok(branchLogin, SHOP2), false, "a shop of another branch");
    assert.equal(await ok(branchLogin, WH), false, "a branch login does not order into the main store");
  } finally {
    conn.release();
  }
});
