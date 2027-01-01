// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.61 review D16c "Pay a person interrupted transfer"): the life of one transfer on a
// real database, interrupted before and after every commit. Both the supplier and the investor parts use the real
// payment saves (review D16d, 16 Dec 2026: the earlier stand-in for the supplier save was removed).
// Runs only on a database whose name ends in _test (135 and 139 applied); fresh company each run.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 960000 + Math.floor(Math.random() * 4000) * 2;
const PARTY = P, AG1 = P * 10 + 1, AG2 = P * 10 + 2, BANK = P, THEIRS = P + 1, DIV = P, SUP = P, BILL = P;
let pool, core, ops, createInvestorPaymentCore;
const user = { id: 1, legal_business_id: P };
const count = async (sql, args) => Number((await pool.query(sql, args))[0][0].n);
const funding = () => count("SELECT COUNT(*) AS n FROM acct_funding_transactions WHERE legal_business_id = ? AND transaction_type <> 'FUNDING_RECEIVED'", [P]);
const supplierMade = () => count("SELECT COUNT(DISTINCT batch_no) AS n FROM acct_purchase_payments WHERE legal_business_id = ? AND status <> 'VOID'", [P]);
const transfers = () => count("SELECT COUNT(*) AS n FROM acct_payment_transfers WHERE legal_business_id = ?", [P]);

// Each transfer has its own bank reference (the real supplier save refuses a reference used before).
const start = (x = {}) => ({ partyId: PARTY, date: "2026-12-10", method: "BANK_TRANSFER", bankId: BANK, paidTo: THEIRS, reference: `UTR-${randomUUID().slice(0, 8)}`, remarks: "", lines: [
  { kind: "SUPPLIER", supplierId: SUP, divisionId: DIV, amount: 100_000n },
  { kind: "CAPITAL", agreementId: AG1, amount: 50_000n },
  { kind: "PROFIT", agreementId: AG2, amount: 20_000n, treatment: "PROFIT_SHARE" },
], ...x });
function deps(hook) {
  return {
    hook,
    // Review D16d (16 Dec 2026): the REAL supplier payment routine (before: a stand-in that claimed the reference).
    supplier: (u, p, t, opKey, guard) => core.realParts.supplier(u, p, t, opKey, guard),
    async investor(u, p, t, opKey, guard) {
      const r = await createInvestorPaymentCore(u, { agreementId: p.agreementId, kind: p.kind === "CAPITAL" ? "PRINCIPAL_REPAID" : "RETURN_PAID", treatment: p.treatment ?? "PROFIT_SHARE",
        date: t.date, amount: p.amountPaise, method: t.method, account: `BANK:${t.bankId}`, reference: t.reference, remarks: t.transferNo, paidToBankAccountId: t.paidTo, transferNo: t.transferNo, opKey, guard });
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
  // Review D16d: a real supplier linked to the person, with a posted bill of ₹10,00,000 in division DIV (for the real routine).
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name) VALUES (?, ?, ?, 'Test division')", [DIV, P, `D${P}`]).catch(() => pool.query("INSERT INTO acct_divisions (id, legal_business_id, division_code, name) VALUES (?, ?, ?, 'Test division')", [DIV, P, `D${P}`]));
  await pool.query("INSERT INTO acct_suppliers (id, legal_business_id, supplier_code, supplier_name, created_by, funding_party_id) VALUES (?, ?, ?, 'Real supplier', 1, ?)", [SUP, P, `RS${P}`, PARTY]);
  await pool.query(`INSERT INTO acct_purchase_headers (id, legal_business_id, division_id, purchase_no, supplier_id, invoice_date, receiving_location_id, status, created_by)
    VALUES (?, ?, ?, ?, ?, '2026-12-01', 1, 'POSTED', 1)`, [BILL, P, DIV, `PB${P}`, SUP]);
  await pool.query(`INSERT INTO acct_purchase_lines (legal_business_id, division_id, purchase_id, line_no, variant_id, quantity, unit_cost, line_amount) VALUES (?, ?, ?, 1, 1, 1, 1000000, 1000000)`, [P, DIV, BILL]);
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
  assert.deepEqual(mid.parts.map((p) => p.status), ["SAVED", "MAKING", "PENDING"], "part 2 made but not marked (still 'being made')");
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
  // One may finish while the other is still making a part (it then says so); in the end the transfer is saved.
  assert.ok(both.some((b) => b.outcome === "done"), JSON.stringify(both.map((b) => b.message)));
  assert.equal((await core.readTransfer(pool, P, { opKey: ops.formKey(token) })).status, "SAVED");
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

// ---- Review D16d (16 Dec 2026), Author: Ravi Shanker Vidapalapati: the REAL supplier and investor routines ----
const realStart = (x = {}) => start({ lines: [{ kind: "SUPPLIER", supplierId: SUP, divisionId: DIV, amount: 100_000n }, { kind: "CAPITAL", agreementId: AG1, amount: 10_000n }], ...x });
const supplierRows = () => count("SELECT COUNT(*) AS n FROM acct_purchase_payments WHERE legal_business_id = ? AND status <> 'VOID'", [P]);

test("D16d real routines: a transfer saves the real supplier payment and investor payment once, each read back and matching", { skip: !enabled }, async () => {
  const [s0, f0] = [await supplierRows(), await funding()];
  const r = await core.runTransfer(pool, user, randomUUID(), realStart(), core.realParts);
  assert.equal(r.outcome, "done", r.message);
  assert.equal(await supplierRows(), s0 + 1); assert.equal(await funding(), f0 + 1);
  const [[b]] = await pool.query("SELECT transfer_no, paid_to_bank_account_id FROM acct_purchase_payments WHERE legal_business_id = ? AND batch_no = ?", [P, r.transfer.parts[0].recordNo]);
  assert.equal(b.transfer_no, r.transfer.transferNo); assert.equal(Number(b.paid_to_bank_account_id), THEIRS);
});

test("D16d: a payment found by its reference that differs (amount, void, another transfer) is held, never made again", { skip: !enabled }, async () => {
  const token = randomUUID();
  // The supplier part is made, then the app stops before it is marked.
  await assert.rejects(core.runTransfer(pool, user, token, realStart(), { ...core.realParts, hook: (step, n) => { if (step === "after-part-made" && n === 1) throw new Error("stopped"); } }));
  const t = await core.readTransfer(pool, P, { opKey: ops.formKey(token) });
  const [[k]] = await pool.query("SELECT record_no FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [P, core.partKey(P, t.head.opKey, 1)]);
  // Meanwhile the saved supplier payment is cancelled by hand.
  await pool.query("UPDATE acct_purchase_payments SET status = 'VOID' WHERE legal_business_id = ? AND batch_no = ?", [P, k.record_no]);
  const s0 = await supplierRows();
  const r = await core.finishTransfer(pool, user, t.id, core.realParts);
  const part = r.transfer.parts[0];
  assert.equal(part.status, "NEEDS_CHECK"); assert.match(part.lastError, /cancelled \(void\)/);
  assert.equal(await supplierRows(), s0, "not made again");
  assert.match(r.message, /NEEDS CHECKING/);
  // Finish again: the held part is left alone.
  await core.finishTransfer(pool, user, t.id, core.realParts);
  assert.equal(await supplierRows(), s0);
  assert.equal((await core.readTransfer(pool, P, { id: t.id })).parts[0].status, "NEEDS_CHECK");
});

test("D16d: Finish and Close at the same moment never contradict: a part being made cannot be cancelled", { skip: !enabled }, async () => {
  for (let i = 0; i < 4; i++) {
    const token = randomUUID();
    await assert.rejects(core.runTransfer(pool, user, token, realStart(), { ...core.realParts, hook: (step) => { if (step === "after-start") throw new Error("stopped"); } }));
    const t = await core.readTransfer(pool, P, { opKey: ops.formKey(token) });
    // Finish waits inside making a part while Close is pressed.
    let release; const gate = new Promise((r) => { release = r; });
    const fin = core.finishTransfer(pool, user, t.id, { ...core.realParts, hook: async (step, n) => { if (step === "before-part" && n === 1) await gate; } });
    await new Promise((r) => setTimeout(r, 150));
    const closed = await core.closeTransfer(pool, user, t.id, "test");
    release();
    await fin;
    const after = await core.readTransfer(pool, P, { id: t.id });
    const p1 = after.parts[0];
    // Close either refused (part being made) or happened; in no case is a made part CANCELLED.
    const [[k]] = await pool.query("SELECT COUNT(*) AS n FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ? AND record_no IS NOT NULL", [P, core.partKey(P, t.head.opKey, 1)]);
    if (Number(k.n) === 1) assert.notEqual(p1.status, "CANCELLED", `${closed.message} / part 1 ${p1.status}`);
    assert.equal(closed.outcome, "refused", "close refused while part 1 was being made");
    assert.match(closed.message, /being made right now/);
  }
});

test("D16d: Close after an interrupted part finds the payment that was made and keeps it as saved", { skip: !enabled }, async () => {
  const token = randomUUID();
  await assert.rejects(core.runTransfer(pool, user, token, realStart(), { ...core.realParts, hook: (step, n) => { if (step === "after-part-made" && n === 1) throw new Error("stopped"); } }));
  const t = await core.readTransfer(pool, P, { opKey: ops.formKey(token) });
  await pool.query("UPDATE acct_payment_transfer_parts SET making_since = NOW() - INTERVAL 10 MINUTE WHERE legal_business_id = ? AND transfer_id = ?", [P, t.id]); // the stopped try is old now
  const c = await core.closeTransfer(pool, user, t.id, "test");
  assert.equal(c.outcome, "done", c.message);
  assert.deepEqual(c.transfer.parts.map((p) => p.status), ["SAVED", "CANCELLED"], "the made supplier payment is kept, the untried part cancelled");
  assert.match(c.message, /had in fact been made/);
});

test("D16d: Finish repeats the start's checks: their account closed, supplier unlinked or agreement not theirs -> not made", { skip: !enabled }, async () => {
  const token = randomUUID();
  await assert.rejects(core.runTransfer(pool, user, token, realStart(), { ...core.realParts, hook: (step) => { if (step === "after-start") throw new Error("stopped"); } }));
  const t = await core.readTransfer(pool, P, { opKey: ops.formKey(token) });
  const [s0, f0] = [await supplierRows(), await funding()];
  await pool.query("UPDATE acct_suppliers SET funding_party_id = NULL WHERE id = ?", [SUP]);
  await pool.query("UPDATE acct_bank_accounts SET status = 'INACTIVE' WHERE id = ?", [THEIRS]);
  try {
    const r = await core.finishTransfer(pool, user, t.id, core.realParts);
    assert.deepEqual(r.transfer.parts.map((p) => p.status), ["FAILED", "FAILED"]);
    assert.match(r.transfer.parts[0].lastError, /paid to/);
    assert.equal(await supplierRows(), s0); assert.equal(await funding(), f0);
    await pool.query("UPDATE acct_bank_accounts SET status = 'ACTIVE' WHERE id = ?", [THEIRS]);
    const r2 = await core.finishTransfer(pool, user, t.id, core.realParts);
    assert.match(r2.transfer.parts[0].lastError, /no longer linked/);
  } finally {
    await pool.query("UPDATE acct_suppliers SET funding_party_id = ? WHERE id = ?", [PARTY, SUP]);
    await pool.query("UPDATE acct_bank_accounts SET status = 'ACTIVE' WHERE id = ?", [THEIRS]);
  }
  assert.equal((await core.finishTransfer(pool, user, t.id, core.realParts)).outcome, "done");
});

test("D16d: no history line when the status did not change (a second Finish racing the first)", { skip: !enabled }, async () => {
  const token = randomUUID();
  await assert.rejects(core.runTransfer(pool, user, token, realStart(), { ...core.realParts, hook: (step) => { if (step === "after-start") throw new Error("stopped"); } }));
  const t = await core.readTransfer(pool, P, { opKey: ops.formKey(token) });
  await Promise.all([core.finishTransfer(pool, user, t.id, core.realParts), core.finishTransfer(pool, user, t.id, core.realParts)]);
  const [h] = await pool.query("SELECT action, JSON_VALUE(details_json, '$.part') AS part FROM acct_audit_events WHERE legal_business_id = ? AND subject_type = 'PAYMENT_TRANSFER' AND subject_id = ? AND action LIKE 'PAYMENT_TRANSFER_PART_%'", [P, t.id]);
  assert.deepEqual(h.map((x) => `${x.action} ${x.part}`).sort(), ["PAYMENT_TRANSFER_PART_SAVED 1", "PAYMENT_TRANSFER_PART_SAVED 2"], "one line per part");
});

test("D16d standalone investor payment: the screen form's reference is required; a repeat finds the same payment; a changed one is held", { skip: !enabled }, async () => {
  const { moneyFormKey } = ops;
  const f = new FormData(); f.set("submit_token", randomUUID());
  const inp = { agreementId: AG1, kind: "PRINCIPAL_REPAID", treatment: "PROFIT_SHARE", date: "2026-12-10", amount: 2_000n, method: "BANK_TRANSFER", account: `BANK:${BANK}`, reference: "", remarks: "", paidToBankAccountId: THEIRS, transferNo: null, opKey: moneyFormKey(f) };
  const a = await createInvestorPaymentCore(user, inp), b = await createInvestorPaymentCore(user, inp);
  assert.equal(a.outcome, "pay-created"); assert.equal(b.outcome, "pay-created"); assert.equal(b.no, a.no);
  await pool.query("UPDATE acct_funding_transactions SET amount = 25.00 WHERE legal_business_id = ? AND transaction_no = ?", [P, a.no]);
  const c = await createInvestorPaymentCore(user, inp);
  assert.equal(c.outcome, "pay-needs-check"); assert.match(c.reason, /amount 25\.00, expected 20\.00/);
  assert.equal((await createInvestorPaymentCore(user, { ...inp, opKey: moneyFormKey(new FormData()) })).outcome, "pay-no-reference", "an old form with no token");
  const { readFileSync } = await import("node:fs");
  assert.match(readFileSync(new URL("../src/lib/investor-payment-actions.ts", import.meta.url), "utf8"), /opKey: moneyFormKey\(form\)/);
  assert.match(readFileSync(new URL("../src/app/(workspace)/funding/transactions/page.tsx", import.meta.url), "utf8"), /name="submit_token" value=\{randomUUID\(\)\}/);
});

// ---------- Review D16e (16 Dec 2026), Author: Ravi Shanker Vidapalapati ----------
/** A gate a paused try waits at, opened by the test. */
function gate() { let open; const p = new Promise((r) => { open = r; }); return { wait: () => p, open: () => open() }; }
/** Starts a transfer whose first Finish pauses at part 1 after claiming it; returns the running try and the transfer. */
async function pausedAtPart1(extraHook) {
  const g = gate(); const reached = gate();
  const token = randomUUID();
  const running = core.runTransfer(pool, user, token, start(), deps(async (step, n) => {
    if (step === "before-part" && n === 1) { reached.open(); await g.wait(); }
    await extraHook?.(step, n);
  }));
  await reached.wait();
  const t = await core.readTransfer(pool, P, { opKey: ops.formKey(token) });
  return { g, running, t };
}
const batchesFor = (transferNo) => count("SELECT COUNT(DISTINCT batch_no) AS n FROM acct_purchase_payments WHERE legal_business_id = ? AND transfer_no = ?", [P, transferNo]);

// Changed 1 Jan 2027 (GitHub run 53129704834: Close took the part in the "4 minutes 59 seconds" case): the database
// clock counts in whole seconds, so a part set to 299 seconds old could be 300 by the time Close read it, and Close
// then rightly took it over. Before: 299 seconds (one second from the line). Now: 290 seconds, still under 5 minutes
// whatever the clock does between the two statements. The app's rule (5 minutes or more) is unchanged.
for (const [label, seconds, closes] of [["4 minutes 50 seconds", 290, false], ["exactly 5 minutes", 300, true], ["6 minutes", 360, true]]) {
  test(`D16e Finish against Close after ${label}: a stopped try never saves after Close took the part`, { skip: !enabled }, async () => {
    const { g, running, t } = await pausedAtPart1();
    await pool.query("UPDATE acct_payment_transfer_parts SET making_since = NOW() - INTERVAL ? SECOND WHERE legal_business_id = ? AND transfer_id = ? AND part_no = 1", [seconds, P, t.id]);
    const c = await core.closeTransfer(pool, user, t.id, "test");
    g.open();
    const r = await running;
    const after = await core.readTransfer(pool, P, { id: t.id });
    if (!closes) {
      assert.equal(c.outcome, "refused"); assert.match(c.message, /being made right now/);
      assert.equal(r.outcome, "done"); assert.equal(await batchesFor(t.transferNo), 1);
    } else {
      assert.equal(c.outcome, "done", c.message);
      assert.equal(after.status, "CLOSED");
      assert.equal(after.parts[0].status, "CANCELLED");
      assert.equal(await batchesFor(t.transferNo), 0, "the earlier try's supplier payment was refused inside its own transaction");
      assert.equal(await count("SELECT COUNT(*) AS n FROM acct_funding_transactions WHERE legal_business_id = ? AND transfer_no = ?", [P, t.transferNo]), 0);
    }
  });
}

test("D16e two Finishes: the older one resumes last and saves nothing; one payment, one history line per part", { skip: !enabled }, async () => {
  const { g, running, t } = await pausedAtPart1();
  const newer = await core.finishTransfer(pool, user, t.id, deps());
  assert.equal(newer.outcome, "done");
  g.open();
  await running;
  assert.equal(await batchesFor(t.transferNo), 1);
  const [h] = await pool.query("SELECT action FROM acct_audit_events WHERE legal_business_id = ? AND subject_type = 'PAYMENT_TRANSFER' AND subject_id = ? AND action LIKE 'PAYMENT_TRANSFER_PART%'", [P, t.id]);
  assert.equal(h.length, 3, "one SAVED line per part");
});

test("D16e a newer try fails before the older one resumes: the older one is refused; the next Finish makes it once", { skip: !enabled }, async () => {
  const { g, running, t } = await pausedAtPart1();
  const down = { supplier: async () => ({ ok: false, reason: "bank down" }), investor: async () => ({ ok: false, reason: "bank down" }) };
  const newer = await core.finishTransfer(pool, user, t.id, down);
  assert.equal(newer.transfer.parts[0].status, "FAILED");
  g.open();
  await running;
  const mid = await core.readTransfer(pool, P, { id: t.id });
  assert.equal(mid.parts[0].status, "FAILED", "the older try did not overwrite the newer result");
  assert.equal(await batchesFor(t.transferNo), 0, "the older try's payment was refused");
  assert.equal((await core.finishTransfer(pool, user, t.id, deps())).outcome, "done");
  assert.equal(await batchesFor(t.transferNo), 1);
});

test("D16e the history line fails: the part's status is not changed either; the next Finish settles it once", { skip: !enabled }, async () => {
  const token = randomUUID();
  await assert.rejects(core.runTransfer(pool, user, token, start(), deps((step, n) => { if (step === "before-part-history" && n === 1) throw new Error("history table locked"); })));
  const t = await core.readTransfer(pool, P, { opKey: ops.formKey(token) });
  assert.equal(t.parts[0].status, "MAKING", "no SAVED without its history line");
  assert.equal(await batchesFor(t.transferNo), 1, "the payment itself was made");
  assert.equal((await core.finishTransfer(pool, user, t.id, deps())).outcome, "done");
  assert.equal(await batchesFor(t.transferNo), 1, "not made twice");
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_audit_events WHERE legal_business_id = ? AND subject_id = ? AND action = 'PAYMENT_TRANSFER_PART_SAVED'", [P, t.id]), 3);
});

test("D16e a found supplier payment missing their account is held and NOT corrected before the comparison", { skip: !enabled }, async () => {
  const token = randomUUID();
  await assert.rejects(core.runTransfer(pool, user, token, start(), deps((step, n) => { if (step === "after-part-made" && n === 1) throw new Error("connection lost"); })));
  const t = await core.readTransfer(pool, P, { opKey: ops.formKey(token) });
  await pool.query("UPDATE acct_purchase_payments SET paid_to_bank_account_id = NULL WHERE legal_business_id = ? AND transfer_no = ?", [P, t.transferNo]);
  const r = await core.finishTransfer(pool, user, t.id, deps());
  assert.equal(r.transfer.parts[0].status, "NEEDS_CHECK"); assert.match(r.transfer.parts[0].lastError, /their account is missing/);
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_purchase_payments WHERE legal_business_id = ? AND transfer_no = ? AND paid_to_bank_account_id IS NULL", [P, t.transferNo]) > 0, true, "left as it was found");
  // Investor payments: the date is compared too.
  const { verifyFundingPayment } = await import("../src/lib/payment-verify.ts");
  const no = r.transfer.parts[1].recordNo;
  await pool.query("UPDATE acct_funding_transactions SET transaction_date = '2026-12-09' WHERE legal_business_id = ? AND transaction_no = ?", [P, no]);
  const v = await verifyFundingPayment(pool, P, no, { agreementId: AG1, kind: "PRINCIPAL_REPAID", amountPaise: 50_000n, bankId: BANK, paidTo: THEIRS, transferNo: t.transferNo, date: "2026-12-10", method: "BANK_TRANSFER", reference: t.head.reference, treatment: null });
  assert.equal(v.ok, false); assert.match(v.reason, /another date/);
});

test("D16e a transfer with a part needing checking cannot be closed; the owner marks it checked with a reason, kept in the history", { skip: !enabled }, async () => {
  const r = await core.runTransfer(pool, user, randomUUID(), start(), deps());
  const id = r.transfer.id;
  // Part 3 found to differ (state as left by a mismatching payment).
  await pool.query("UPDATE acct_payment_transfer_parts SET status = 'NEEDS_CHECK', last_error = 'amount differs' WHERE legal_business_id = ? AND transfer_id = ? AND part_no = 3", [P, id]);
  await pool.query("UPDATE acct_payment_transfers SET status = 'PARTLY_SAVED' WHERE id = ?", [id]);
  const c = await core.closeTransfer(pool, user, id, "close it");
  assert.equal(c.outcome, "refused"); assert.match(c.message, /needs checking/);
  assert.equal((await core.partsNeedingCheck(pool, P)).some((w) => w.transferId === id && w.partNo === 3), true, "listed");
  assert.equal((await core.resolvePart(pool, user, id, 3, "ok", "PAID")).outcome, "refused", "a reason is required");
  // Updated 17 Dec 2026 (review D17): the owner says what he found; the payment stands, so "made" is recorded.
  const done = await core.resolvePart(pool, user, id, 3, "Bank statement shows 200.00; draft corrected on its screen.", "PAID");
  assert.equal(done.transfer.parts[2].status, "CHECKED_PAID");
  assert.equal(done.transfer.status, "SAVED");
  assert.equal((await core.partsNeedingCheck(pool, P)).some((w) => w.transferId === id), false);
  const [h] = await pool.query("SELECT details_json FROM acct_audit_events WHERE legal_business_id = ? AND subject_id = ? AND action = 'PAYMENT_TRANSFER_PART_CHECKED_PAID'", [P, id]);
  assert.equal(h.length, 1); assert.match(JSON.stringify(h[0].details_json), /Bank statement shows/);
  assert.equal((await core.resolvePart(pool, user, id, 3, "again, should be refused", "PAID")).outcome, "refused", "only once");
});

// ---------- Review D17 (17 Dec 2026), Author: Ravi Shanker Vidapalapati ----------
// Every step of these tests writes what happened (attempt ids, references, statuses, rows) to the test log, so an
// intermittent failure can be read afterwards (owner's instruction of 17 Dec 2026).
async function partTrail(id) {
  const [rows] = await pool.query("SELECT part_no, status, record_no, making_attempt, last_error, attempts FROM acct_payment_transfer_parts WHERE legal_business_id = ? AND transfer_id = ? ORDER BY part_no", [P, id]);
  const [hist] = await pool.query("SELECT action, DATE_FORMAT(occurred_at, '%H:%i:%s') AS t, details_json FROM acct_audit_events WHERE legal_business_id = ? AND subject_type = 'PAYMENT_TRANSFER' AND subject_id = ? ORDER BY id", [P, id]);
  return { parts: rows, history: hist.map((h) => `${h.t} ${h.action} ${JSON.stringify(h.details_json)}`) };
}

test("D17 the older try saved its payment and stopped before marking the part: the newer try finds it and never marks it failed", { skip: !enabled }, async () => {
  // Part 2 (capital back). The newer try's own payment call fails before it reaches the reference (here: the database
  // connection drops), as in the reviewer's reproduction. Before this fix the part was marked FAILED, although the
  // older try's payment had been committed; now the reference is read first and the payment is found and compared.
  const g = gate(); const reached = gate();
  const token = randomUUID();
  const older = core.runTransfer(pool, user, token, start(), deps(async (step, n) => {
    if (step === "after-part-made" && n === 2) { reached.open(); await g.wait(); } // payment committed, part not marked
  }));
  await reached.wait();
  const t = await core.readTransfer(pool, P, { opKey: ops.formKey(token) });
  const funding = () => count("SELECT COUNT(*) AS n FROM acct_funding_transactions WHERE legal_business_id = ? AND transfer_no = ? AND transaction_type = 'PRINCIPAL_REPAID'", [P, t.transferNo]);
  assert.equal(await funding(), 1, "the older try's payment is committed");
  const dropped = { supplier: async () => ({ ok: false, reason: "connection lost" }), investor: async () => ({ ok: false, reason: "connection lost" }) };
  const newer = await core.finishTransfer(pool, user, t.id, dropped);
  const trail = await partTrail(t.id);
  console.log("trail after newer:", JSON.stringify(trail));
  assert.equal(newer.transfer.parts[1].status, "SAVED", JSON.stringify(trail));
  g.open();
  await older;
  const end = await partTrail(t.id);
  console.log("trail at end:", JSON.stringify(end));
  assert.equal(end.parts[1].status, "SAVED");
  assert.equal(await funding(), 1, "made once");
  assert.equal(end.history.filter((h) => / PAYMENT_TRANSFER_PART_FAILED /.test(h) && /\\"part\\":2/.test(h)).length, 0, "part 2 never recorded as failed");
  // Part 3 was genuinely not made by the newer try (its call failed and nothing is under its reference): FAILED is
  // right there, and the older try then made it once.
  assert.equal(end.parts[2].status, "SAVED");
});

test("D17 Close finds a payment that was cancelled after an interruption: the part needs checking and the transfer stays OPEN", { skip: !enabled }, async () => {
  const token = randomUUID();
  await assert.rejects(core.runTransfer(pool, user, token, start(), deps((step, n) => { if (step === "after-part-made" && n === 1) throw new Error("connection lost"); })));
  const t = await core.readTransfer(pool, P, { opKey: ops.formKey(token) });
  await pool.query("UPDATE acct_purchase_payments SET status = 'VOID' WHERE legal_business_id = ? AND transfer_no = ?", [P, t.transferNo]);
  await pool.query("UPDATE acct_payment_transfer_parts SET making_since = NOW() - INTERVAL 10 MINUTE WHERE legal_business_id = ? AND transfer_id = ? AND status = 'MAKING'", [P, t.id]); // the stopped try is old
  const c = await core.closeTransfer(pool, user, t.id, "stop it");
  console.log("close:", c.message, JSON.stringify(await partTrail(t.id)));
  assert.equal(c.outcome, "refused"); assert.match(c.message, /was NOT closed/);
  const after = await core.readTransfer(pool, P, { id: t.id });
  assert.notEqual(after.status, "CLOSED");
  assert.equal(after.parts[0].status, "NEEDS_CHECK");
  assert.ok(after.parts.slice(1).every((p) => p.status !== "CANCELLED"), "nothing cancelled");
  // "Made" is refused: the payment is cancelled in the books. "No money went out" is recorded and never counted as paid.
  const paid = await core.resolvePart(pool, user, t.id, 1, "Looked at the bank: the draft was cancelled.", "PAID");
  assert.equal(paid.outcome, "refused"); assert.match(paid.message, /cancelled in the books/);
  const notPaid = await core.resolvePart(pool, user, t.id, 1, "Looked at the bank: no money went out; draft cancelled.", "NOT_PAID");
  assert.equal(notPaid.transfer.parts[0].status, "CHECKED_NOT_PAID");
  assert.match(notPaid.message, /no money went out/); assert.doesNotMatch(notPaid.message.split(".")[0], /saved/);
  assert.notEqual(notPaid.transfer.status, "SAVED", "an unpaid part never makes the transfer saved");
  // Now it can be closed; the unpaid part stays recorded as not paid.
  const c2 = await core.closeTransfer(pool, user, t.id, "nothing more to pay");
  assert.equal(c2.outcome, "done");
  assert.equal(c2.transfer.parts[0].status, "CHECKED_NOT_PAID");
});

test("D17 'No money went out' is refused while the payment still stands in the books", { skip: !enabled }, async () => {
  const r = await core.runTransfer(pool, user, randomUUID(), start(), deps());
  await pool.query("UPDATE acct_payment_transfer_parts SET status = 'NEEDS_CHECK', last_error = 'amount differs' WHERE legal_business_id = ? AND transfer_id = ? AND part_no = 2", [P, r.transfer.id]);
  const x = await core.resolvePart(pool, user, r.transfer.id, 2, "I think no money went out here.", "NOT_PAID");
  assert.equal(x.outcome, "refused"); assert.match(x.message, /still stands in the books/);
  assert.equal((await core.readTransfer(pool, P, { id: r.transfer.id })).parts[1].status, "NEEDS_CHECK");
});

// ---------- Review D18 (17 Dec 2026), Author: Ravi Shanker Vidapalapati ----------
test("D18 'Payment was made' repeats the full check: a payment with one of two bill rows cancelled is not confirmed", { skip: !enabled }, async () => {
  const r = await core.runTransfer(pool, user, randomUUID(), start(), deps());
  const t = r.transfer;
  // The supplier part paid several bills (one row each); cancel one row only.
  const [rows] = await pool.query("SELECT id, ROUND(amount*100) AS p FROM acct_purchase_payments WHERE legal_business_id = ? AND transfer_no = ? ORDER BY id", [P, t.transferNo]);
  assert.equal(rows.length, 1);
  // Model a payment of two bill rows (₹700 = ₹400 + ₹300): split the row, then cancel the ₹400 row.
  const [cols] = await pool.query("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'acct_purchase_payments' AND COLUMN_NAME NOT IN ('id', 'payment_no', 'amount')");
  const c = String(cols[0].c);
  const total = Number(rows[0].p), part = Math.round(total * 4 / 7);
  await pool.query(`INSERT INTO acct_purchase_payments (${c}, payment_no, amount) SELECT ${c}, CONCAT(payment_no, 'B'), ? FROM acct_purchase_payments WHERE id = ?`, [(total - part) / 100, rows[0].id]);
  await pool.query("UPDATE acct_purchase_payments SET amount = ?, status = 'VOID' WHERE id = ?", [part / 100, rows[0].id]);
  await pool.query("UPDATE acct_payment_transfer_parts SET status = 'NEEDS_CHECK', last_error = 'part of it cancelled' WHERE legal_business_id = ? AND transfer_id = ? AND part_no = 1", [P, t.id]);
  await pool.query("UPDATE acct_payment_transfers SET status = 'PARTLY_SAVED' WHERE id = ?", [t.id]);
  const x = await core.resolvePart(pool, user, t.id, 1, "Bank shows the payment went out.", "PAID");
  console.log("resolve:", x.message);
  assert.equal(x.outcome, "refused");
  assert.match(x.message, /partly cancelled: .* expected, .* still active, .* to reconcile/);
  const after = await core.readTransfer(pool, P, { id: t.id });
  assert.equal(after.parts[0].status, "NEEDS_CHECK"); assert.notEqual(after.status, "SAVED");
});

test("D18 an older CHECKED part is reported as 'previously checked, outcome not recorded', never as not paid", { skip: !enabled }, async () => {
  const r = await core.runTransfer(pool, user, randomUUID(), start(), deps());
  await pool.query("UPDATE acct_payment_transfer_parts SET status = 'CHECKED' WHERE legal_business_id = ? AND transfer_id = ? AND part_no = 3", [P, r.transfer.id]);
  const s = await core.finishTransfer(pool, user, r.transfer.id, deps());
  assert.match(s.message, /Previously checked, payment outcome not recorded: profit/);
  assert.doesNotMatch(s.message, /NOT PAID/);
});
