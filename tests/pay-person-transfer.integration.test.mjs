// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.61 review D16c "Pay a person interrupted transfer"): the life of one transfer on a
// real database, interrupted before and after every commit. The investor parts use the real investor payment save;
// the supplier part maker is a stand-in that, like the real one, claims the part's reference with what it makes.
// Runs only on a database whose name ends in _test (135 and 139 applied); fresh company each run.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 960000 + Math.floor(Math.random() * 4000) * 2;
const PARTY = P, AG1 = P * 10 + 1, AG2 = P * 10 + 2, BANK = P, THEIRS = P + 1;
let pool, core, ops, createInvestorPaymentCore;
const user = { id: 1, legal_business_id: P };
const count = async (sql, args) => Number((await pool.query(sql, args))[0][0].n);
const funding = () => count("SELECT COUNT(*) AS n FROM acct_funding_transactions WHERE legal_business_id = ? AND transaction_type <> 'FUNDING_RECEIVED'", [P]);
const supplierMade = () => count("SELECT COUNT(*) AS n FROM acct_operation_keys WHERE legal_business_id = ? AND record_type = 'TEST_SUPPLIER'", [P]);
const transfers = () => count("SELECT COUNT(*) AS n FROM acct_payment_transfers WHERE legal_business_id = ?", [P]);

const start = (x = {}) => ({ partyId: PARTY, date: "2026-12-10", method: "BANK_TRANSFER", bankId: BANK, paidTo: THEIRS, reference: "UTR1", remarks: "", lines: [
  { kind: "SUPPLIER", supplierId: 5, divisionId: 1, amount: 100_000n },
  { kind: "CAPITAL", agreementId: AG1, amount: 50_000n },
  { kind: "PROFIT", agreementId: AG2, amount: 20_000n, treatment: "PROFIT_SHARE" },
], ...x });
function deps(hook) {
  return {
    hook,
    async supplier(u, p, t, opKey) {
      const c = await pool.getConnection();
      try {
        await c.beginTransaction();
        const used = await ops.claimRequiredOperation(c, P, opKey, 1);
        if (used) { await c.rollback(); return { ok: true, no: used.recordNo, type: "SUPPLIER_PAYMENT_BATCH" }; }
        const no = `SUP-${t.transferNo}-${p.partNo}`;
        await ops.recordOperation(c, P, opKey, { type: "TEST_SUPPLIER", id: null, no, link: null });
        await c.commit();
        return { ok: true, no, type: "SUPPLIER_PAYMENT_BATCH" };
      } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
    },
    async investor(u, p, t, opKey) {
      const r = await createInvestorPaymentCore(u, { agreementId: p.agreementId, kind: p.kind === "CAPITAL" ? "PRINCIPAL_REPAID" : "RETURN_PAID", treatment: p.treatment ?? "PROFIT_SHARE",
        date: t.date, amount: p.amountPaise, method: t.method, account: `BANK:${t.bankId}`, reference: t.reference, remarks: t.transferNo, paidToBankAccountId: t.paidTo, transferNo: t.transferNo, opKey });
      return r.no ? { ok: true, no: r.no, type: "FUNDING_TRANSACTION" } : { ok: false, reason: r.outcome };
    },
  };
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 8, supportBigNumbers: true, bigNumberStrings: true });
  core = await import("../src/lib/pay-person-transfer.ts");
  ops = await import("../src/lib/operation-keys.ts");
  ({ createInvestorPaymentCore } = await import("../src/lib/investor-payment-core.ts"));
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [P, `Transfer ${P}`]);
  await pool.query("INSERT INTO acct_funding_parties (id, legal_business_id, party_code, full_name) VALUES (?, ?, ?, 'Test person')", [PARTY, P, `TP${P}`]);
  await pool.query(`INSERT INTO acct_funding_agreements (id, legal_business_id, party_id, agreement_no, funding_type, effective_from, status, created_by)
                    VALUES (?, ?, ?, ?, 'PROFIT_LINKED', '2026-10-01', 'ACTIVE', 1), (?, ?, ?, ?, 'PROFIT_LINKED', '2026-10-01', 'ACTIVE', 1)`, [AG1, P, PARTY, `A1-${P}`, AG2, P, PARTY, `A2-${P}`]);
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status)
     VALUES (?, ?, 'BUSINESS', 'Ours', 'Us', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE')`, [BANK, P, `fp-ours-${P}`]);
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, funding_party_id, status)
     VALUES (?, ?, 'INVESTOR', 'Theirs', 'Them', 'Bank', 'TEST0000002', 'SAVINGS', 'x', 'x', 'x', '1111', ?, 1, ?, 'ACTIVE')`, [THEIRS, P, `fp-theirs-${P}`, PARTY]);
  // Capital received earlier (verified), so capital can be paid back; outside the counts below (TRF parts only).
  await pool.query(`INSERT INTO acct_funding_transactions (legal_business_id, agreement_id, transaction_no, transaction_date, transaction_type, amount, payment_method, bank_account_id, status, created_by)
                    VALUES (?, ?, ?, '2026-10-01', 'FUNDING_RECEIVED', 1000000.00, 'BANK_TRANSFER', ?, 'VERIFIED', 1)`, [P, AG1, `IN-${P}`, BANK]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) { await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

test("a whole transfer: one record, every part made once and marked, numbered, in the history", { skip: !enabled }, async () => {
  const [f0, s0] = [await funding(), await supplierMade()];
  const r = await core.runTransfer(pool, user, randomUUID(), start(), deps());
  assert.equal(r.outcome, "done", r.message);
  assert.equal(r.transfer.status, "SAVED");
  assert.deepEqual(r.transfer.parts.map((p) => p.status), ["SAVED", "SAVED", "SAVED"]);
  assert.equal(await funding(), f0 + 2); assert.equal(await supplierMade(), s0 + 1);
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_funding_transactions WHERE legal_business_id = ? AND transfer_no = ? AND paid_to_bank_account_id = ?", [P, r.transfer.transferNo, THEIRS]), 2);
  assert.equal(r.transfer.totalPaise, 170_000n);
});

test("stopped right after the transfer was saved (before any part): the retry makes every part, never says 'already sent'", { skip: !enabled }, async () => {
  const token = randomUUID();
  const [f0, s0] = [await funding(), await supplierMade()];
  await assert.rejects(core.runTransfer(pool, user, token, start(), deps((step) => { if (step === "after-start") throw new Error("app stopped"); })));
  const saved = await core.readTransfer(pool, P, { opKey: ops.formKey(token) });
  assert.equal(saved.status, "STARTED"); assert.deepEqual(saved.parts.map((p) => p.status), ["PENDING", "PENDING", "PENDING"]);
  assert.equal(await funding(), f0, "nothing made yet");
  const r = await core.runTransfer(pool, user, token, start(), deps());
  assert.equal(r.outcome, "done", r.message);
  assert.doesNotMatch(r.message, /already sent/);
  assert.equal(await funding(), f0 + 2); assert.equal(await supplierMade(), s0 + 1);
});

test("stopped before the transfer's commit: nothing saved, the reference not kept; the retry starts it properly", { skip: !enabled }, async () => {
  const token = randomUUID();
  const t0 = await transfers();
  await assert.rejects(core.runTransfer(pool, user, token, start(), deps((step) => { if (step === "before-start-commit") throw new Error("database gone"); })));
  assert.equal(await transfers(), t0);
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [P, ops.formKey(token)]), 0);
  assert.equal((await core.runTransfer(pool, user, token, start(), deps())).outcome, "done");
  assert.equal(await transfers(), t0 + 1);
});

test("supplier part saved, an investor part fails: PARTLY_SAVED with which and why; 'Finish' makes only the missing part", { skip: !enabled }, async () => {
  await pool.query("UPDATE acct_funding_agreements SET status = 'CLOSED' WHERE id = ?", [AG2]);
  const [f0, s0] = [await funding(), await supplierMade()];
  const r = await core.runTransfer(pool, user, randomUUID(), start(), deps());
  assert.equal(r.outcome, "partly");
  assert.deepEqual(r.transfer.parts.map((p) => p.status), ["SAVED", "SAVED", "FAILED"]);
  assert.equal(r.transfer.parts[2].lastError, "not-active");
  assert.match(r.message, /NOT saved: profit 200\.00: not-active/);
  assert.equal((await core.unfinishedTransfers(pool, P, PARTY)).some((t) => t.id === r.transfer.id), true, "listed for 'Finish this transfer'");
  // Pressing Finish while still failing: tried again, attempts counted, nothing made twice.
  const again = await core.finishTransfer(pool, user, r.transfer.id, deps());
  assert.equal(again.outcome, "partly"); assert.equal(again.transfer.parts[2].attempts, 2);
  await pool.query("UPDATE acct_funding_agreements SET status = 'ACTIVE' WHERE id = ?", [AG2]);
  const fin = await core.finishTransfer(pool, user, r.transfer.id, deps());
  assert.equal(fin.outcome, "done");
  assert.equal(await funding(), f0 + 2, "capital once, profit once"); assert.equal(await supplierMade(), s0 + 1, "supplier once");
  const [h] = await pool.query("SELECT action FROM acct_audit_events WHERE legal_business_id = ? AND subject_type = 'PAYMENT_TRANSFER' AND subject_id = ? ORDER BY id", [P, r.transfer.id]);
  assert.deepEqual(h.map((x) => x.action), ["PAYMENT_TRANSFER_STARTED", "PAYMENT_TRANSFER_PART_SAVED", "PAYMENT_TRANSFER_PART_SAVED", "PAYMENT_TRANSFER_PART_FAILED", "PAYMENT_TRANSFER_PART_FAILED", "PAYMENT_TRANSFER_PART_SAVED"], "retry history");
});

test("a part was made but its mark was lost (confirmation lost): the retry finds the same payment, makes nothing twice", { skip: !enabled }, async () => {
  const token = randomUUID();
  const [f0, s0] = [await funding(), await supplierMade()];
  await assert.rejects(core.runTransfer(pool, user, token, start(), deps((step, n) => { if (step === "after-part-made" && n === 2) throw new Error("connection lost"); })));
  const mid = await core.readTransfer(pool, P, { opKey: ops.formKey(token) });
  assert.deepEqual(mid.parts.map((p) => p.status), ["SAVED", "PENDING", "PENDING"], "part 2 made but not marked");
  assert.equal(await funding(), f0 + 1);
  const r = await core.runTransfer(pool, user, token, start(), deps());
  assert.equal(r.outcome, "done");
  assert.equal(await funding(), f0 + 2, "part 2 found, not made again; part 3 made");
  assert.equal(await supplierMade(), s0 + 1);
  assert.equal(r.transfer.parts[1].recordNo, (await pool.query("SELECT transaction_no FROM acct_funding_transactions WHERE legal_business_id = ? AND transfer_no = ? AND transaction_type = 'PRINCIPAL_REPAID'", [P, r.transfer.transferNo]))[0][0].transaction_no);
});

test("the same form pressed twice at the same moment: one transfer, every part once", { skip: !enabled }, async () => {
  const token = randomUUID();
  const [f0, s0, t0] = [await funding(), await supplierMade(), await transfers()];
  const both = await Promise.all([core.runTransfer(pool, user, token, start(), deps()), core.runTransfer(pool, user, token, start(), deps())]);
  assert.ok(both.every((b) => b.outcome === "done"), JSON.stringify(both.map((b) => b.message)));
  assert.equal(await transfers(), t0 + 1);
  assert.equal(await funding(), f0 + 2); assert.equal(await supplierMade(), s0 + 1);
});

test("missing or invalid reference: refused, nothing saved; a reference from before this update with no record: nothing done again", { skip: !enabled }, async () => {
  const t0 = await transfers();
  for (const tok of [undefined, "", "nope"]) assert.equal((await core.runTransfer(pool, user, tok, start(), deps())).outcome, "refused");
  assert.equal(await transfers(), t0);
  const token = randomUUID();
  const c = await pool.getConnection();
  try { await c.beginTransaction(); await ops.claimOperation(c, P, ops.formKey(token), 1); await ops.recordOperation(c, P, ops.formKey(token), { type: "PAY_PERSON", id: PARTY, no: null, link: null }); await c.commit(); } finally { c.release(); }
  const f0 = await funding();
  const r = await core.runTransfer(pool, user, token, start(), deps());
  assert.equal(r.outcome, "refused"); assert.match(r.message, /before this update/);
  assert.equal(await funding(), f0);
});

test("investor payment save: a refused payment does not keep its reference; a repeat with the same reference finds the first", { skip: !enabled }, async () => {
  const key = ops.formKey(randomUUID());
  const inp = { agreementId: AG1, kind: "PRINCIPAL_REPAID", treatment: "PROFIT_SHARE", date: "2026-12-10", amount: 1_000n, method: "BANK_TRANSFER", account: `BANK:${BANK}`, reference: "", remarks: "", paidToBankAccountId: THEIRS, transferNo: null, opKey: key };
  await pool.query("UPDATE acct_funding_agreements SET status = 'CLOSED' WHERE id = ?", [AG1]);
  assert.equal((await createInvestorPaymentCore(user, inp)).outcome, "not-active");
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [P, key]), 0, "reference not kept");
  await pool.query("UPDATE acct_funding_agreements SET status = 'ACTIVE' WHERE id = ?", [AG1]);
  const a = await createInvestorPaymentCore(user, inp), b = await createInvestorPaymentCore(user, inp);
  assert.equal(a.outcome, "pay-created"); assert.equal(b.no, a.no);
  assert.equal((await createInvestorPaymentCore(user, { ...inp, opKey: null })).outcome, "pay-no-reference");
});

test("closing a transfer: missing parts are never made afterwards; saved parts stay; a second close changes nothing", { skip: !enabled }, async () => {
  await pool.query("UPDATE acct_funding_agreements SET status = 'CLOSED' WHERE id = ?", [AG2]);
  const r = await core.runTransfer(pool, user, randomUUID(), start(), deps());
  assert.equal(r.outcome, "partly");
  await pool.query("UPDATE acct_funding_agreements SET status = 'ACTIVE' WHERE id = ?", [AG2]);
  const f0 = await funding();
  const c = await core.closeTransfer(pool, user, r.transfer.id, "amount was wrong");
  assert.equal(c.outcome, "done");
  assert.deepEqual(c.transfer.parts.map((p) => p.status), ["SAVED", "SAVED", "CANCELLED"]);
  assert.equal((await core.finishTransfer(pool, user, r.transfer.id, deps())).outcome, "refused", "closed: Finish does nothing");
  assert.equal(await funding(), f0, "the cancelled part was not made");
  assert.equal((await core.closeTransfer(pool, user, r.transfer.id, "again")).outcome, "refused");
  assert.equal((await core.unfinishedTransfers(pool, P, PARTY)).some((t) => t.id === r.transfer.id), false);
});
