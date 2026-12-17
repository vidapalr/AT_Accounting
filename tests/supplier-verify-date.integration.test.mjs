// Author: Ravi Shanker Vidapalapati
// Created (17 Dec 2026, tracker 1.70, review D18 "verifying an existing future-dated draft"): the date rule is repeated
// when a supplier payment draft is verified, through the real routine (verifyPurchasePaymentCore) on a real database.
// On the previous version (f62b85a) the future-dated draft went on to the next step; now it is refused and stays a draft.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 940000 + Math.floor(Math.random() * 4000) * 2;
let pool, verify;

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  ({ verifyPurchasePaymentCore: verify } = await import("../src/lib/purchase-payment-verify-core.ts"));
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [P, `Verify dates ${P}`]);
  await pool.query(`INSERT INTO acct_purchase_headers (id, legal_business_id, division_id, supplier_id, receiving_location_id, purchase_no, invoice_date, status, created_by)
     VALUES (?, ?, 1, 1, 1, ?, '2026-12-01', 'POSTED', 1)`, [P, P, `PV-${P}`]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => {
  if (!enabled) return;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of ["acct_purchase_payments", "acct_purchase_headers", "acct_audit_events"]) await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [P]);
  await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [P]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  await pool.end(); (await import("../src/lib/db.ts")).db.end?.();
});

test("D18 regression: a supplier payment draft dated after today is refused at verify and stays a draft", { skip: !enabled }, async () => {
  const later = new Date(Date.now() + 5.5 * 3600000 + 3 * 86400000).toISOString().slice(0, 10);
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  const [ins] = await pool.query(
    `INSERT INTO acct_purchase_payments (legal_business_id, division_id, purchase_id, payment_no, payment_date, amount, payment_method, payment_source, status, created_by)
     VALUES (?, 1, ?, ?, ?, '500.00', 'BANK_TRANSFER', 'BUSINESS_BANK', 'DRAFT', 1)`, [P, P, `PAY-F-${P}`, later]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const outcome = await verify({ id: 1, legal_business_id: P }, P, ins.insertId);
  assert.equal(outcome, "future-date-verify");
  const [[row]] = await pool.query("SELECT status FROM acct_purchase_payments WHERE id = ?", [ins.insertId]);
  assert.equal(row.status, "DRAFT", "not verified, nothing posted");
});
