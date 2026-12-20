// Author: Ravi Shanker Vidapalapati
// Created (20 Dec 2026, review D25: SAAS-01, P0): a company owner's backup holds only that company's rows, through
// the real generator (dumpSql) on a real test database with two companies. Failed on 76f1cc5 (it copied both).

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const A = 880000 + Math.floor(Math.random() * 4000) * 2, B = A + 1;
let pool, dumpSql;

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  ({ dumpSql } = await import("../src/lib/backup-dump.ts"));
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const [id, mark] of [[A, "ALPHA"], [B, "BRAVO"]]) {
    await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [id, `Company ${mark}-${id}`]);
    await pool.query("INSERT INTO acct_app_users (id, full_name, email, password_hash, status) VALUES (?, ?, ?, 'x', 'ACTIVE')", [id, `User ${mark}-${id}`, `${mark}-${id}@t.test`]);
    await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (?, ?, 'GROUP_OWNER')", [id, id]);
    await pool.query("INSERT INTO acct_purchase_orders (id, legal_business_id, division_id, supplier_id, location_id, order_no, order_date, created_by) VALUES (?, ?, 1, 1, 1, ?, '2026-12-01', 1)", [id, id, `PO-${mark}-${id}`]);
    await pool.query("INSERT INTO acct_purchase_order_lines (order_id, line_no, variant_id, quantity, unit_cost, line_amount) VALUES (?, 1, 1, 7, ?, 1)", [id, id === A ? "111.11" : "222.22"]);
    await pool.query("INSERT INTO acct_sessions (user_id, token_hash, expires_at) VALUES (?, ?, NOW() + INTERVAL 1 DAY)", [id, `tok-${mark}-${id}`]).catch(() => {});
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => {
  if (!enabled) return;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const id of [A, B]) {
    await pool.query("DELETE FROM acct_purchase_order_lines WHERE order_id = ?", [id]);
    await pool.query("DELETE FROM acct_purchase_orders WHERE id = ?", [id]);
    await pool.query("DELETE FROM acct_sessions WHERE user_id = ?", [id]).catch(() => {});
    await pool.query("DELETE FROM acct_user_access WHERE user_id = ?", [id]);
    await pool.query("DELETE FROM acct_app_users WHERE id = ?", [id]);
    await pool.query("DELETE FROM acct_audit_events WHERE legal_business_id = ?", [id]);
    await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [id]);
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  await pool.end(); (await import("../src/lib/db.ts")).db.end?.();
});

test("D25 SAAS-01 regression: company A's backup has A's rows (own and through a parent) and none of B's; sign-in tables never", { skip: !enabled }, async () => {
  let sql = "";
  let summary;
  for await (const chunk of dumpSql(pool, async (s) => { summary = s; }, A)) sql += chunk;
  assert.match(sql, new RegExp(`Company ALPHA-${A}`));
  assert.match(sql, new RegExp(`PO-ALPHA-${A}`));
  assert.match(sql, /'111\.11/, "a line with no company column comes through its order");
  assert.doesNotMatch(sql, new RegExp(`BRAVO-${B}`), "nothing of company B");
  assert.doesNotMatch(sql, /'222\.22/, "B's order line is not copied");
  assert.doesNotMatch(sql, /tok-ALPHA/, "sign-in sessions are never copied");
  assert.equal(summary.companyId, A);
  assert.ok(summary.leftOut.includes("acct_login_attempts"), "temporary sign-in rows are left out and named");
});

test("D25 SAAS-01: no company given -> no backup at all (never a copy of every company)", { skip: !enabled }, async () => {
  await assert.rejects(async () => { for await (const _ of dumpSql(pool, async () => {})) void _; }, /one company/);
});
