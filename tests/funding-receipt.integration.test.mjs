// Author: Ravi Shanker Vidapalapati
// Created (19 Dec 2026, tracker 1.73, owner 19 Dec 12:57 "Unable to save the funding receipt"): investor money
// received, saved through the real routine (saveFundingReceiptCore) on a real test database: a ₹100 receipt into the
// group bank is saved as a draft; an error after the commit is told "created"; any other error shows its reason.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 910000 + Math.floor(Math.random() * 4000) * 2;
const PARTY = P, AG = P, BANK = P, VER = P;
const user = { id: 1, legal_business_id: P };
let pool, save, setStatus, ops, n = 0;

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 4 });
  ({ saveFundingReceiptCore: save, setReceiptStatusCore: setStatus } = await import("../src/lib/funding-receipt-save.ts"));
  ops = await import("../src/lib/operation-keys.ts");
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
  paymentMethod: "BANK_TRANSFER", bankId: BANK, cashId: null, paymentReference: "", remarks: "Morning money", opKey: ops.formKey(randomUUID()), ...x });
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
  assert.equal(r.outcome, "failed"); assert.match(r.why, /PROTOCOL_CONNECTION_LOST: Connection lost/); assert.match(r.why, /not saved/i);
  assert.equal((await saved(b.transactionNo)).length, 0);
});

// ---- Tracker 1.70 part 2c (19 Dec 2026): the form's one-time reference; Confirm and Cancel in one transaction. ----
const count = async () => Number((await pool.query("SELECT COUNT(*) AS n FROM acct_funding_transactions WHERE legal_business_id = ?", [P]))[0][0].n);
const history = async (id, action) => Number((await pool.query("SELECT COUNT(*) AS n FROM acct_audit_events WHERE legal_business_id = ? AND subject_id = ? AND action = ?", [P, id, action]))[0][0].n);

test("1.70 part 2c regression: the same form pressed twice, even at the same moment, saves one receipt", { skip: !enabled }, async () => {
  const before = await count();
  const key = ops.formKey(randomUUID());
  const [a, b] = await Promise.all([save(pool, user, input({ opKey: key })), save(pool, user, input({ opKey: key }))]);
  assert.deepEqual([a.outcome, b.outcome].sort(), ["already", "created"], JSON.stringify([a, b]));
  assert.equal(await count(), before + 1);
  assert.equal(a.no || b.no, (a.outcome === "created" ? a : b).no);
});

test("1.70 part 2c: the same form with different money, or after the receipt was cancelled -> needs checking, nothing saved again", { skip: !enabled }, async () => {
  const key = ops.formKey(randomUUID());
  const first = await save(pool, user, input({ opKey: key }));
  assert.equal(first.outcome, "created");
  const before = await count();
  const r = await save(pool, user, input({ opKey: key, amount: "150", amountPaise: 15000n }));
  assert.equal(r.outcome, "needs-check"); assert.match(r.why, /amount/);
  const [[row]] = await pool.query("SELECT id FROM acct_funding_transactions WHERE legal_business_id = ? AND transaction_no = ?", [P, first.no]);
  assert.equal((await setStatus(pool, user, Number(row.id), "VOID")).outcome, "done");
  const again = await save(pool, user, input({ opKey: key }));
  assert.equal(again.outcome, "needs-check"); assert.match(again.why, /cancel/i);
  assert.equal(await count(), before);
});

test("1.70 part 2c: no form reference -> nothing saved (reopen the form)", { skip: !enabled }, async () => {
  const before = await count();
  assert.equal((await save(pool, user, input({ opKey: null }))).outcome, "reload-form");
  assert.equal(await count(), before);
});

test("1.70 part 2c regression: Confirm writes its status and its history together; Confirm and Cancel at the same moment: one wins", { skip: !enabled }, async () => {
  const r = await save(pool, user, input());
  const [[row]] = await pool.query("SELECT id FROM acct_funding_transactions WHERE legal_business_id = ? AND transaction_no = ?", [P, r.no]);
  const id = Number(row.id);
  // The history write fails: before, the receipt stayed confirmed with no history; now neither is saved.
  const failing = { getConnection: async () => { const c = await pool.getConnection(); return new Proxy(c, { get(t, k) {
    if (k === "execute") return async (sql, p) => { if (/INSERT INTO acct_audit_events/.test(sql)) throw Object.assign(new Error("disk full"), { code: "ER_DISK_FULL" }); return t.execute(sql, p); };
    const v = t[k]; return typeof v === "function" ? v.bind(t) : v; } }); }, query: (...a) => pool.query(...a) };
  const f = await setStatus(failing, user, id, "VERIFIED");
  assert.equal(f.outcome, "refused"); assert.match(f.message, /not confirmed/);
  assert.equal(String((await pool.query("SELECT status FROM acct_funding_transactions WHERE id = ?", [id]))[0][0].status), "DRAFT");
  const [a, b] = await Promise.all([setStatus(pool, user, id, "VERIFIED"), setStatus(pool, user, id, "VOID")]);
  assert.deepEqual([a.outcome, b.outcome].sort(), ["done", "refused"], JSON.stringify([a, b]));
  const status = String((await pool.query("SELECT status FROM acct_funding_transactions WHERE id = ?", [id]))[0][0].status);
  assert.equal(await history(id, status === "VERIFIED" ? "FUNDING_RECEIPT_CONFIRMED" : "FUNDING_RECEIPT_CANCELLED"), 1);
  assert.equal(await history(id, status === "VERIFIED" ? "FUNDING_RECEIPT_CANCELLED" : "FUNDING_RECEIPT_CONFIRMED"), 0);
  const again = await setStatus(pool, user, id, "VERIFIED");
  assert.equal(again.outcome, "refused"); assert.match(again.message, /already/);
});
