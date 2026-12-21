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
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?), (?, ?)", [P, `GST pay ${P}`, P + 1, `Other ${P + 1}`]);
  await pool.query("INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value) VALUES (?, 'gst_status', 'REGULAR'), (?, 'gst_effective_date', '2024-01-01'), (?, 'gst_state_code', '36')", [P, P, P]);
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, can_send)
     VALUES (?, ?, 'BUSINESS', 'Ours', 'Us', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE', 1)`, [BANK, P, `fp-gst-${P}`]);
  // Review D25 (GST-01): banks and drawers that must be refused: another company's, an investor's, an inactive one.
  const bank = (id, biz, owner, status) => pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, can_send)
     VALUES (?, ?, ?, 'X', 'X', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', ?, 1)`, [id, biz, owner, `fp-gst-${id}`, status]);
  await bank(P + 1, P + 1, "BUSINESS", "ACTIVE");
  await bank(P + 2, P, "INVESTOR", "ACTIVE");
  await bank(P + 3, P, "BUSINESS", "INACTIVE");
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status)
                    VALUES (?, ?, ?, 'Other drawer', 'SHOP_CASH', 'X', 1, 1, 'ACTIVE')`, [P + 1, P + 1, `G${P}`]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => {
  if (!enabled) return;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const b of [P, P + 1]) {
    for (const t of ["acct_gst_payments", "acct_business_settings", "acct_bank_accounts", "acct_cash_accounts", "acct_audit_events"]) await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [b]);
    await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [b]);
  }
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

test("D25 GST-01 regression: a bank or drawer that is not this company's active paying account is refused; nothing saved, no history", { skip: !enabled }, async () => {
  const try_ = async (account, ym) => {
    const f = form(ym); f.set("account", account);
    const before = Number((await pool.query("SELECT COUNT(*) AS n FROM acct_gst_payments WHERE legal_business_id = ?", [P]))[0][0].n);
    const hist = Number((await pool.query("SELECT COUNT(*) AS n FROM acct_audit_events WHERE legal_business_id = ? AND action = 'GST_PAYMENT_RECORDED'", [P]))[0][0].n);
    const r = await gst.recordGstPaymentCore(user, f);
    assert.equal(r.ok, false, `${account}: ${r.message}`);
    assert.match(r.message, /cannot pay GST/);
    assert.equal(Number((await pool.query("SELECT COUNT(*) AS n FROM acct_gst_payments WHERE legal_business_id = ?", [P]))[0][0].n), before);
    assert.equal(Number((await pool.query("SELECT COUNT(*) AS n FROM acct_audit_events WHERE legal_business_id = ? AND action = 'GST_PAYMENT_RECORDED'", [P]))[0][0].n), hist);
  };
  await try_("BANK:999999999", "2026-06");      // does not exist
  await try_(`BANK:${P + 1}`, "2026-06");       // another company's
  await try_(`BANK:${P + 2}`, "2026-06");       // an investor's bank
  await try_(`BANK:${P + 3}`, "2026-06");       // inactive
  await try_(`CASH:${P + 1}`, "2026-06");       // another company's drawer
  assert.equal((await gst.recordGstPaymentCore(user, form("2026-06"))).ok, true, "this company's own active bank still pays");
});

// Added 21 Dec 2026 (review D25-F06), Ravi Shanker Vidapalapati: the GST period is read on the connection it is given,
// and the payment re-reads the GST settings under the company lock.
test("D25-F06 regression: the GST period read on a connection sees that connection's own unfinished work; the pool does not", { skip: !enabled }, async () => {
  const { gstPeriod } = await import("../src/lib/gst/period.ts");
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(`INSERT INTO acct_gst_payments (legal_business_id, payment_no, scheme, period_from, period_to, paid_on, settled_cgst, settled_sgst, settled_igst,
         itc_cgst, itc_sgst, itc_igst, rcm_cash, composition_tax, interest_fee, cash_total, paid_from, bank_account_id, cash_account_id, challan_ref, note, created_by)
       VALUES (?, ?, 'REGULAR', '2026-09-01', '2026-09-30', '2026-10-10', 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 'BANK', ?, NULL, NULL, NULL, 1)`, [P, `GSTP-T${P}`, BANK]);
    assert.equal((await gstPeriod(P, "2026-09-01", "2026-09-30", conn)).alreadyPaid, true, "inside the save: seen");
    assert.equal((await gstPeriod(P, "2026-09-01", "2026-09-30")).alreadyPaid, false, "another connection: not yet");
  } finally {
    await conn.rollback();
    conn.release();
  }
});

test("D25-F06: GST settings changed while a payment waits for the company lock: nothing is saved", { skip: !enabled }, async () => {
  const holder = await pool.getConnection();
  try {
    await holder.beginTransaction();
    await holder.query("SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE", [P]);
    const saving = gst.recordGstPaymentCore(user, form("2026-08"));   // reads the settings, then waits for the lock
    await new Promise((r) => setTimeout(r, 400));
    await holder.query("UPDATE acct_business_settings SET setting_value = 'COMPOSITION' WHERE legal_business_id = ? AND setting_key = 'gst_status'", [P]);
    await holder.commit();
    const r = await saving;
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.match(r.message, /settings were changed/);
    assert.equal(await active("2026-08-01"), 0, "nothing saved");
  } finally {
    await pool.query("UPDATE acct_business_settings SET setting_value = 'REGULAR' WHERE legal_business_id = ? AND setting_key = 'gst_status'", [P]);
    holder.release();
  }
});

// Added 21 Dec 2026 (review D26-06), Ravi Shanker Vidapalapati. On b7e8178 the settings were written one by one with
// no lock: the first test saw them change while a payment held the company lock, the second left them half changed.
test("D26-06 regression: GST settings wait for a payment holding the company lock, then save all together", { skip: !enabled }, async () => {
  const { saveGstSettingsCore } = await import("../src/lib/gst/settings-save.ts");
  const read = async () => Object.fromEntries((await pool.query("SELECT setting_key, setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key IN ('gst_status', 'gst_composition_rate')", [P]))[0].map((r) => [r.setting_key, r.setting_value]));
  const holder = await pool.getConnection();
  try {
    await holder.beginTransaction();
    await holder.query("SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE", [P]);   // as a GST payment does first
    const saving = saveGstSettingsCore(pool, P, 1, [["gst_status", "COMPOSITION"], ["gst_composition_rate", "1.5"]]);
    await new Promise((r) => setTimeout(r, 400));
    assert.equal((await read()).gst_status, "REGULAR", "nothing changes while the payment holds the lock");
    await holder.commit();
    await saving;
    assert.deepEqual(await read(), { gst_status: "COMPOSITION", gst_composition_rate: "1.5" }, "then both change together");
    const [[a]] = await pool.query("SELECT COUNT(*) AS n FROM acct_audit_events WHERE legal_business_id = ? AND action = 'GST_SETTINGS_CHANGED'", [P]);
    assert.ok(Number(a.n) >= 1, "with its audit line");
  } finally {
    holder.release();
    await saveGstSettingsCore(pool, P, 1, [["gst_status", "REGULAR"], ["gst_composition_rate", "1"]]);
  }
});

test("D26-06: a GST settings save that fails part way changes nothing", { skip: !enabled }, async () => {
  const { saveGstSettingsCore } = await import("../src/lib/gst/settings-save.ts");
  const [[before]] = await pool.query("SELECT setting_value AS v FROM acct_business_settings WHERE legal_business_id = ? AND setting_key = 'gst_status'", [P]);
  const tooLong = "gst_" + "x".repeat(400); // longer than a setting name may be: the second statement fails
  await assert.rejects(saveGstSettingsCore(pool, P, 1, [["gst_status", "COMPOSITION"], [tooLong, "1"]]));
  const [[after]] = await pool.query("SELECT setting_value AS v FROM acct_business_settings WHERE legal_business_id = ? AND setting_key = 'gst_status'", [P]);
  assert.equal(after.v, before.v, "the first setting was not left changed");
});
