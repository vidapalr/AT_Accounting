// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.70 "one-time reference on every money form", part 1): Owner money, cash deposits
// and later expense instalments on a real database, through the real save routines. Regression for the original
// failure: a double click or a resent form saved the same money twice. Covers: the same form twice, many at once,
// no reference, two real identical entries, interruption before the commit (refused, then retried with the same
// form), loss of the commit confirmation (resent after it was saved), the saved record changed or cancelled before
// the resend, and Save against Cancel at the same moment.
// Runs only on a database whose name ends in _test (135 applied); a fresh company each run.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const P = 970000 + Math.floor(Math.random() * 4000) * 2;
const BANK = P, CASH = P, EXP = P, BANK2 = P + 1;
let pool, owner, dep, exp, ops;
const user = { id: 1, legal_business_id: P };
const count = async (sql, args = [P]) => Number((await pool.query(sql, args))[0][0].n);
const key = () => ops.formKey(randomUUID());

const ownerIn = (x = {}) => ({ direction: "IN", amount: 500_000n, date: "2026-12-10", note: "", reference: "", kind: "BANK", accountId: BANK, how: "BANK_TRANSFER",
  place: { divisionId: null, branchId: null }, separate: false, ownerAccountId: null, opKey: key(), ...x });
const deposit = (x = {}) => ({ accountId: CASH, bankId: BANK, date: "2026-12-12", amount: 100_000n, reference: "", note: "", opKey: key(), ...x });
const instalment = (x = {}) => ({ expenseId: EXP, source: "BUSINESS_BANK", method: "BANK_TRANSFER", date: "2026-12-12", amount: 300_000n, accountKind: "BANK", accountId: BANK,
  partyId: 0, reference: "", ownerAccountId: null, cashNotes: "", opKey: key(), ...x });

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 10, supportBigNumbers: true, bigNumberStrings: true });
  owner = await import("../src/lib/owner-money-save.ts");
  dep = await import("../src/lib/cash-deposit-save.ts");
  exp = await import("../src/lib/expense-payment-save.ts");
  ops = await import("../src/lib/operation-keys.ts");
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [P, `Money forms ${P}`]);
  for (const [id, fp] of [[BANK, `fp-a-${P}`], [BANK2, `fp-b-${P}`]]) {
    await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
          account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, can_send)
       VALUES (?, ?, 'BUSINESS', 'Ours', 'Us', 'Bank', 'TEST0000001', 'CURRENT', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE', 1)`, [id, P, fp]);
  }
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status)
                    VALUES (?, ?, ?, 'Counter', 'SHOP_CASH', 'Staff', 1, 1, 'ACTIVE')`, [CASH, P, `C${P}`]);
  // The drawer was counted at ₹2,500 on 11 Dec, so it should hold ₹2,500 on the 12th (nothing else moves).
  await pool.query(`INSERT INTO acct_cash_closings (legal_business_id, cash_account_id, closing_date, opening_amount, cash_in, cash_out, expected_amount, counted_amount, difference, closed_at, closed_by)
                    VALUES (?, ?, '2026-12-11', 0, 2500.00, 0, 2500.00, 2500.00, 0, '2026-12-11 21:00:00', 1)`, [P, CASH]);
  await pool.query(`INSERT INTO acct_expenses (id, legal_business_id, expense_no, expense_date, category, description, amount, created_by, status)
                    VALUES (?, ?, ?, '2026-12-01', 'RENT', 'Rent', 6000.00, 1, 'CONFIRMED')`, [EXP, P, `E${P}`]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) { await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

const ownerRows = () => count("SELECT COUNT(*) AS n FROM acct_owner_money WHERE legal_business_id = ?");
const depositRows = () => count("SELECT COUNT(*) AS n FROM acct_cash_deposits WHERE legal_business_id = ?");
const paidRows = () => count("SELECT COUNT(*) AS n FROM acct_expense_payments WHERE legal_business_id = ? AND status = 'RECORDED'");

// ---------- Owner money ----------
test("owner money: the same form twice is saved once; the resend reads the entry back", { skip: !enabled }, async () => {
  const n0 = await ownerRows();
  const f = ownerIn();
  const a = await owner.saveOwnerMoneyCore(pool, user, f);
  assert.equal(a.outcome, "saved");
  // Loss of commit confirmation: the screen never heard back, the form is sent again.
  const b = await owner.saveOwnerMoneyCore(pool, user, f);
  assert.deepEqual(b, { outcome: "already", no: a.no });
  assert.equal(await ownerRows(), n0 + 1);
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_audit_events WHERE legal_business_id = ? AND action = 'OWNER_MONEY_RECORDED' AND subject_id = ?", [P, a.id]), 1);
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ? AND record_type = 'OWNER_MONEY' AND record_id = ?", [P, f.opKey, a.id]), 1);
});

test("owner money: no reference saves nothing", { skip: !enabled }, async () => {
  const n0 = await ownerRows();
  const r = await owner.saveOwnerMoneyCore(pool, user, ownerIn({ opKey: null }));
  assert.equal(r.outcome, "refused"); assert.equal(r.message, ops.REOPEN_FORM);
  assert.equal(await ownerRows(), n0);
});

test("owner money: ten sends of one form at once make one entry; two real identical entries both save", { skip: !enabled }, async () => {
  const n0 = await ownerRows();
  const f = ownerIn({ amount: 123_400n });
  const all = await Promise.all(Array.from({ length: 10 }, () => owner.saveOwnerMoneyCore(pool, user, f)));
  assert.equal(all.filter((r) => r.outcome === "saved").length, 1);
  assert.equal(all.filter((r) => r.outcome === "already").length, 9);
  await owner.saveOwnerMoneyCore(pool, user, ownerIn({ amount: 123_400n })); // a second, separately opened form
  assert.equal(await ownerRows(), n0 + 2);
});

test("owner money: refused before the commit, then the same form corrected saves once", { skip: !enabled }, async () => {
  const n0 = await ownerRows();
  const f = ownerIn({ accountId: 999999 });
  assert.equal((await owner.saveOwnerMoneyCore(pool, user, f)).outcome, "refused");
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [P, f.opKey]), 0, "the reference is not used up by a refused try");
  assert.equal((await owner.saveOwnerMoneyCore(pool, user, { ...f, accountId: BANK })).outcome, "saved");
  assert.equal(await ownerRows(), n0 + 1);
});

test("owner money: the entry changed after it was saved -> the resend is 'needs checking', nothing saved again", { skip: !enabled }, async () => {
  const f = ownerIn({ amount: 700_000n });
  const a = await owner.saveOwnerMoneyCore(pool, user, f);
  await pool.query("UPDATE acct_owner_money SET amount = 6999.00 WHERE id = ?", [a.id]);
  const n0 = await ownerRows();
  const b = await owner.saveOwnerMoneyCore(pool, user, f);
  assert.equal(b.outcome, "needs-check"); assert.match(b.reason, /amount different \(saved 6999\.00, form 7000\.00\)/);
  // A resend with different details under the same reference is also not "already saved".
  const c = await owner.saveOwnerMoneyCore(pool, user, { ...ownerIn({ amount: 6_999_00n }), opKey: f.opKey, accountId: BANK2 });
  assert.equal(c.outcome, "needs-check"); assert.match(c.reason, /bank/);
  assert.equal(await ownerRows(), n0);
});

// ---------- Cash deposits ----------
test("cash deposit: the same form twice is one deposit; ten at once is one deposit", { skip: !enabled }, async () => {
  const n0 = await depositRows();
  const f = deposit({ amount: 10_000n });
  const a = await dep.saveCashDepositCore(pool, user, f);
  assert.equal(a.outcome, "saved");
  assert.deepEqual(await dep.saveCashDepositCore(pool, user, f), { outcome: "already", no: a.no });
  const g = deposit({ amount: 10_000n });
  const all = await Promise.all(Array.from({ length: 10 }, () => dep.saveCashDepositCore(pool, user, g)));
  assert.equal(all.filter((r) => r.outcome === "saved").length, 1);
  assert.equal(await depositRows(), n0 + 2);
});

test("cash deposit: two different deposits at once cannot take more cash than the drawer holds", { skip: !enabled }, async () => {
  const held = await count("SELECT ROUND(2500 * 100 - COALESCE(SUM(amount) * 100, 0)) AS n FROM acct_cash_deposits WHERE legal_business_id = ? AND status = 'ACTIVE'");
  const half = BigInt(Math.floor(held / 2) + 100); // each fits alone, both together do not
  const r = await Promise.all([dep.saveCashDepositCore(pool, user, deposit({ amount: half })), dep.saveCashDepositCore(pool, user, deposit({ amount: half }))]);
  assert.deepEqual(r.map((x) => x.outcome).sort(), ["refused", "saved"]);
  assert.match(r.find((x) => x.outcome === "refused").message, /should hold only/);
});

test("cash deposit: Save against Cancel at the same moment never makes a second deposit", { skip: !enabled }, async () => {
  const f = deposit({ amount: 1_000n });
  const a = await dep.saveCashDepositCore(pool, user, f);
  assert.equal(a.outcome, "saved");
  const n0 = await depositRows();
  const [resend, cancel] = await Promise.all([dep.saveCashDepositCore(pool, user, f), dep.cancelCashDepositCore(pool, user, a.id, "entered by mistake")]);
  assert.equal(cancel.err, "", cancel.err);
  assert.ok(["already", "needs-check"].includes(resend.outcome), resend.outcome);
  assert.equal(await depositRows(), n0);
  // Afterwards the resend always says the deposit was cancelled, never "saved" or "already".
  const later = await dep.saveCashDepositCore(pool, user, f);
  assert.equal(later.outcome, "needs-check"); assert.match(later.reason, /cancelled/);
  // Cancel twice: the second is refused, nothing reversed twice.
  assert.match((await dep.cancelCashDepositCore(pool, user, a.id, "again")).err, /already cancelled/);
});

test("cash deposit: no reference saves nothing", { skip: !enabled }, async () => {
  const n0 = await depositRows();
  assert.equal((await dep.saveCashDepositCore(pool, user, deposit({ opKey: null }))).outcome, "refused");
  assert.equal(await depositRows(), n0);
});

// ---------- Later expense instalments ----------
test("expense instalment: the same form twice is paid once, with a history line", { skip: !enabled }, async () => {
  const n0 = await paidRows();
  const f = instalment({ amount: 100_000n });
  assert.deepEqual(await exp.saveExpensePaymentCore(pool, user, f), { result: "recorded" });
  assert.deepEqual(await exp.saveExpensePaymentCore(pool, user, f), { result: "already" });
  assert.equal(await paidRows(), n0 + 1);
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_audit_events WHERE legal_business_id = ? AND action = 'EXPENSE_PAYMENT_RECORDED'"), n0 + 1);
});

test("expense instalment: ten sends at once pay once; two real instalments of the same amount both pay", { skip: !enabled }, async () => {
  const n0 = await paidRows();
  const f = instalment({ amount: 50_000n });
  const all = await Promise.all(Array.from({ length: 10 }, () => exp.saveExpensePaymentCore(pool, user, f)));
  assert.equal(all.filter((r) => r.result === "recorded").length, 1);
  assert.equal(all.filter((r) => r.result === "already").length, 9);
  assert.equal((await exp.saveExpensePaymentCore(pool, user, instalment({ amount: 50_000n }))).result, "recorded");
  assert.equal(await paidRows(), n0 + 2);
});

test("expense instalment: voided after saving -> the resend is 'needs checking'; never more than pending", { skip: !enabled }, async () => {
  const f = instalment({ amount: 10_000n });
  await exp.saveExpensePaymentCore(pool, user, f);
  await pool.query("UPDATE acct_expense_payments SET status = 'VOID' WHERE legal_business_id = ? AND id = (SELECT record_id FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?)", [P, P, f.opKey]);
  const n0 = await paidRows();
  const r = await exp.saveExpensePaymentCore(pool, user, f);
  assert.equal(r.result, "needs-check"); assert.match(r.why, /cancelled/);
  assert.equal(await paidRows(), n0);
  assert.equal((await exp.saveExpensePaymentCore(pool, user, instalment({ amount: 100_000_000n }))).result, "exceeds-balance");
  assert.equal((await exp.saveExpensePaymentCore(pool, user, instalment({ opKey: null }))).result, "reopen");
  assert.equal(await paidRows(), n0);
});

// ---------- Review D16e (16 Dec 2026), Author: Ravi Shanker Vidapalapati ----------
// A pool whose connections lose the commit reply. "after": the database commits, the reply is lost. "before": the
// commit fails and nothing is committed. "dark": as "after", and the lookup cannot get a connection either.
function lossy(mode) {
  let calls = 0;
  return {
    async getConnection() {
      calls += 1;
      if (mode === "dark" && calls > 1) throw Object.assign(new Error("database unreachable"), { code: "ECONNREFUSED" });
      const c = await pool.getConnection();
      return new Proxy(c, { get(t, k) {
        if (k === "commit") return async () => { if (mode !== "before") await t.commit(); throw Object.assign(new Error("Connection lost: The server closed the connection."), { code: "PROTOCOL_CONNECTION_LOST" }); };
        const v = t[k]; return typeof v === "function" ? v.bind(t) : v;
      } });
    },
  };
}

test("D16e lost reply: committed but the reply lost -> 'saved' (read back), never 'nothing was changed'", { skip: !enabled }, async () => {
  const o0 = await ownerRows(), d0 = await depositRows(), p0 = await paidRows();
  const of = ownerIn({ amount: 4_400n });
  const r1 = await owner.saveOwnerMoneyCore(lossy("after"), user, of);
  assert.equal(r1.outcome, "saved", JSON.stringify(r1));
  const df = deposit({ amount: 500n });
  const r2 = await dep.saveCashDepositCore(lossy("after"), user, df);
  assert.equal(r2.outcome, "already", JSON.stringify(r2)); // shown as "Already saved as DEP-…"
  const ef = instalment({ amount: 1_000n });
  assert.deepEqual(await exp.saveExpensePaymentCore(lossy("after"), user, ef), { result: "recorded" });
  assert.deepEqual([await ownerRows(), await depositRows(), await paidRows()], [o0 + 1, d0 + 1, p0 + 1]);
  // The same forms sent again afterwards: still once.
  assert.equal((await owner.saveOwnerMoneyCore(pool, user, of)).outcome, "already");
  assert.equal((await exp.saveExpensePaymentCore(pool, user, ef)).result, "already");
});

test("D16e lost reply: the commit failed -> 'not saved' only after checking; the same form then saves once", { skip: !enabled }, async () => {
  const o0 = await ownerRows();
  const of = ownerIn({ amount: 4_500n });
  const r = await owner.saveOwnerMoneyCore(lossy("before"), user, of);
  assert.equal(r.outcome, "refused"); assert.match(r.message, /not saved \(checked after the error\)/);
  assert.equal(await ownerRows(), o0);
  assert.equal((await owner.saveOwnerMoneyCore(pool, user, of)).outcome, "saved");
  assert.equal((await exp.saveExpensePaymentCore(lossy("before"), user, instalment({ amount: 1_100n }))).result, "not-saved");
  assert.equal((await dep.saveCashDepositCore(lossy("before"), user, deposit({ amount: 600n }))).outcome, "refused");
});

test("D16e lost reply: the lookup cannot reach the database -> 'waiting to be confirmed'", { skip: !enabled }, async () => {
  const r = await owner.saveOwnerMoneyCore(lossy("dark"), user, ownerIn({ amount: 4_600n }));
  assert.equal(r.outcome, "unknown"); assert.match(r.message, /Do NOT enter it again/);
  assert.equal((await dep.saveCashDepositCore(lossy("dark"), user, deposit({ amount: 700n }))).outcome, "unknown");
  assert.equal((await exp.saveExpensePaymentCore(lossy("dark"), user, instalment({ amount: 1_200n }))).result, "unknown");
});

test("D16e lost reply: the lookup waits for a save still running, then answers", { skip: !enabled }, async () => {
  const { findAfterError } = await import("../src/lib/commit-recovery.ts");
  const k = key();
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    await c.execute("INSERT INTO acct_operation_keys (legal_business_id, op_key, created_by, record_type, record_id, record_no) VALUES (?, ?, 1, 'OWNER_MONEY', 1, 'X')", [P, k]);
    const look = findAfterError(pool, P, k);
    await new Promise((r) => setTimeout(r, 700));
    await c.commit();
    assert.equal((await look).state, "saved");
    const k2 = key();
    await c.beginTransaction();
    await c.execute("INSERT INTO acct_operation_keys (legal_business_id, op_key, created_by) VALUES (?, ?, 1)", [P, k2]);
    const look2 = findAfterError(pool, P, k2);
    await new Promise((r) => setTimeout(r, 700));
    await c.rollback();
    assert.equal((await look2).state, "not-saved");
  } finally { c.release(); }
});

test("D16e every financial field is compared on a repeat (reference, owner account, division, record type)", { skip: !enabled }, async () => {
  const f = ownerIn({ amount: 4_700n, reference: "UTR-1" });
  const a = await owner.saveOwnerMoneyCore(pool, user, f);
  assert.equal((await owner.saveOwnerMoneyCore(pool, user, { ...f, reference: "UTR-2" })).outcome, "needs-check");
  await pool.query("UPDATE acct_owner_money SET reference = 'UTR-1' WHERE id = ?", [a.id]);
  await pool.query("UPDATE acct_owner_money SET division_id = 999 WHERE id = ?", [a.id]);
  const d = await owner.saveOwnerMoneyCore(pool, user, f);
  assert.equal(d.outcome, "needs-check"); assert.match(d.reason, /division/);
  await pool.query("UPDATE acct_owner_money SET division_id = NULL WHERE id = ?", [a.id]);
  assert.equal((await owner.saveOwnerMoneyCore(pool, user, f)).outcome, "already");
  await pool.query("UPDATE acct_operation_keys SET record_type = 'CASH_DEPOSIT' WHERE legal_business_id = ? AND op_key = ?", [P, f.opKey]);
  const t = await owner.saveOwnerMoneyCore(pool, user, f);
  assert.equal(t.outcome, "needs-check"); assert.match(t.reason, /CASH_DEPOSIT record/);
  // Deposit: the bank reference; expense: the payment reference.
  const g = deposit({ amount: 800n, reference: "SLIP-9" });
  await dep.saveCashDepositCore(pool, user, g);
  assert.equal((await dep.saveCashDepositCore(pool, user, { ...g, reference: "SLIP-8" })).outcome, "needs-check");
  const e = instalment({ amount: 1_300n, reference: "CHQ-1" });
  await exp.saveExpensePaymentCore(pool, user, e);
  const r = await exp.saveExpensePaymentCore(pool, user, { ...e, reference: "" });
  assert.equal(r.result, "needs-check"); assert.match(r.why, /reference one side is empty/);
});

test("D16e nothing defaults: a missing direction, or a bank source paid in cash, is refused", { skip: !enabled }, async () => {
  const n0 = await ownerRows(), p0 = await paidRows();
  for (const direction of ["", undefined, "in", "SIDEWAYS"]) {
    const r = await owner.saveOwnerMoneyCore(pool, user, ownerIn({ direction }));
    assert.equal(r.outcome, "refused", String(direction)); assert.match(r.message, /put in or taken out/);
  }
  assert.equal((await exp.saveExpensePaymentCore(pool, user, instalment({ method: "CASH" }))).result, "invalid-method");
  assert.equal((await exp.saveExpensePaymentCore(pool, user, instalment({ source: "BUSINESS_CASH", method: "UPI", accountKind: "CASH" }))).result, "invalid-method");
  assert.equal((await exp.saveExpensePaymentCore(pool, user, instalment({ source: "SOMEWHERE" }))).result, "invalid-method");
  assert.deepEqual([await ownerRows(), await paidRows()], [n0, p0]);
});
