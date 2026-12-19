// Author: Ravi Shanker Vidapalapati
// Created (19 Dec 2026, tracker 1.73, owner 19 Dec 12:57 "Unable to save the funding receipt"): investor money
// received, saved through the real routine (saveFundingReceiptCore) on a real test database: a ₹100 receipt into the
// group bank is saved as a draft; an error after the commit is told "created"; any other error shows its reason.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 910000 + Math.floor(Math.random() * 4000) * 2;
const PARTY = P, AG = P, BANK = P, VER = P;
const user = { id: 1, legal_business_id: P };
let pool, save, n = 0;

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  ({ saveFundingReceiptCore: save } = await import("../src/lib/funding-receipt-save.ts"));
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [P, `Receipt ${P}`]);
  await pool.query("INSERT INTO acct_funding_parties (id, legal_business_id, party_code, full_name) VALUES (?, ?, ?, 'Branch investor')", [PARTY, P, `BI${P}`]);
  await pool.query(`INSERT INTO acct_funding_agreements (id, legal_business_id, party_id, agreement_no, funding_type, effective_from, status, created_by)
                    VALUES (?, ?, ?, ?, 'PROFIT_LINKED', '2026-10-01', 'ACTIVE', 1)`, [AG, P, PARTY, `AG-${P}`]);
  await pool.query(`INSERT INTO acct_agreement_versions (id, legal_business_id, agreement_id, version_no, effective_from, terms_json, change_reason, created_by, version_status)
                    VALUES (?, ?, ?, 1, '2026-10-01', '{}', 'first', 1, 'APPROVED')`, [VER, P, AG]);
  await pool.query(`INSERT INTO acct_agreement_funding_policies (legal_business_id, agreement_id, agreement_version_id, funding_model, profit_entitlement_model, created_by, policy_status, additional_funding_allowed)
                    VALUES (?, ?, ?, 'FLEXIBLE_ADVANCE', 'OUTSTANDING_DEPENDENT', 1, 'CONFIRMED', 1)`, [P, AG, VER]);
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, can_receive)
     VALUES (?, ?, 'BUSINESS', 'Group', 'Group', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE', 1)`, [BANK, P, `fp-rc-${P}`]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) { await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

const input = (x = {}) => ({ agreementId: AG, transactionNo: `FTX-${P}-${++n}`, transactionDate: "2026-12-19", amount: "100", amountPaise: 10000n,
  paymentMethod: "BANK_TRANSFER", bankId: BANK, cashId: null, paymentReference: "", remarks: "Morning money", ...x });
const saved = async (no) => (await pool.query("SELECT status, amount, bank_account_id FROM acct_funding_transactions WHERE legal_business_id = ? AND transaction_no = ?", [P, no]))[0];

test("1.73: ₹100 of investor money into the group bank is saved as a draft receipt", { skip: !enabled }, async () => {
  const i = input();
  const r = await save(pool, user, i);
  assert.equal(r.outcome, "created", JSON.stringify(r));
  const rows = await saved(i.transactionNo);
  assert.equal(rows.length, 1); assert.equal(rows[0].status, "DRAFT"); assert.equal(String(rows[0].amount), "100.00"); assert.equal(Number(rows[0].bank_account_id), BANK);
});

test("1.73: the commit's reply is lost -> found by its number and told 'created'; a failed save shows the database's reason", { skip: !enabled }, async () => {
  const lossy = (commitFirst) => ({
    getConnection: async () => { const c = await pool.getConnection(); return new Proxy(c, { get(t, k) {
      if (k === "commit") return async () => { if (commitFirst) await t.commit(); throw Object.assign(new Error("Connection lost"), { code: "PROTOCOL_CONNECTION_LOST" }); };
      const v = t[k]; return typeof v === "function" ? v.bind(t) : v; } }); },
    query: (...a) => pool.query(...a),
  });
  const a = input();
  assert.equal((await save(lossy(true), user, a)).outcome, "created");
  assert.equal((await saved(a.transactionNo)).length, 1, "saved once");
  const b = input();
  const r = await save(lossy(false), user, b);
  assert.equal(r.outcome, "failed"); assert.match(r.why, /PROTOCOL_CONNECTION_LOST: Connection lost/);
  assert.equal((await saved(b.transactionNo)).length, 0);
});
