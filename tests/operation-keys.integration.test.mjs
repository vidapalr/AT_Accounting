// Author: Ravi Shanker Vidapalapati
// Created (14 Dec 2026, tracker 1.59, review D4 "regression test quality"): database-level tests of the one-time
// references (migration 135) and of sending for approval, on a real MySQL/MariaDB test database.
// Runs only when DB_DATABASE ends with "_test"; writes, then deletes, its own rows under business 900005.
//
//   DB_HOST=127.0.0.1 DB_PORT=3306 DB_USERNAME=root DB_PASSWORD=... DB_DATABASE=acct_ci_test \
//   NODE_PATH=tests/stubs node --import tsx --test tests/operation-keys.integration.test.mjs

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const BIZ = 900005;
const BIZ2 = 900006; // a second company, for "same reference in two companies"
let pool, ops, sendForApproval, spendingRoute, sar;

async function cleanup() {
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const b of [BIZ, BIZ2]) {
    for (const t of ["acct_operation_keys", "acct_approval_requests", "acct_staff_requests", "acct_employees"]) {
      await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [b]);
    }
    await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [b]);
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE,
    connectionLimit: 6,
  });
  ops = await import("../src/lib/operation-keys.ts");
  ({ sendForApproval } = await import("../src/lib/approval-request-create.ts"));
  ({ spendingRoute } = await import("../src/lib/ai/spending-route.ts"));
  sar = await import("../src/lib/staff-advance-request.ts");
  await cleanup();
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, 'Operation keys test'), (?, 'Second company')", [BIZ, BIZ2]);
  await pool.query("INSERT INTO acct_employees (id, legal_business_id, full_name, monthly_salary, created_by) VALUES (900501, ?, 'Test person', 15000, 1)", [BIZ]);
});

after(async () => {
  if (!enabled) return;
  await cleanup();
  await pool.end();
  (await import("../src/lib/db.ts")).db.end?.();
});

const inTx = async (work) => {
  const c = await pool.getConnection();
  try { await c.beginTransaction(); const r = await work(c); await c.commit(); return r; }
  catch (e) { await c.rollback(); throw e; } finally { c.release(); }
};

test("a reference saves once; the second try gets the first record", { skip: !enabled }, async () => {
  const key = ops.approvalKey(4242);
  const first = await inTx(async (c) => {
    const used = await ops.claimOperation(c, BIZ, key, 1);
    await ops.recordOperation(c, BIZ, key, { type: "EXPENSE", id: 77, no: "EXP-0077", link: "/accounting/expenses" });
    return used;
  });
  assert.equal(first, null);
  const second = await inTx((c) => ops.claimOperation(c, BIZ, key, 1));
  assert.deepEqual(second, { recordType: "EXPENSE", recordId: 77, recordNo: "EXP-0077", link: "/accounting/expenses" });
});

test("a save that rolls back frees its reference (nothing was made)", { skip: !enabled }, async () => {
  const key = ops.aiDraftKey(5151);
  await assert.rejects(inTx(async (c) => { await ops.claimOperation(c, BIZ, key, 1); throw new Error("save failed"); }));
  assert.equal(await inTx((c) => ops.claimOperation(c, BIZ, key, 1)), null);
});

test("two tries at the same moment: the second waits and then sees the first", { skip: !enabled }, async () => {
  const key = ops.aiDraftRequestKey(6161);
  const a = await pool.getConnection(), b = await pool.getConnection();
  try {
    await a.beginTransaction(); await b.beginTransaction();
    assert.equal(await ops.claimOperation(a, BIZ, key, 1), null);
    const bTry = ops.claimOperation(b, BIZ, key, 2); // blocks on a's row
    await new Promise((r) => setTimeout(r, 300));
    await ops.recordOperation(a, BIZ, key, { type: "APPROVAL_REQUEST", id: 9, link: "/accounting/approvals" });
    await a.commit();
    const seen = await bTry;
    await b.rollback();
    assert.equal(seen?.recordId, 9);
  } finally { a.release(); b.release(); }
});

test("sending the same form for approval twice makes one request", { skip: !enabled }, async () => {
  const user = { id: 1, legal_business_id: BIZ, role: "CASHIER" };
  const token = randomUUID();
  const req = { kind: "SHOP_SPENDING", amountPaise: 700000n, summary: "Test", payload: { amount: "7000" }, formToken: token };
  assert.equal(await sendForApproval(user, req), "sent");
  assert.equal(await sendForApproval(user, req), "already");
  assert.equal(await sendForApproval(user, { ...req, formToken: randomUUID() }), "sent"); // a new form is a new request
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM acct_approval_requests WHERE legal_business_id = ?", [BIZ]);
  assert.equal(Number(n), 2);
});

test("an assistant draft's approval request is made once, apart from what the draft saves", { skip: !enabled }, async () => {
  const user = { id: 1, legal_business_id: BIZ, role: "ACCOUNTANT" };
  const req = { kind: "SHOP_SPENDING", amountPaise: 1000000n, summary: "Assistant", payload: { amount: "10000" }, opKey: ops.aiDraftRequestKey(7171) };
  assert.equal(await sendForApproval(user, req), "sent");
  assert.equal(await sendForApproval(user, req), "already"); // retry after a failure before the draft was marked done
  assert.equal(await inTx((c) => ops.claimOperation(c, BIZ, ops.aiDraftKey(7171), 1)), null); // the older request key is separate
});

// ---- Tracker 1.59 part 2 (review 3.1 and "additional tests"), Author: Ravi Shanker Vidapalapati, 14 Dec 2026 ----

test("assistant: request saved, draft interrupted, then the limit goes up: the retry keeps the request and cannot save", { skip: !enabled }, async () => {
  const user = { id: 1, legal_business_id: BIZ, role: "CASHIER" };
  const key = ops.aiDraftKey(8181);
  assert.equal(await sendForApproval(user, { kind: "SHOP_SPENDING", amountPaise: 1000000n, summary: "₹10,000", payload: {}, opKey: key }), "sent");
  // ...the draft was never marked done. Retry: the limit is now ₹15,000 (no approval needed) and the role changed.
  for (const overLimit of [false, true]) {
    const done = await ops.findOperation(pool, BIZ, [key, ops.aiDraftRequestKey(8181)]);
    assert.equal(spendingRoute(done, () => overLimit), "already-requested");
  }
  // Even if something tried to save it directly, the same reference is already the request.
  const used = await inTx((c) => ops.claimOperation(c, BIZ, key, 1));
  assert.equal(used.recordType, "APPROVAL_REQUEST");
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM acct_approval_requests WHERE legal_business_id = ? AND summary = '₹10,000'", [BIZ]);
  assert.equal(Number(n), 1);
});

test("assistant: saved directly, then the limit goes down: the retry keeps the save and sends no request", { skip: !enabled }, async () => {
  const key = ops.aiDraftKey(8282);
  await inTx(async (c) => { await ops.claimOperation(c, BIZ, key, 1); await ops.recordOperation(c, BIZ, key, { type: "EXPENSE", id: 5, no: "EXP-0005", link: "/accounting/expenses" }); });
  const done = await ops.findOperation(pool, BIZ, [key]);
  assert.equal(spendingRoute(done, () => true), "already-saved");
  assert.equal(await sendForApproval({ id: 1, legal_business_id: BIZ, role: "CASHIER" }, { kind: "SHOP_SPENDING", amountPaise: 1n, summary: "x", payload: {}, opKey: key }), "already");
});

test("the same reference in two companies is two separate things", { skip: !enabled }, async () => {
  const key = ops.approvalKey(9191);
  assert.equal(await inTx((c) => ops.claimOperation(c, BIZ, key, 1)), null);
  assert.equal(await inTx((c) => ops.claimOperation(c, BIZ2, key, 1)), null);
  assert.equal(await ops.findOperation(pool, BIZ2, [ops.approvalKey(4242)]), null); // company 1's record is not seen by company 2
});

test("database file 135 missing: no protection, the caller is told, nothing breaks", { skip: !enabled }, async () => {
  await pool.query("RENAME TABLE acct_operation_keys TO acct_operation_keys_hidden");
  try {
    let told = false;
    assert.equal(await inTx((c) => ops.claimOperation(c, BIZ, ops.approvalKey(1), 1, () => { told = true; })), null);
    assert.equal(told, true);
    assert.equal(await ops.findOperation(pool, BIZ, [ops.approvalKey(1)]), null);
  } finally {
    await pool.query("RENAME TABLE acct_operation_keys_hidden TO acct_operation_keys");
  }
});

const newRequest = async (amount) => {
  const [r] = await pool.query(
    "INSERT INTO acct_staff_requests (legal_business_id, employee_id, kind, amount, status) VALUES (?, 900501, 'ADVANCE', ?, 'APPROVED')", [BIZ, amount]);
  return r.insertId;
};

test("staff advance: two payments against one approved request at the same moment: one is given, the other refused", { skip: !enabled }, async () => {
  const rq = await newRequest(4000);
  const a = await pool.getConnection(), b = await pool.getConnection();
  try {
    await a.beginTransaction(); await b.beginTransaction();
    await sar.holdApprovedRequest(a, BIZ, rq, 900501, 400000n);
    const bTry = sar.holdApprovedRequest(b, BIZ, rq, 900501, 400000n).then(() => "held", (e) => e.message); // waits on a
    await new Promise((r) => setTimeout(r, 300));
    await sar.markRequestGiven(a, BIZ, rq, 111);
    await a.commit();
    assert.match(await bTry, /already given/);
    await b.rollback();
  } finally { a.release(); b.release(); }
  const [[r]] = await pool.query("SELECT advance_id FROM acct_staff_requests WHERE id = ?", [rq]);
  assert.equal(Number(r.advance_id), 111);
});

test("staff advance: a failure after the money step but before finishing leaves the request not given", { skip: !enabled }, async () => {
  const rq = await newRequest(2500);
  await assert.rejects(inTx(async (c) => {
    await sar.holdApprovedRequest(c, BIZ, rq, 900501, 250000n);
    await sar.markRequestGiven(c, BIZ, rq, 222);
    throw new Error("cash notes did not add up"); // e.g. the handover check fails after the advance row was written
  }));
  const [[r]] = await pool.query("SELECT advance_id FROM acct_staff_requests WHERE id = ?", [rq]);
  assert.equal(r.advance_id, null);
  await inTx((c) => sar.holdApprovedRequest(c, BIZ, rq, 900501, 250000n)); // still available to give properly
});

test("staff advance: a different amount, another person, or an unapproved request is refused", { skip: !enabled }, async () => {
  const rq = await newRequest(4000);
  await assert.rejects(inTx((c) => sar.holdApprovedRequest(c, BIZ, rq, 900501, 600000n)), /approved for ₹4,000/);
  await assert.rejects(inTx((c) => sar.holdApprovedRequest(c, BIZ, rq, 900999, 400000n)), /not an approved advance request/);
  await assert.rejects(inTx((c) => sar.holdApprovedRequest(c, BIZ2, rq, 900501, 400000n)), /not an approved advance request/);
});

// ---- Tracker 1.59 part 3 (review of 14 Dec, 16:37), Author: Ravi Shanker Vidapalapati ----

test("assistant attempts: a slow older attempt cannot overwrite a newer attempt's result", { skip: !enabled }, async () => {
  const { claimDraftAttempt, finishDraftAttempt } = await import("../src/lib/ai/draft-attempt.ts");
  const [ins] = await pool.query(
    "INSERT INTO acct_ai_drafts (legal_business_id, kind, summary, payload_json, created_by, status) VALUES (?, 'SHOP_SPENDING', 'attempt test', '{}', 1, 'WAITING')", [BIZ]);
  const id = ins.insertId;
  const first = await claimDraftAttempt(pool, BIZ, id, 1);
  assert.equal(first, 1);
  assert.equal(await claimDraftAttempt(pool, BIZ, id, 2), null, "a second press while it is being saved is refused");
  // The first attempt hangs; after 5 minutes it is put back, and a new attempt starts and finishes.
  await pool.query("UPDATE acct_ai_drafts SET status = 'FAILED' WHERE id = ?", [id]);
  const second = await claimDraftAttempt(pool, BIZ, id, 2);
  assert.equal(second, 2);
  assert.equal(await finishDraftAttempt(pool, BIZ, id, second, true, "Saved as EXP-0009", "/accounting/expenses"), true);
  // The old attempt finally finishes: it changes nothing.
  assert.equal(await finishDraftAttempt(pool, BIZ, id, first, false, "Not saved: timeout", null), false);
  const [[d]] = await pool.query("SELECT status, result_note FROM acct_ai_drafts WHERE id = ?", [id]);
  assert.deepEqual([d.status, d.result_note], ["DONE", "Saved as EXP-0009"]);
  await pool.query("DELETE FROM acct_ai_drafts WHERE id = ?", [id]);
});

test("'Post it now' after an interruption: the real posting code finds the entry made the first time", { skip: !enabled }, async () => {
  const { replayRequest } = await import("../src/lib/approval-requests.ts");
  // A person who asked, a place and a cash drawer of this company.
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_app_users (id, full_name, password_hash, status) VALUES (900551, 'Asker', 'x', 'ACTIVE') ON DUPLICATE KEY UPDATE status = 'ACTIVE'");
  await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (900551, ?, 'GROUP_OWNER')", [BIZ]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name) VALUES (900561, ?, 'TD', 'Test division')", [BIZ]);
  await pool.query(
    `INSERT INTO acct_cash_accounts (id, legal_business_id, division_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status)
     VALUES (900571, ?, 900561, 'TC', 'Test drawer', 'SHOP_CASH', 'Test', 1, 1, 'ACTIVE')`, [BIZ]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  try {
    // The first post made EXP-0042 and recorded it under the request's reference, then the app stopped.
    const requestId = 777001;
    await inTx(async (c) => {
      await ops.claimOperation(c, BIZ, ops.approvalKey(requestId), 1);
      await ops.recordOperation(c, BIZ, ops.approvalKey(requestId), { type: "EXPENSE", id: 42, no: "EXP-0042", link: "/accounting/expenses" });
    });
    const [[before]] = await pool.query("SELECT COUNT(*) AS n FROM acct_expenses WHERE legal_business_id = ?", [BIZ]);
    const payload = { kind: "TRANSPORT", note: "Auto", payee: "", amount: "7000", drawer: "900571", cash_notes: "" };
    const again = await replayRequest((await import("../src/lib/db.ts")).db, "SHOP_SPENDING", payload, 900551, "Owner", requestId);
    assert.equal(again.ok, true);
    assert.equal(again.id, 42);
    assert.match(again.note, /Already posted as EXP-0042; nothing was added twice/);
    const [[after]] = await pool.query("SELECT COUNT(*) AS n FROM acct_expenses WHERE legal_business_id = ?", [BIZ]);
    assert.equal(Number(after.n), Number(before.n), "no second expense");
  } finally {
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    await pool.query("DELETE FROM acct_cash_accounts WHERE id = 900571");
    await pool.query("DELETE FROM acct_divisions WHERE id = 900561");
    await pool.query("DELETE FROM acct_user_access WHERE user_id = 900551");
    await pool.query("DELETE FROM acct_app_users WHERE id = 900551");
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  }
});
