// Author: Ravi Shanker Vidapalapati
// Created (17 Dec 2026, tracker 1.70, review D18 "GST concurrency"): recording a GST payment through the real routine
// (recordGstPaymentCore) on a real test database: two Record presses at the same moment for one period save one
// payment; a period already paid is refused even when it is older than the latest 24 payments.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 930000 + Math.floor(Math.random() * 4000) * 2;
const BANK = P;
const user = { id: 1, legal_business_id: P };
let pool, gst;

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  gst = await import("../src/lib/gst/payment-save.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [P, `GST pay ${P}`]);
  await pool.query("INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value) VALUES (?, 'gst_status', 'REGULAR'), (?, 'gst_effective_date', '2024-01-01'), (?, 'gst_state_code', '36')", [P, P, P]);
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, can_send)
     VALUES (?, ?, 'BUSINESS', 'Ours', 'Us', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE', 1)`, [BANK, P, `fp-gst-${P}`]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => {
  if (!enabled) return;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of ["acct_gst_payments", "acct_business_settings", "acct_bank_accounts", "acct_audit_events"]) await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [P]);
  await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [P]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  await pool.end(); (await import("../src/lib/db.ts")).db.end?.();
});

const form = (ym) => { const f = new FormData(); f.set("ym", ym); f.set("paid_on", "2026-12-10"); f.set("account", `BANK:${BANK}`); f.set("interest_fee", "100"); return f; };
const active = async (from) => Number((await pool.query("SELECT COUNT(*) AS n FROM acct_gst_payments WHERE legal_business_id = ? AND status = 'ACTIVE' AND period_from = ?", [P, from]))[0][0].n);

test("D18 regression: two Record presses for the same GST period at the same moment save one payment", { skip: !enabled }, async () => {
  const r = await Promise.all([gst.recordGstPaymentCore(user, form("2026-11")), gst.recordGstPaymentCore(user, form("2026-11"))]);
  assert.equal(r.filter((x) => x.ok).length, 1, JSON.stringify(r));
  assert.match(r.find((x) => !x.ok).message, /already recorded/);
  assert.equal(await active("2026-11-01"), 1);
});

test("D18 regression: a period paid long ago (older than the latest 24 payments) is still refused", { skip: !enabled }, async () => {
  assert.equal((await gst.recordGstPaymentCore(user, form("2024-02"))).ok, true);
  // 25 later periods paid after it, so it is no longer among the latest 24 the screen reads.
  for (let i = 0; i < 25; i += 1) {
    const d = new Date(Date.UTC(2024, 2 + i, 1)).toISOString().slice(0, 7);
    if (d === "2026-11") continue;
    await pool.query(`INSERT INTO acct_gst_payments (legal_business_id, payment_no, scheme, period_from, period_to, paid_on, settled_cgst, settled_sgst, settled_igst,
         itc_cgst, itc_sgst, itc_igst, rcm_cash, composition_tax, interest_fee, cash_total, paid_from, bank_account_id, created_by)
       VALUES (?, ?, 'REGULAR', ?, LAST_DAY(?), '2026-12-10', 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 'BANK', ?, 1)`, [P, `GSTP-T${i}`, `${d}-01`, `${d}-01`, BANK]);
  }
  const again = await gst.recordGstPaymentCore(user, form("2024-02"));
  assert.equal(again.ok, false, JSON.stringify(again)); assert.match(again.message, /already recorded/);
  assert.equal(await active("2024-02-01"), 1);
});
