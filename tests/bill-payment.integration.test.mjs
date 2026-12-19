// Author: Ravi Shanker Vidapalapati
// Created (19 Dec 2026, tracker 1.70 part 2c): taking payment on a saved bill through the real routine
// (receiveBillPaymentCore) on a real test database: a double press, a lost reply, a repeat that differs, the extra
// kept as the customer's credit, and no form reference. Each check compares the saved payments and credits.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 890000 + Math.floor(Math.random() * 4000) * 2;
const BANK = P, CUST = P;
const user = { id: 1, legal_business_id: P, role: "GROUP_OWNER" };
let pool, pay, ops, n = 0;

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  ({ receiveBillPaymentCore: pay } = await import("../src/lib/sale-payment-save.ts"));
  ops = await import("../src/lib/operation-keys.ts");
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [P, `Bill pay ${P}`]);
  await pool.query("INSERT INTO acct_customers (id, legal_business_id, customer_code, full_name) VALUES (?, ?, ?, 'Lakshmi')", [CUST, P, `C${P}`]);
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, can_receive)
     VALUES (?, ?, 'BUSINESS', 'Group', 'Group', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE', 1)`, [BANK, P, `fp-bp-${P}`]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) { await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

/** A posted bill of ₹total for the customer. */
async function bill(total = "1000.00") {
  n += 1;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  const [s] = await pool.query(`INSERT INTO acct_sales_headers (legal_business_id, division_id, branch_id, location_id, invoice_no, invoice_date, created_by, status, grand_total, customer_id)
     VALUES (?, 1, 1, 1, ?, '2026-12-10', 1, 'POSTED', ?, ?)`, [P, `INV-${P}-${n}`, total, CUST]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  return s.insertId;
}
const input = (saleId, x = {}) => ({ saleId, amount: 40000n, method: "UPI", account: `BANK:${BANK}`, date: "2026-12-19", reference: "UPI-77", cashNotes: "", opKey: ops.formKey(randomUUID()), ...x });
const payments = async (saleId) => (await pool.query("SELECT CAST(amount AS CHAR) AS a, status FROM acct_sales_payments WHERE legal_business_id = ? AND sale_id = ? ORDER BY id", [P, saleId]))[0];
const credits = async (saleId) => (await pool.query("SELECT CAST(amount AS CHAR) AS a, status FROM acct_customer_credits WHERE legal_business_id = ? AND source_sale_id = ? ORDER BY id", [P, saleId]))[0];
const lossy = (commitFirst) => ({
  getConnection: async () => { const c = await pool.getConnection(); return new Proxy(c, { get(t, k) {
    if (k === "commit") return async () => { if (commitFirst) await t.commit(); throw Object.assign(new Error("Connection lost"), { code: "PROTOCOL_CONNECTION_LOST" }); };
    const v = t[k]; return typeof v === "function" ? v.bind(t) : v; } }); },
  query: (...a) => pool.query(...a),
});

test("1.70 part 2c regression: the same payment form pressed twice at the same moment takes the money once", { skip: !enabled }, async () => {
  const s = await bill();
  const i = input(s);
  const r = await Promise.all([pay(pool, user, i), pay(pool, user, i)]);
  assert.deepEqual(r.map((x) => x.result).sort(), ["already", "ok"], JSON.stringify(r));
  assert.deepEqual(await payments(s), [{ a: "400.00", status: "RECORDED" }]);
  assert.deepEqual(await credits(s), []);
});

test("1.70 part 2c: more than the bill: the bill is settled and the extra kept as credit; a repeat compares both and saves nothing", { skip: !enabled }, async () => {
  const s = await bill("1000.00");
  const i = input(s, { amount: 120000n });
  assert.equal((await pay(pool, user, i)).result, "ok-credit");
  assert.equal((await pay(pool, user, i)).result, "already");
  assert.deepEqual(await payments(s), [{ a: "1000.00", status: "RECORDED" }]);
  assert.deepEqual(await credits(s), [{ a: "200.00", status: "RECORDED" }]);
  // The credit cancelled since: the repeat says what is missing and saves nothing.
  await pool.query("UPDATE acct_customer_credits SET status = 'VOID' WHERE legal_business_id = ? AND source_sale_id = ?", [P, s]);
  const r = await pay(pool, user, i);
  assert.equal(r.result, "needs-check"); assert.match(r.why, /extra 200.00 .* missing or was cancelled/);
  assert.equal((await payments(s)).length, 1);
});

test("1.70 part 2c: the same form with a different amount or account, or after the payment was cancelled -> needs checking", { skip: !enabled }, async () => {
  const s = await bill();
  const i = input(s);
  assert.equal((await pay(pool, user, i)).result, "ok");
  const r1 = await pay(pool, user, { ...i, amount: 30000n });
  assert.equal(r1.result, "needs-check"); assert.match(r1.why, /more than this form/);
  const r2 = await pay(pool, user, { ...i, reference: "UPI-78" });
  assert.equal(r2.result, "needs-check"); assert.match(r2.why, /reference/);
  await pool.query("UPDATE acct_sales_payments SET status = 'VOID' WHERE legal_business_id = ? AND sale_id = ?", [P, s]);
  const r3 = await pay(pool, user, i);
  assert.equal(r3.result, "needs-check"); assert.match(r3.why, /cancel/i);
  assert.equal((await payments(s)).length, 1, "nothing saved again");
});

test("1.70 part 2c: a lost reply after the save -> 'saved' after reading it back; a failed save -> 'not saved'; no reference -> nothing", { skip: !enabled }, async () => {
  const s = await bill();
  const a = input(s);
  assert.equal((await pay(lossy(true), user, a)).result, "ok");
  assert.equal((await payments(s)).length, 1);
  assert.equal((await pay(pool, user, a)).result, "already", "sent again: still once");
  const b = input(s, { amount: 10000n });
  const r = await pay(lossy(false), user, b);
  assert.equal(r.result, "failed"); assert.match(r.why, /not saved/i);
  assert.equal((await payments(s)).length, 1);
  assert.equal((await pay(pool, user, input(s, { opKey: null }))).result, "reload-form");
  assert.equal((await payments(s)).length, 1);
});
