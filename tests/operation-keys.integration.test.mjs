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
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const BIZ = 900005;
const BIZ2 = 900006; // a second company, for "same reference in two companies"
let pool, ops, sendForApproval, spendingRoute, sar;

async function cleanup() {
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const b of [BIZ, BIZ2]) {
    for (const t of ["acct_operation_keys", "acct_approval_requests", "acct_staff_requests", "acct_employees", "acct_expense_payments", "acct_expenses", "acct_document_sequences"]) {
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

// Review D17 (17 Dec 2026), Ravi Shanker Vidapalapati: a drawer that was never counted cannot pay out (drawer check),
// so each test drawer gets a first count of ₹1,00,000 the day before.
async function firstCount(cashId) {
  const y = new Date(Date.now() + 5.5 * 3600000 - 86400000).toISOString().slice(0, 10);
  await pool.query(`INSERT INTO acct_cash_closings (legal_business_id, cash_account_id, closing_date, opening_amount, cash_in, cash_out, expected_amount, counted_amount, difference, closed_at, closed_by)
                    VALUES (?, ?, ?, 0, 100000, 0, 100000, 100000, 0, ?, 1)`, [BIZ, cashId, y, `${y} 21:00:00`]);
}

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
  // Review D16c (16 Dec 2026): answered "already saved" (it was saved directly), not "already sent".
  assert.equal(await sendForApproval({ id: 1, legal_business_id: BIZ, role: "CASHIER" }, { kind: "SHOP_SPENDING", amountPaise: 1n, summary: "x", payload: {}, opKey: key }), "already-saved");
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

// What this verifies (honest scope, review 5): the real replayRequest, given a reference that is already recorded,
// answers with that record and inserts no expense. It does NOT create the first expense or the POSTING request;
// the end-to-end test below does.
test("replay with a reference already recorded answers with that record and adds no expense (reference level)", { skip: !enabled }, async () => {
  const { replayRequest } = await import("../src/lib/approval-requests.ts");
  // A person who asked, a place and a cash drawer of this company.
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_app_users (id, full_name, password_hash, status) VALUES (900551, 'Asker', 'x', 'ACTIVE') ON DUPLICATE KEY UPDATE status = 'ACTIVE'");
  await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (900551, ?, 'GROUP_OWNER')", [BIZ]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name) VALUES (900561, ?, 'TD', 'Test division')", [BIZ]);
  await pool.query(
    `INSERT INTO acct_cash_accounts (id, legal_business_id, division_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status)
     VALUES (900571, ?, 900561, 'TC', 'Test drawer', 'SHOP_CASH', 'Test', 1, 1, 'ACTIVE')`, [BIZ]);
  await firstCount(900571);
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
    const again = await replayRequest((await import("../src/lib/db.ts")).db, "SHOP_SPENDING", payload, 900551, "Owner", requestId, { businessId: BIZ, guarded: false }); // no request row in this reference-level test
    assert.equal(again.ok, true);
    assert.equal(again.id, 42);
    assert.match(again.note, /Already posted as EXP-0042; nothing was added twice/);
    const [[after]] = await pool.query("SELECT COUNT(*) AS n FROM acct_expenses WHERE legal_business_id = ?", [BIZ]);
    assert.equal(Number(after.n), Number(before.n), "no second expense");
  } finally {
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    await pool.query("DELETE FROM acct_cash_closings WHERE cash_account_id = 900571");
    await pool.query("DELETE FROM acct_cash_accounts WHERE id = 900571");
    await pool.query("DELETE FROM acct_divisions WHERE id = 900561");
    await pool.query("DELETE FROM acct_user_access WHERE user_id = 900551");
    await pool.query("DELETE FROM acct_app_users WHERE id = 900551");
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  }
});

// ---- Tracker 1.59 part 4 (review of 14 Dec 20:10, section 5), Author: Ravi Shanker Vidapalapati ----
// End to end, on the real database and the real posting code:
//   1. an approved ₹700 shop-spending request is POSTING (attempt 1) and the first posting really creates the expense;
//   2. the app stops before the approval is marked done (the request stays POSTING);
//   3. "Post it now" (attempt 2) finds that expense, adds none, marks the request APPROVED with the expense's id and
//      writes one "posted" history line;
//   4. the slow first attempt then finishes: it writes nothing (superseded).
// Checked: exactly one expense, of ₹700, linked to the request; the request APPROVED once; one APPROVAL_POSTED line.
test("'Post it now' end to end: one real expense, the right amount, one final approval, one history line", { skip: !enabled }, async () => {
  const { replayRequest, postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  let requestId = 0;
  try {
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_app_users (id, full_name, password_hash, status) VALUES (900552, 'Asker two', 'x', 'ACTIVE') ON DUPLICATE KEY UPDATE status = 'ACTIVE'");
  await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (900552, ?, 'GROUP_OWNER')", [BIZ]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name) VALUES (900562, ?, 'TD2', 'Test division 2')", [BIZ]);
  await pool.query(
    `INSERT INTO acct_cash_accounts (id, legal_business_id, division_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status)
     VALUES (900572, ?, 900562, 'TC2', 'Test drawer 2', 'SHOP_CASH', 'Test', 2, 1, 'ACTIVE')`, [BIZ]);
  await firstCount(900572);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const payload = { kind: "TRANSPORT", note: "Auto to the bank", payee: "", amount: "700", drawer: "900572", cash_notes: "" };
  const [ins] = await pool.query(
    `INSERT INTO acct_approval_requests (legal_business_id, kind, amount, summary, payload_json, requested_by, requested_role, status, final_by, final_at, post_attempt)
     VALUES (?, 'SHOP_SPENDING', 70000, 'Auto to the bank', ?, 900552, 'CASHIER', 'POSTING', 900552, UTC_TIMESTAMP() - INTERVAL 10 MINUTE, 1)`, [BIZ, JSON.stringify(payload)]);
  requestId = ins.insertId;
  const actor = { id: 900552, legal_business_id: BIZ, full_name: "Owner" };
  const expensesOf = async () => (await pool.query("SELECT id, amount FROM acct_expenses WHERE legal_business_id = ? AND description LIKE '%Auto to the bank%'", [BIZ]))[0];
    // 1-2. The first attempt posts for real, then the app stops before the request is marked done.
    const first = await replayRequest(appDb, "SHOP_SPENDING", payload, 900552, "Owner", requestId, { businessId: BIZ, attempt: 1 });
    assert.equal(first.ok, true, first.note);
    const made = await expensesOf();
    assert.equal(made.length, 1);
    assert.equal(Number(made[0].amount), 700);
    let [[req]] = await pool.query("SELECT * FROM acct_approval_requests WHERE id = ?", [requestId]);
    assert.equal(req.status, "POSTING");
    // 3. "Post it now": a new attempt (as postAgainRequestAction does), then the real posting.
    await pool.query("UPDATE acct_approval_requests SET post_attempt = post_attempt + 1, final_at = UTC_TIMESTAMP() WHERE id = ?", [requestId]);
    [[req]] = await pool.query("SELECT * FROM acct_approval_requests WHERE id = ?", [requestId]);
    const again = await postApprovedRequest(appDb, requestId, req, actor, Number(req.post_attempt));
    assert.equal(again.outcome, "posted");
    assert.match(again.note, /Already posted/);
    // 4. The slow first attempt finishes now: it must change nothing.
    const late = await postApprovedRequest(appDb, requestId, req, actor, 1);
    assert.equal(late.outcome, "superseded");
    assert.equal(late.status, "APPROVED");
    // Checks.
    const after = await expensesOf();
    assert.equal(after.length, 1, "exactly one expense");
    assert.equal(Number(after[0].amount), 700, "the right amount");
    [[req]] = await pool.query("SELECT status, result_id, post_attempt FROM acct_approval_requests WHERE id = ?", [requestId]);
    assert.deepEqual([req.status, Number(req.result_id), Number(req.post_attempt)], ["APPROVED", Number(after[0].id), 2]);
    const [audit] = await pool.query(
      "SELECT action, JSON_EXTRACT(details_json, '$.attempt') AS attempt FROM acct_audit_events WHERE subject_type = 'APPROVAL_REQUEST' AND subject_id = ? ORDER BY id", [requestId]);
    assert.deepEqual(audit.map((a) => [a.action, Number(a.attempt)]), [["APPROVAL_POSTED", 2]], "one history line, from the attempt that owned it");
  } finally {
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    await pool.query("DELETE FROM acct_audit_events WHERE subject_type = 'APPROVAL_REQUEST' AND subject_id = ?", [requestId]);
    await pool.query("DELETE FROM acct_cash_closings WHERE cash_account_id = 900572");
    await pool.query("DELETE FROM acct_cash_accounts WHERE id = 900572");
    await pool.query("DELETE FROM acct_divisions WHERE id = 900562");
    await pool.query("DELETE FROM acct_user_access WHERE user_id = 900552");
    await pool.query("DELETE FROM acct_app_users WHERE id = 900552");
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  }
});

// ---- Tracker 1.59 part 5 (review of 14 Dec 20:47), Author: Ravi Shanker Vidapalapati ----

// The live check run on this fresh database (built from every file) must find every structure exactly; and it must
// NOT report 135 or 136 as Present when the key is not unique / the column is not as the file makes it.
test("live check: everything present on a database built from the files; a non-unique 135 key or a loose 136 column is caught", { skip: !enabled }, async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../scripts/verify-migrations.sql", import.meta.url), "utf8").split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").trim().replace(/;$/, "");
  const run = async () => Object.fromEntries((await pool.query(sql))[0].map((r) => [r.file, String(r.result)]));
  const ok = await run();
  const bad = Object.entries(ok).filter(([, r]) => /^(Missing|Partly)/.test(r));
  assert.deepEqual(bad, [], "a structure the files make was not found");
  assert.equal(ok["135_operation_keys.sql"], "Present");
  assert.equal(ok["136_approval_post_attempt.sql"], "Present");
  const k135 = "SHOW INDEX FROM acct_operation_keys WHERE Key_name = 'uq_operation_key'";
  const [[before135]] = await pool.query(k135);
  if (before135) {
    // The company foreign key needs an index starting with legal_business_id while the key is swapped.
    await pool.query("ALTER TABLE acct_operation_keys ADD INDEX tmp_test_business (legal_business_id)");
    await pool.query("ALTER TABLE acct_operation_keys DROP INDEX uq_operation_key, ADD INDEX uq_operation_key (legal_business_id, op_key)");
    try {
      assert.equal((await run())["135_operation_keys.sql"], "Partly present or different", "a non-unique key must not pass");
      await pool.query("ALTER TABLE acct_operation_keys DROP INDEX uq_operation_key, ADD UNIQUE KEY uq_operation_key (op_key, legal_business_id)");
      assert.notEqual((await run())["135_operation_keys.sql"], "Present", "a unique key on the columns in another order must not pass");
      await pool.query("ALTER TABLE acct_operation_keys DROP INDEX uq_operation_key, ADD UNIQUE KEY uq_operation_key (legal_business_id, op_key, created_by)");
      assert.notEqual((await run())["135_operation_keys.sql"], "Present", "a unique key with an extra column must not pass");
    } finally {
      await pool.query("ALTER TABLE acct_operation_keys DROP INDEX uq_operation_key, ADD UNIQUE KEY uq_operation_key (legal_business_id, op_key)");
      await pool.query("ALTER TABLE acct_operation_keys DROP INDEX tmp_test_business");
    }
  }
  await pool.query("ALTER TABLE acct_approval_requests MODIFY post_attempt INT NULL DEFAULT NULL");
  try {
    // Tracker 1.60 (review 09 P1): there but different is "Partly present or different", never "Missing".
    assert.equal((await run())["136_approval_post_attempt.sql"], "Partly present or different", "a signed, nullable column with no default must not pass, and is not Missing");
    await pool.query("ALTER TABLE acct_approval_requests DROP COLUMN post_attempt");
    assert.equal((await run())["136_approval_post_attempt.sql"], "Missing", "not there at all is Missing");
  } finally {
    await pool.query("ALTER TABLE acct_approval_requests ADD COLUMN IF NOT EXISTS post_attempt INT UNSIGNED NOT NULL DEFAULT 0");
    await pool.query("ALTER TABLE acct_approval_requests MODIFY post_attempt INT UNSIGNED NOT NULL DEFAULT 0");
  }
  assert.equal((await run())["135_operation_keys.sql"], "Present");
});

// Shared set-up for the approval races: an asker (cashier), an owner who approves, a place and an open cash drawer.
async function approvalWorld(tag) {
  // Tracker 1.60: separate number ranges, so tags above 19 never share an id with another test's person or place.
  const ids = { asker: 910000 + tag, owner: 911000 + tag, division: 912000 + tag, drawer: 913000 + tag };
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_app_users (id, full_name, password_hash, status) VALUES (?, 'Asker', 'x', 'ACTIVE'), (?, 'Owner', 'x', 'ACTIVE')", [ids.asker, ids.owner]);
  await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (?, ?, 'GROUP_OWNER'), (?, ?, 'GROUP_OWNER')", [ids.asker, BIZ, ids.owner, BIZ]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name) VALUES (?, ?, ?, 'Race division')", [ids.division, BIZ, `R${tag}`]);
  await pool.query(
    `INSERT INTO acct_cash_accounts (id, legal_business_id, division_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status)
     VALUES (?, ?, ?, ?, 'Race drawer', 'SHOP_CASH', 'Test', ?, 1, 'ACTIVE')`, [ids.drawer, BIZ, ids.division, `RD${tag}`, 100 + tag]);
  await firstCount(ids.drawer);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const note = `Race ${tag} auto`;
  const payload = { kind: "TRANSPORT", note, payee: "", amount: "700", drawer: String(ids.drawer), cash_notes: "" };
  const [ins] = await pool.query(
    `INSERT INTO acct_approval_requests (legal_business_id, kind, amount, summary, payload_json, requested_by, requested_role, status, final_by, final_at, post_attempt)
     VALUES (?, 'SHOP_SPENDING', 70000, ?, ?, ?, 'CASHIER', 'POSTING', ?, UTC_TIMESTAMP() - INTERVAL 10 MINUTE, 1)`, [BIZ, note, JSON.stringify(payload), ids.asker, ids.owner]);
  const requestId = ins.insertId;
  const expenses = async () => (await pool.query("SELECT id, amount FROM acct_expenses WHERE legal_business_id = ? AND description LIKE ?", [BIZ, `%${note}%`]))[0];
  const request = async () => (await pool.query("SELECT * FROM acct_approval_requests WHERE id = ?", [requestId]))[0][0];
  const audits = async () => (await pool.query("SELECT action, JSON_EXTRACT(details_json, '$.attempt') AS attempt FROM acct_audit_events WHERE subject_type = 'APPROVAL_REQUEST' AND subject_id = ? ORDER BY id", [requestId]))[0].map((a) => [a.action, a.attempt === null ? null : Number(a.attempt)]);
  const drawerOpen = (open) => pool.query("UPDATE acct_cash_accounts SET status = ? WHERE id = ?", [open ? "ACTIVE" : "INACTIVE", ids.drawer]);
  const cleanupWorld = async () => {
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    await pool.query("DELETE FROM acct_audit_events WHERE subject_type = 'APPROVAL_REQUEST' AND subject_id = ?", [requestId]);
    await pool.query("DELETE FROM acct_cash_closings WHERE cash_account_id = ?", [ids.drawer]);
    await pool.query("DELETE FROM acct_cash_accounts WHERE id = ?", [ids.drawer]);
    await pool.query("DELETE FROM acct_divisions WHERE id = ?", [ids.division]);
    await pool.query("DELETE FROM acct_user_access WHERE user_id IN (?, ?)", [ids.asker, ids.owner]);
    await pool.query("DELETE FROM acct_app_users WHERE id IN (?, ?)", [ids.asker, ids.owner]);
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  };
  return { ids, requestId, payload, expenses, request, audits, drawerOpen, cleanupWorld };
}

test("race: the second attempt fails first, then the delayed first attempt resumes: no expense is booked", { skip: !enabled }, async () => {
  const { postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const w = await approvalWorld(1);
  try {
    const actor = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" };
    const atStart = await w.request(); // the first attempt read the request here (attempt 1), then stalled
    // "Post it now": attempt 2, which fails (the drawer is closed at that moment) and marks the request FAILED.
    await pool.query("UPDATE acct_approval_requests SET post_attempt = 2, final_at = UTC_TIMESTAMP() WHERE id = ?", [w.requestId]);
    await w.drawerOpen(false);
    const second = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 2);
    assert.equal(second.outcome, "failed");
    await w.drawerOpen(true);
    // The first attempt resumes now, with the drawer open again: its save must be refused inside its transaction.
    const first = await postApprovedRequest(appDb, w.requestId, atStart, actor, 1);
    assert.equal(first.outcome, "superseded");
    assert.equal((await w.expenses()).length, 0, "no expense may be booked against a FAILED request");
    assert.equal((await w.request()).status, "FAILED");
    assert.deepEqual(await w.audits(), [["APPROVAL_POST_FAILED", 2]]);
  } finally { await w.cleanupWorld(); }
});

test("race: the first attempt saved the expense, the second fails before reaching it: the request is approved with that expense", { skip: !enabled }, async () => {
  const { replayRequest, postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const w = await approvalWorld(2);
  try {
    const actor = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" };
    const first = await replayRequest(appDb, "SHOP_SPENDING", w.payload, w.ids.asker, "Owner", w.requestId, { businessId: BIZ, attempt: 1 });
    assert.equal(first.ok, true, first.note); // saved, then the app stopped before writing the result
    await pool.query("UPDATE acct_approval_requests SET post_attempt = 2, final_at = UTC_TIMESTAMP() WHERE id = ?", [w.requestId]);
    await w.drawerOpen(false); // the second attempt fails at the drawer check, before it reaches the reference
    const second = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 2);
    assert.equal(second.outcome, "posted");
    assert.match(second.note, /found under this request/);
    const ex = await w.expenses();
    assert.equal(ex.length, 1);
    assert.equal(Number(ex[0].amount), 700);
    const r = await w.request();
    assert.deepEqual([r.status, Number(r.result_id)], ["APPROVED", Number(ex[0].id)]);
    assert.deepEqual(await w.audits(), [["APPROVAL_POSTED", 2]]);
  } finally { await w.cleanupWorld(); }
});

test("'Post it now' through the real step: not the asker, not before 5 minutes; then one expense, approved, history in order", { skip: !enabled }, async () => {
  const { postAgainCore } = await import("../src/lib/approval-request-core.ts");
  const w = await approvalWorld(3);
  try {
    const asOwner = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner", role: "GROUP_OWNER", scope_division_id: null, scope: null };
    const asAsker = { ...asOwner, id: w.ids.asker, full_name: "Asker" };
    assert.equal(await postAgainCore(asAsker, w.requestId), "not-allowed", "the person who asked may not press it");
    await pool.query("UPDATE acct_approval_requests SET final_at = UTC_TIMESTAMP() - INTERVAL 2 MINUTE WHERE id = ?", [w.requestId]);
    assert.equal(await postAgainCore(asOwner, w.requestId), "not-allowed", "not before 5 minutes");
    await pool.query("UPDATE acct_approval_requests SET final_at = UTC_TIMESTAMP() - INTERVAL 10 MINUTE WHERE id = ?", [w.requestId]);
    assert.equal(await postAgainCore(asOwner, w.requestId), "approved");
    assert.equal(await postAgainCore(asOwner, w.requestId), "not-allowed", "a second press after it is done does nothing");
    const ex = await w.expenses();
    assert.equal(ex.length, 1);
    assert.equal(Number(ex[0].amount), 700);
    const r = await w.request();
    assert.deepEqual([r.status, Number(r.result_id), Number(r.post_attempt)], ["APPROVED", Number(ex[0].id), 2]);
    assert.deepEqual(await w.audits(), [["APPROVAL_POST_AGAIN", 2], ["APPROVAL_POSTED", 2]]);
  } finally { await w.cleanupWorld(); }
});

test("company separation: a request is posted only with the asker's access in the request's own company", { skip: !enabled }, async () => {
  const { replayRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const w = await approvalWorld(4);
  try {
    // The asker also works in a second company; the request belongs to the first.
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    await pool.query("UPDATE acct_user_access SET legal_business_id = ? WHERE user_id = ?", [BIZ2, w.ids.asker]); // only in company 2 now
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
    const r = await replayRequest(appDb, "SHOP_SPENDING", w.payload, w.ids.asker, "Owner", w.requestId, { businessId: BIZ, attempt: 1 });
    assert.equal(r.ok, false);
    assert.match(r.note, /no longer has access/);
    assert.equal((await w.expenses()).length, 0);
  } finally { await w.cleanupWorld(); }
});

// ---- Tracker 1.60 (review 09, 15 Dec 2026), Author: Ravi Shanker Vidapalapati ----

// D9-01: a request whose saved record is missing, void, of another company or of another amount is held as
// NEEDS_CHECK, never "Approved and posted", and never posted again. Only the owner closes it, with a note.
test("D9-01: the saved expense is missing: the request is held for checking, nothing is posted again, only the owner closes it", { skip: !enabled }, async () => {
  const { replayRequest, postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const { postAgainCore, closeCheckedCore } = await import("../src/lib/approval-request-core.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const w = await approvalWorld(5);
  try {
    const actor = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" };
    const first = await replayRequest(appDb, "SHOP_SPENDING", w.payload, w.ids.asker, "Owner", w.requestId, { businessId: BIZ, attempt: 1 });
    assert.equal(first.ok, true, first.note);
    const [made] = await w.expenses();
    // The record behind the reference is gone (its payment rows too, as a manual database edit might leave it).
    await pool.query("DELETE FROM acct_expense_payments WHERE expense_id = ?", [made.id]);
    await pool.query("DELETE FROM acct_expenses WHERE id = ?", [made.id]);
    await pool.query("UPDATE acct_approval_requests SET post_attempt = 2 WHERE id = ?", [w.requestId]);
    const again = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 2);
    assert.equal(again.outcome, "held");
    assert.equal(again.status, "NEEDS_CHECK");
    assert.match(again.note, /not in this company's books/);
    assert.equal((await w.expenses()).length, 0, "nothing was posted again");
    assert.deepEqual(await w.audits(), [["APPROVAL_NEEDS_CHECK", 2]]);
    // No "Post it now" for a held request, even after the five minutes.
    const asOwner = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner", role: "GROUP_OWNER", scope_division_id: null, scope: null };
    await pool.query("UPDATE acct_approval_requests SET final_at = UTC_TIMESTAMP() - INTERVAL 30 MINUTE WHERE id = ?", [w.requestId]);
    assert.equal(await postAgainCore(asOwner, w.requestId), "not-allowed");
    // Closing: a manager may not; the owner must type what was found.
    assert.equal(await closeCheckedCore({ ...asOwner, role: "DIVISION_MANAGER" }, w.requestId, "looked"), "not-allowed");
    assert.equal(await closeCheckedCore(asOwner, w.requestId, "   "), "note-needed");
    assert.equal(await closeCheckedCore(asOwner, w.requestId, "Expense was deleted by mistake; re-entered as EXP-9"), "closed-checked");
    const r = await w.request();
    assert.equal(r.status, "CHECKED");
    // D10-01: the original reason stays on the request; the owner's note is in the history, in the same save.
    assert.match(String(r.result_note), /not in this company's books/);
    assert.equal(await closeCheckedCore(asOwner, w.requestId, "again"), "not-allowed", "closing twice does nothing");
    assert.equal((await w.expenses()).length, 0);
  } finally { await w.cleanupWorld(); }
});

test("D9-01: a saved expense of another amount, void, or of another company is held, with the reason", { skip: !enabled }, async () => {
  const { replayRequest, postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const cases = [
    ["UPDATE acct_expenses SET amount = 600 WHERE id = ?", /different amount/],
    ["UPDATE acct_expenses SET status = 'VOID' WHERE id = ?", /cancelled \(void\)/],
    [`UPDATE acct_expenses SET legal_business_id = ${BIZ2} WHERE id = ?`, /not in this company's books/],
    // D10-03: same amount, but a different expense (another kind of cost, or another payee).
    ["UPDATE acct_expenses SET category = 'RENT' WHERE id = ?", /different kind of cost/],
    ["UPDATE acct_expenses SET payee_name = 'Someone else' WHERE id = ?", /different payee/],
  ];
  let tag = 11;
  for (const [change, reason] of cases) {
    const w = await approvalWorld(tag++);
    try {
      const actor = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" };
      const first = await replayRequest(appDb, "SHOP_SPENDING", w.payload, w.ids.asker, "Owner", w.requestId, { businessId: BIZ, attempt: 1 });
      assert.equal(first.ok, true, first.note);
      const [made] = await w.expenses();
      await pool.query("SET FOREIGN_KEY_CHECKS = 0");
      await pool.query(change, [made.id]);
      await pool.query("SET FOREIGN_KEY_CHECKS = 1");
      await pool.query("UPDATE acct_approval_requests SET post_attempt = 2 WHERE id = ?", [w.requestId]);
      const again = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 2);
      assert.equal(again.status, "NEEDS_CHECK", String(reason));
      assert.match(again.note, reason);
      const n = (await pool.query("SELECT COUNT(*) AS n FROM acct_expenses WHERE description LIKE ?", [`%Race ${tag - 1} auto%`]))[0][0].n;
      assert.equal(Number(n), 1, "no second expense");
    } finally {
      await pool.query(`DELETE FROM acct_expenses WHERE legal_business_id = ? AND description LIKE ?`, [BIZ2, `%Race ${tag - 1} auto%`]);
      await w.cleanupWorld();
    }
  }
});

test("D9-01: a normal approval still checks the fresh record and is approved; a supplier batch is matched by its total", { skip: !enabled }, async () => {
  const { postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const { findPostedRecord, recordProblem } = await import("../src/lib/approval-record-check.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const w = await approvalWorld(9);
  try {
    const actor = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" };
    const done = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 1);
    assert.equal(done.outcome, "posted", done.note);
    assert.equal((await w.request()).status, "APPROVED");
  } finally { await w.cleanupWorld(); }

  // Supplier batch: two rows of one batch, recorded under a request's reference.
  const reqId = 990001;
  const batch = "PAYB-TEST-60";
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query(`INSERT INTO acct_operation_keys (legal_business_id, op_key, created_by, record_type, record_no) VALUES (?, ?, 1, 'SUPPLIER_PAYMENT', ?)`, [BIZ, `approval-${reqId}`, batch]);
  const row = (no, amount, status) => pool.query(
    `INSERT INTO acct_purchase_payments (legal_business_id, division_id, purchase_id, payment_no, payment_date, amount, payment_method, payment_source, status, created_by, batch_no)
     VALUES (?, 1, 1, ?, CURDATE(), ?, 'CASH', 'BUSINESS_CASH', ?, 1, ?)`, [BIZ, no, amount, status, batch]);
  await row("PAY-T-1", "1500.00", "DRAFT");
  await row("PAY-T-2", "500.50", "DRAFT");
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const c = await pool.getConnection();
  try {
    const expect = { kind: "SUPPLIER_PAYMENT", businessId: BIZ, amountPaise: 200050n };
    const found = await findPostedRecord(c, BIZ, reqId, "SUPPLIER_PAYMENT", { id: null, no: null });
    assert.equal(recordProblem(expect, found), null);
    assert.match(recordProblem({ ...expect, amountPaise: 150000n }, found), /different amount/);
    await pool.query("UPDATE acct_purchase_payments SET status = 'VOID' WHERE payment_no = 'PAY-T-2' AND legal_business_id = ?", [BIZ]);
    assert.match(recordProblem(expect, await findPostedRecord(c, BIZ, reqId, "SUPPLIER_PAYMENT", { id: null, no: null })), /Part of the saved record/);
    // Wrong kind: an expense request whose reference points at a supplier batch.
    assert.match(recordProblem({ ...expect, kind: "EXPENSE" }, found), /supplier payment instead of expense/);
  } finally {
    c.release();
    await pool.query("DELETE FROM acct_purchase_payments WHERE legal_business_id = ? AND batch_no = ?", [BIZ, batch]);
    await pool.query("DELETE FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [BIZ, `approval-${reqId}`]);
  }
});

// Review 09 (P2): the asker is active in TWO companies at once with different roles; only the request's company counts.
test("company separation: active in two companies with different roles, only the request's company role is used", { skip: !enabled }, async () => {
  const { replayRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const w = await approvalWorld(10);
  try {
    // In the request's company the asker is a manager of ANOTHER division (cannot use this drawer); in company 2, owner.
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    await pool.query("UPDATE acct_user_access SET role = 'DIVISION_MANAGER', scope_division_id = 900999 WHERE user_id = ? AND legal_business_id = ?", [w.ids.asker, BIZ]);
    await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (?, ?, 'GROUP_OWNER')", [w.ids.asker, BIZ2]);
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
    const refused = await replayRequest(appDb, "SHOP_SPENDING", w.payload, w.ids.asker, "Owner", w.requestId, { businessId: BIZ, attempt: 1, guarded: false });
    assert.equal(refused.ok, false, "company 2's owner role must not be borrowed");
    assert.match(refused.note, /drawer is not available/);
    assert.equal((await w.expenses()).length, 0);
    // The other way round: owner in the request's company, limited manager in company 2: it posts.
    await pool.query("UPDATE acct_user_access SET role = 'GROUP_OWNER', scope_division_id = NULL WHERE user_id = ? AND legal_business_id = ?", [w.ids.asker, BIZ]);
    await pool.query("UPDATE acct_user_access SET role = 'DIVISION_MANAGER', scope_division_id = 900999 WHERE user_id = ? AND legal_business_id = ?", [w.ids.asker, BIZ2]);
    const posted = await replayRequest(appDb, "SHOP_SPENDING", w.payload, w.ids.asker, "Owner", w.requestId, { businessId: BIZ, attempt: 1, guarded: false });
    assert.equal(posted.ok, true, posted.note);
    assert.equal((await w.expenses()).length, 1);
  } finally {
    await pool.query("DELETE FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [BIZ, `approval-${w.requestId}`]);
    await w.cleanupWorld();
  }
});

// D10-01: the owner's close is one save: status, original reason, owner and the whole note, or nothing.
test("D10-01: closing a held request saves the status and its history together; a failure changes nothing; two owners at once close it once", { skip: !enabled }, async () => {
  const { closeCheckedCore, CLOSE_NOTE_MAX } = await import("../src/lib/approval-request-core.ts");
  const w = await approvalWorld(20);
  const reason = "The saved record EXP-77 is not in this company's books. Nothing was posted again.";
  await pool.query("UPDATE acct_approval_requests SET status = 'NEEDS_CHECK', result_note = ? WHERE id = ?", [reason, w.requestId]);
  const asOwner = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner", role: "GROUP_OWNER", scope_division_id: null, scope: null };
  const closes = async () => (await pool.query(
    "SELECT actor_user_id, details_json FROM acct_audit_events WHERE subject_type = 'APPROVAL_REQUEST' AND subject_id = ? AND action = 'APPROVAL_CHECKED_CLOSED'", [w.requestId]))[0];
  try {
    // 1. The history line cannot be written (simulated with a trigger): nothing changes, the request stays held.
    await pool.query("DROP TRIGGER IF EXISTS tmp_fail_close");
    await pool.query(`CREATE TRIGGER tmp_fail_close BEFORE INSERT ON acct_audit_events FOR EACH ROW
      BEGIN IF NEW.action = 'APPROVAL_CHECKED_CLOSED' AND NEW.subject_id = ${w.requestId} THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'history down'; END IF; END`);
    try {
      assert.equal(await closeCheckedCore(asOwner, w.requestId, "first try"), "close-failed");
    } finally { await pool.query("DROP TRIGGER IF EXISTS tmp_fail_close"); }
    let r = await w.request();
    assert.deepEqual([r.status, r.result_note], ["NEEDS_CHECK", reason], "rolled back: still held, reason kept");
    assert.equal((await closes()).length, 0);
    // 2. Two owners press at the same moment, with a full 300-letter note: closed once, one history line.
    const note = ("Checked the cash book and the bank: the first entry was voided on 12 Dec and re-entered. ".repeat(5)).slice(0, CLOSE_NOTE_MAX);
    assert.equal(note.length, 300);
    const both = await Promise.all([closeCheckedCore(asOwner, w.requestId, note), closeCheckedCore({ ...asOwner, full_name: "Owner 2" }, w.requestId, note + " extra")]);
    assert.deepEqual(both.sort(), ["closed-checked", "not-allowed"]);
    r = await w.request();
    assert.deepEqual([r.status, r.result_note], ["CHECKED", reason], "the original reason is not overwritten");
    const h = await closes();
    assert.equal(h.length, 1, "one history line");
    const d = typeof h[0].details_json === "string" ? JSON.parse(h[0].details_json) : h[0].details_json;
    assert.equal(d.note, note, "the whole 300-letter note");
    assert.equal(d.reason, reason, "the original discrepancy");
    assert.equal(Number(h[0].actor_user_id), w.ids.owner);
    assert.equal(d.amountPaise, "70000");
  } finally { await w.cleanupWorld(); }
});

// D10-03: a supplier batch for the same amount and company, but to another supplier or over other bills, is refused.
// D10-03: a supplier batch for the same amount and company, but to another supplier or over other bills, is refused.
test("D10-03: a supplier payment is matched to the approved supplier, date and bills, only within the request's company", { skip: !enabled }, async () => {
  const { findPostedRecord, recordProblem } = await import("../src/lib/approval-record-check.ts");
  const reqId = 990002;
  const batch = "PAYB-TEST-D10";
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("DELETE FROM acct_purchase_headers WHERE id IN (990101, 990102)");
  await pool.query(`INSERT INTO acct_purchase_headers (id, legal_business_id, division_id, supplier_id, receiving_location_id, purchase_no, invoice_date, status, created_by)
     VALUES (990101, ?, 1, 501, 1, 'PT-D10-1', CURDATE(), 'POSTED', 1), (990102, ?, 1, 502, 1, 'PT-D10-2', CURDATE(), 'POSTED', 1)`, [BIZ, BIZ]);
  await pool.query(`INSERT INTO acct_operation_keys (legal_business_id, op_key, created_by, record_type, record_no) VALUES (?, ?, 1, 'SUPPLIER_PAYMENT', ?)`, [BIZ, `approval-${reqId}`, batch]);
  await pool.query(
    `INSERT INTO acct_purchase_payments (legal_business_id, division_id, purchase_id, payment_no, payment_date, amount, payment_method, payment_source, status, created_by, batch_no)
     VALUES (?, 1, 990102, 'PAY-D10-1', '2026-12-15', '50000.00', 'CASH', 'BUSINESS_CASH', 'DRAFT', 1, ?)`, [BIZ, batch]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  const c = await pool.getConnection();
  try {
    const expect = { kind: "SUPPLIER_PAYMENT", businessId: BIZ, amountPaise: 5_000_000n, payload: { supplier_id: "501", payment_date: "2026-12-15" } };
    const found = await findPostedRecord(c, BIZ, reqId, "SUPPLIER_PAYMENT", { id: null, no: null });
    assert.match(recordProblem(expect, found), /different supplier/, "Supplier B's ₹50,000 is not Supplier A's");
    assert.equal(recordProblem({ ...expect, payload: { supplier_id: "502", payment_date: "2026-12-15" } }, found), null);
    assert.match(recordProblem({ ...expect, payload: { supplier_id: "502", payment_date: "2026-12-14" } }, found), /different date/);
    assert.match(recordProblem({ ...expect, payload: { supplier_id: "502", part_990101: "50000" } }, found), /different bills/);
    assert.equal(recordProblem({ ...expect, payload: { supplier_id: "502", part_990102: "50000.00" } }, found), null);
    // D12-02: the exact accounts. The rows were saved with no bank account, drawer, funding person or owner account.
    const exact = { supplier_id: "502", source_bank_account_id: "", source_cash_account_id: "", funding_party_id: "", funding_agreement_id: "", owner_account_id: "" };
    assert.equal(recordProblem({ ...expect, payload: exact }, found), null);
    assert.match(recordProblem({ ...expect, payload: { ...exact, source_bank_account_id: "3" } }, found), /different bank account/);
    await pool.query("UPDATE acct_purchase_payments SET source_bank_account_id = 4 WHERE legal_business_id = ? AND batch_no = ?", [BIZ, batch]).catch(async () => {
      await pool.query("SET FOREIGN_KEY_CHECKS = 0");
      await pool.query("UPDATE acct_purchase_payments SET source_bank_account_id = 4 WHERE legal_business_id = ? AND batch_no = ?", [BIZ, batch]);
      await pool.query("SET FOREIGN_KEY_CHECKS = 1");
    });
    const again = await findPostedRecord(c, BIZ, reqId, "SUPPLIER_PAYMENT", { id: null, no: null });
    assert.match(recordProblem({ ...expect, payload: { ...exact, source_bank_account_id: "3" } }, again), /different bank account/, "HDFC (3) approved, SBI (4) used");
    assert.equal(recordProblem({ ...expect, payload: { ...exact, source_bank_account_id: "4" } }, again), null);
    // The same batch number looked up for another company finds nothing there.
    assert.match(recordProblem({ ...expect, businessId: BIZ2 }, await findPostedRecord(c, BIZ2, reqId, "SUPPLIER_PAYMENT", { id: null, no: batch })), /not in this company's books/);
  } finally {
    c.release();
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    await pool.query("DELETE FROM acct_purchase_payments WHERE legal_business_id = ? AND batch_no = ?", [BIZ, batch]);
    await pool.query("DELETE FROM acct_purchase_headers WHERE id IN (990101, 990102)");
    await pool.query("DELETE FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [BIZ, `approval-${reqId}`]);
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  }
});

// ---- Tracker 1.60 (review D10 follow-up "concurrent transaction testing"), Author: Ravi Shanker Vidapalapati ----
test("at once: two owners press 'Post it now' together: one posts, the other is refused; one expense, history in order", { skip: !enabled }, async () => {
  const { postAgainCore } = await import("../src/lib/approval-request-core.ts");
  const w = await approvalWorld(30);
  const second = 900730;
  try {
    await pool.query("INSERT INTO acct_app_users (id, full_name, password_hash, status) VALUES (?, 'Owner two', 'x', 'ACTIVE')", [second]);
    await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (?, ?, 'GROUP_OWNER')", [second, BIZ]);
    const one = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner", role: "GROUP_OWNER", scope_division_id: null, scope: null };
    const two = { ...one, id: second, full_name: "Owner two" };
    const results = await Promise.all([postAgainCore(one, w.requestId), postAgainCore(two, w.requestId)]);
    assert.deepEqual(results.sort(), ["approved", "not-allowed"]);
    assert.equal((await w.expenses()).length, 1, "one expense");
    assert.equal((await w.request()).status, "APPROVED");
    assert.deepEqual(await w.audits(), [["APPROVAL_POST_AGAIN", 2], ["APPROVAL_POSTED", 2]]);
  } finally {
    await w.cleanupWorld();
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    await pool.query("DELETE FROM acct_audit_events WHERE actor_user_id = ?", [second]);
    await pool.query("DELETE FROM acct_user_access WHERE user_id = ?", [second]);
    await pool.query("DELETE FROM acct_app_users WHERE id = ?", [second]);
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  }
});

test("at once: the same attempt posted twice together: one expense, one 'posted', the other sees it already posted", { skip: !enabled }, async () => {
  const { postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const w = await approvalWorld(31);
  try {
    const actor = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" };
    const row = await w.request();
    const both = await Promise.all([postApprovedRequest(appDb, w.requestId, row, actor, 1), postApprovedRequest(appDb, w.requestId, row, actor, 1)]);
    const outcomes = both.map((b) => b.outcome).sort();
    assert.deepEqual(outcomes, ["posted", "superseded"]);
    assert.equal(both.find((b) => b.outcome === "superseded").status, "APPROVED");
    assert.equal((await w.expenses()).length, 1, "one expense");
    assert.deepEqual(await w.audits(), [["APPROVAL_POSTED", 1]], "one history line");
  } finally { await w.cleanupWorld(); }
});

test("at once: approve and reject pressed together on the same request: exactly one happens, with one history line", { skip: !enabled }, async () => {
  const { move } = await import("../src/lib/approval-request-core.ts");
  const w = await approvalWorld(32);
  try {
    await pool.query("UPDATE acct_approval_requests SET status = 'WAITING_FINAL', final_by = NULL, final_at = NULL WHERE id = ?", [w.requestId]);
    const who = { id: w.ids.owner, legal_business_id: BIZ, role: "GROUP_OWNER", scope_division_id: null, scope: null };
    const waiting = (r) => r.status === "WAITING_FINAL";
    const [a, r] = await Promise.all([
      move(w.requestId, BIZ, who, waiting, `UPDATE acct_approval_requests SET status = 'POSTING', final_by = ?, final_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'WAITING_FINAL'`, [w.ids.owner],
        { userId: w.ids.owner, action: "APPROVAL_APPROVED", details: () => ({}) }),
      move(w.requestId, BIZ, who, waiting, `UPDATE acct_approval_requests SET status = 'REJECTED', final_by = ?, final_at = UTC_TIMESTAMP(), reject_reason = 'no' WHERE id = ? AND status = 'WAITING_FINAL'`, [w.ids.owner],
        { userId: w.ids.owner, action: "APPROVAL_REJECTED", details: () => ({}) }),
    ]);
    assert.equal([a.ok && a.changed, r.ok && r.changed].filter(Boolean).length, 1, "exactly one step happened");
    const status = (await w.request()).status;
    const hist = (await w.audits()).map((x) => x[0]);
    assert.deepEqual(hist, [status === "POSTING" ? "APPROVAL_APPROVED" : "APPROVAL_REJECTED"], "its history line, and only that");
  } finally { await w.cleanupWorld(); }
});

test("at once: 'Checked, close it' pressed three times together: closed once, one history line, the reason kept", { skip: !enabled }, async () => {
  const { closeCheckedCore } = await import("../src/lib/approval-request-core.ts");
  const w = await approvalWorld(33);
  try {
    await pool.query("UPDATE acct_approval_requests SET status = 'NEEDS_CHECK', result_note = 'Held for the test' WHERE id = ?", [w.requestId]);
    const one = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner", role: "GROUP_OWNER", scope_division_id: null, scope: null };
    const results = await Promise.all([1, 2, 3].map((n) => closeCheckedCore(one, w.requestId, `press ${n}`)));
    assert.equal(results.filter((x) => x === "closed-checked").length, 1, "three presses, one close");
    const [rows] = await pool.query("SELECT COUNT(*) AS n FROM acct_audit_events WHERE subject_type = 'APPROVAL_REQUEST' AND subject_id = ? AND action = 'APPROVAL_CHECKED_CLOSED'", [w.requestId]);
    assert.equal(Number(rows[0].n), 1);
    assert.equal((await w.request()).result_note, "Held for the test");
  } finally { await w.cleanupWorld(); }
});

// ---- Tracker 1.60 (review D12-01), Author: Ravi Shanker Vidapalapati ----
// The five cases of the review, on a real ₹700 shop spending (approvalWorld): the cash actually paid from the drawer.
test("D12-01: the cash actually paid is added up: full, less, more, split, split with a part cancelled", { skip: !enabled }, async () => {
  const { replayRequest, postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const cases = [
    ["paid ₹700 (as approved)", [], "APPROVED"],
    ["paid ₹300", ["UPDATE acct_expense_payments SET amount = 300 WHERE expense_id = ?"], "NEEDS_CHECK"],
    ["paid ₹1,400", ["UPDATE acct_expense_payments SET amount = 1400 WHERE expense_id = ?"], "NEEDS_CHECK"],
    ["paid ₹300 + ₹400", ["UPDATE acct_expense_payments SET amount = 300 WHERE expense_id = ?", "COPY 400 RECORDED"], "APPROVED"],
    ["paid ₹300 + ₹400 cancelled", ["UPDATE acct_expense_payments SET amount = 300 WHERE expense_id = ?", "COPY 400 VOID"], "NEEDS_CHECK"],
  ];
  let tag = 40;
  for (const [name, changes, want] of cases) {
    const w = await approvalWorld(tag++);
    try {
      const actor = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" };
      const first = await replayRequest(appDb, "SHOP_SPENDING", w.payload, w.ids.asker, "Owner", w.requestId, { businessId: BIZ, attempt: 1 });
      assert.equal(first.ok, true, first.note);
      const [made] = await w.expenses();
      for (const c of changes) {
        if (c.startsWith("COPY")) {
          const [, amount, status] = c.split(" ");
          await pool.query(
            `INSERT INTO acct_expense_payments (legal_business_id, division_id, expense_id, payment_date, payment_method, payment_source,
               bank_account_id, cash_account_id, funding_party_id, amount, payment_reference, remarks, status, created_by)
             SELECT legal_business_id, division_id, expense_id, payment_date, payment_method, payment_source,
               bank_account_id, cash_account_id, funding_party_id, ?, payment_reference, 'second part', ?, created_by
               FROM acct_expense_payments WHERE expense_id = ? ORDER BY id LIMIT 1`, [amount, status, made.id]);
        } else await pool.query(c, [made.id]);
      }
      const before = (await pool.query("SELECT COUNT(*) AS n FROM acct_expense_payments WHERE expense_id = ?", [made.id]))[0][0].n;
      await pool.query("UPDATE acct_approval_requests SET post_attempt = 2 WHERE id = ?", [w.requestId]);
      const again = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 2);
      assert.equal(again.status, want, `${name}: ${again.note}`);
      if (want === "NEEDS_CHECK") assert.match(again.note, /cash paid|cash drawer/, name);
      assert.equal((await w.expenses()).length, 1, `${name}: no second expense`);
      const after = (await pool.query("SELECT COUNT(*) AS n FROM acct_expense_payments WHERE expense_id = ?", [made.id]))[0][0].n;
      assert.equal(Number(after), Number(before), `${name}: no payment added`);
    } finally {
      await pool.query("DELETE p FROM acct_expense_payments p JOIN acct_expenses e ON e.id = p.expense_id WHERE e.legal_business_id = ? AND e.description LIKE ?", [BIZ, `%Race ${tag - 1} auto%`]);
      await w.cleanupWorld();
    }
  }
});

// ---- Tracker 1.60 (review "original expense payment identity"), Author: Ravi Shanker Vidapalapati ----
// A real expense approved as "paid now" (₹400 of ₹1,000 from the drawer), posted through the real expense step.
async function paidExpenseWorld(tag) {
  const w = await approvalWorld(tag);
  const today = (await pool.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS d"))[0][0].d;
  const payload = {
    __activeDivision: String(w.ids.division), allocation_level: "DIVISION", division_id: String(w.ids.division), branch_id: "",
    expense_date: today, category: "RENT", description: `Paid rent ${tag}`, payee_name: "Landlord", amount: "1000", remarks: "",
    mode: "CONFIRMED", initial_payment_source: "BUSINESS_CASH", initial_payment_date: today, initial_payment_method: "CASH",
    initial_payment_account: `CASH:${w.ids.drawer}`, initial_paid_amount: "400", initial_payment_reference: "SLIP-7", cash_notes: "",
  };
  await pool.query("UPDATE acct_approval_requests SET kind = 'EXPENSE', amount = 100000, payload_json = ?, requested_role = 'ACCOUNTANT' WHERE id = ?", [JSON.stringify(payload), w.requestId]);
  const expense = async () => (await pool.query("SELECT id, amount FROM acct_expenses WHERE legal_business_id = ? AND description = ?", [BIZ, `Paid rent ${tag}`]))[0];
  const cleanup = async () => {
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const e of await expense()) {
      await pool.query("DELETE FROM acct_expense_payments WHERE expense_id = ?", [e.id]);
      await pool.query("DELETE FROM acct_expenses WHERE id = ?", [e.id]);
    }
    await pool.query("DELETE FROM acct_operation_keys WHERE legal_business_id = ? AND op_key LIKE ?", [BIZ, `approval-${w.requestId}%`]);
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
    await w.cleanupWorld();
  };
  return { ...w, payload, expense, cleanup };
}

test("original payment: an expense approved as paid now is posted with a permanent link to its payment, and checked in full", { skip: !enabled }, async () => {
  const { postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const cases = [
    ["as approved", [], "APPROVED"],
    ["later instalment of ₹600 added", ["COPY 600 RECORDED"], "APPROVED"],
    ["cash approved, recorded as UPI", ["UPDATE acct_expense_payments SET payment_method = 'UPI' WHERE id = ?"], "NEEDS_CHECK", /made a different way/],
    ["payment date changed", ["UPDATE acct_expense_payments SET payment_date = payment_date - INTERVAL 1 DAY WHERE id = ?"], "NEEDS_CHECK", /different payment date/],
    ["reference changed", ["UPDATE acct_expense_payments SET payment_reference = 'SLIP-8' WHERE id = ?"], "NEEDS_CHECK", /different payment reference/],
    ["original gone, a later ₹400 remains", ["COPY 400 RECORDED", "DELETE FROM acct_expense_payments WHERE id = ?"], "NEEDS_CHECK", /missing \(a later payment/],
  ];
  let tag = 50;
  for (const [name, changes, want, reason] of cases) {
    const w = await paidExpenseWorld(tag++);
    try {
      const actor = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" };
      const first = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 1);
      assert.equal(first.status, "APPROVED", `${name}: first post: ${first.note}`);
      const [e] = await w.expense();
      const [[link]] = await pool.query("SELECT record_type, record_id FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [BIZ, `approval-${w.requestId}-payment`]);
      const [[orig]] = await pool.query("SELECT id FROM acct_expense_payments WHERE expense_id = ? ORDER BY id LIMIT 1", [e.id]);
      assert.deepEqual([link.record_type, Number(link.record_id)], ["EXPENSE_PAYMENT", Number(orig.id)], `${name}: the payment is linked`);
      for (const c of changes) {
        if (c.startsWith("COPY")) {
          const [, amount, status] = c.split(" ");
          await pool.query(
            `INSERT INTO acct_expense_payments (legal_business_id, division_id, expense_id, payment_date, payment_method, payment_source,
               bank_account_id, cash_account_id, funding_party_id, amount, payment_reference, remarks, status, created_by)
             SELECT legal_business_id, division_id, expense_id, payment_date, payment_method, payment_source,
               bank_account_id, cash_account_id, funding_party_id, ?, payment_reference, 'later part', ?, created_by
               FROM acct_expense_payments WHERE id = ?`, [amount, status, orig.id]);
        } else await pool.query(c, [orig.id]);
      }
      const count = async () => Number((await pool.query("SELECT COUNT(*) AS n FROM acct_expense_payments WHERE expense_id = ?", [e.id]))[0][0].n);
      const before = await count();
      await pool.query("UPDATE acct_approval_requests SET status = 'POSTING', post_attempt = 2 WHERE id = ?", [w.requestId]);
      const again = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 2);
      assert.equal(again.status, want, `${name}: ${again.note}`);
      if (reason) assert.match(again.note, reason, name);
      assert.equal((await w.expense()).length, 1, `${name}: no second expense`);
      assert.equal(await count(), before, `${name}: no payment added`);
    } finally { await w.cleanup(); }
  }
});

test("original payment: an older save with no link counts only if its payment was saved with it; otherwise held", { skip: !enabled }, async () => {
  const { postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  for (const [later, want] of [[false, "APPROVED"], [true, "NEEDS_CHECK"]]) {
    const w = await paidExpenseWorld(later ? 61 : 60);
    try {
      const actor = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" };
      assert.equal((await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 1)).status, "APPROVED");
      // As saved before links existed (tracker 1.60, 15 Dec 20:45): no link row and nothing named on the reference.
      await pool.query("DELETE FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [BIZ, `approval-${w.requestId}-payment`]);
      await pool.query("UPDATE acct_operation_keys SET link = REGEXP_REPLACE(link, '&payment=[0-9]+', '') WHERE legal_business_id = ? AND op_key = ?", [BIZ, `approval-${w.requestId}`]);
      const [e] = await w.expense();
      if (later) await pool.query("UPDATE acct_expense_payments SET created_at = created_at + INTERVAL 1 HOUR WHERE expense_id = ?", [e.id]);
      await pool.query("UPDATE acct_approval_requests SET status = 'POSTING', post_attempt = 2 WHERE id = ?", [w.requestId]);
      const again = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 2);
      assert.equal(again.status, want, again.note);
      if (later) assert.match(again.note, /Cannot tell which payment/);
    } finally { await w.cleanup(); }
  }
});

// ---- Tracker 1.60 (review "end-to-end supplier approval testing"), Author: Ravi Shanker Vidapalapati ----
// A real supplier with a ₹500 bill; an approved ₹300 payment from the drawer, posted through the real payment step.
test("supplier approval end to end: posted through the real step and approved; a changed drawer, supplier, bill or second batch is held", { skip: !enabled }, async () => {
  const { postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const cases = [
    ["as approved", null, "APPROVED"],
    ["drawer changed on the rows", "UPDATE acct_purchase_payments SET source_cash_account_id = 4242 WHERE batch_no = ?", "NEEDS_CHECK", /different cash drawer/],
    ["bill moved to another supplier", "UPDATE acct_purchase_headers h JOIN acct_purchase_payments p ON p.purchase_id = h.id SET h.supplier_id = 4243 WHERE p.batch_no = ?", "NEEDS_CHECK", /different supplier/],
    ["one row cancelled", "UPDATE acct_purchase_payments SET status = 'VOID' WHERE batch_no = ?", "NEEDS_CHECK", /cancelled \(void\)/],
    ["method changed", "UPDATE acct_purchase_payments SET payment_method = 'UPI' WHERE batch_no = ?", "NEEDS_CHECK", /different way/],
  ];
  let tag = 70;
  for (const [name, change, want, reason] of cases) {
    const w = await approvalWorld(tag);
    const supplier = 914000 + tag;
    const bill = 915000 + tag;
    tag++;
    try {
      const today = (await pool.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS d"))[0][0].d;
      await pool.query("SET FOREIGN_KEY_CHECKS = 0");
      await pool.query("INSERT INTO acct_suppliers (id, legal_business_id, supplier_code, supplier_name, created_by) VALUES (?, ?, ?, 'Supplier A', 1)", [supplier, BIZ, `SA${supplier}`]);
      await pool.query(`INSERT INTO acct_purchase_headers (id, legal_business_id, division_id, purchase_no, supplier_id, invoice_date, receiving_location_id, status, created_by)
        VALUES (?, ?, ?, ?, ?, CURDATE(), 1, 'POSTED', 1)`, [bill, BIZ, w.ids.division, `PB${bill}`, supplier]);
      await pool.query(`INSERT INTO acct_purchase_lines (legal_business_id, division_id, purchase_id, line_no, variant_id, quantity, unit_cost, line_amount)
        VALUES (?, ?, ?, 1, 1, 1, 500, 500)`, [BIZ, w.ids.division, bill]);
      await pool.query("SET FOREIGN_KEY_CHECKS = 1");
      const payload = {
        __activeDivision: String(w.ids.division), supplier_id: String(supplier), payment_date: today, amount: "300",
        payment_method: "CASH", payment_source: "BUSINESS_CASH", source_bank_account_id: "", source_cash_account_id: String(w.ids.drawer),
        funding_party_id: "", funding_agreement_id: "", payer_name: "", owner_account_id: "", payment_reference: "", evidence_reference: "", remarks: "",
      };
      await pool.query("UPDATE acct_approval_requests SET kind = 'SUPPLIER_PAYMENT', amount = 30000, payload_json = ?, requested_role = 'ACCOUNTANT' WHERE id = ?", [JSON.stringify(payload), w.requestId]);
      const actor = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" };
      const first = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 1);
      assert.equal(first.status, "APPROVED", `${name}: first post: ${first.note}`);
      const [[k]] = await pool.query("SELECT record_no FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [BIZ, `approval-${w.requestId}`]);
      const batch = k.record_no;
      const rows = async () => (await pool.query("SELECT amount, status FROM acct_purchase_payments WHERE legal_business_id = ? AND batch_no = ?", [BIZ, batch]))[0];
      assert.deepEqual((await rows()).map((r) => Number(r.amount)), [300], `${name}: one ₹300 payment against the bill`);
      if (change) {
        await pool.query("SET FOREIGN_KEY_CHECKS = 0"); // a data correction made by hand, as review D12 describes
        await pool.query(change, [batch]);
        await pool.query("SET FOREIGN_KEY_CHECKS = 1");
      }
      await pool.query("UPDATE acct_approval_requests SET status = 'POSTING', post_attempt = 2 WHERE id = ?", [w.requestId]);
      const again = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 2);
      assert.equal(again.status, want, `${name}: ${again.note}`);
      if (reason) assert.match(again.note, reason, name);
      assert.equal((await rows()).length, 1, `${name}: no second payment`);
      const batches = (await pool.query("SELECT COUNT(DISTINCT batch_no) AS n FROM acct_purchase_payments WHERE legal_business_id = ? AND purchase_id = ?", [BIZ, bill]))[0][0].n;
      assert.equal(Number(batches), 1, `${name}: no second batch`);
    } finally {
      await pool.query("SET FOREIGN_KEY_CHECKS = 0");
      await pool.query("DELETE FROM acct_cash_handovers WHERE legal_business_id = ? AND source = 'SUPPLIER_PAYMENT' AND cash_account_id = ?", [BIZ, w.ids.drawer]).catch(() => {});
      await pool.query("DELETE FROM acct_purchase_payments WHERE legal_business_id = ? AND purchase_id = ?", [BIZ, bill]);
      await pool.query("DELETE FROM acct_purchase_lines WHERE purchase_id = ?", [bill]);
      await pool.query("DELETE FROM acct_purchase_headers WHERE id = ?", [bill]);
      await pool.query("DELETE FROM acct_suppliers WHERE id = ?", [supplier]);
      await pool.query("DELETE FROM acct_audit_events WHERE legal_business_id = ? AND subject_type = 'SUPPLIER' AND subject_id = ?", [BIZ, supplier]);
      await pool.query("DELETE FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [BIZ, `approval-${w.requestId}`]);
      await pool.query("SET FOREIGN_KEY_CHECKS = 1");
      await w.cleanupWorld();
    }
  }
});

// ---- Tracker 1.60 (review of 15 Dec 20:45), Author: Ravi Shanker Vidapalapati ----
test("payment link: if writing the link fails, the whole save is undone (no expense, no payment, no reference)", { skip: !enabled }, async () => {
  const { postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const w = await paidExpenseWorld(80);
  try {
    await pool.query("DROP TRIGGER IF EXISTS tmp_fail_link");
    await pool.query(`CREATE TRIGGER tmp_fail_link BEFORE INSERT ON acct_operation_keys FOR EACH ROW
      BEGIN IF NEW.op_key = 'approval-${w.requestId}-payment' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'link down'; END IF; END`);
    let res;
    try {
      res = await postApprovedRequest(appDb, w.requestId, await w.request(), { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" }, 1);
    } finally { await pool.query("DROP TRIGGER IF EXISTS tmp_fail_link"); }
    assert.equal(res.status, "FAILED", res.note);
    assert.equal((await w.expense()).length, 0, "no expense");
    const [[keys]] = await pool.query("SELECT COUNT(*) AS n FROM acct_operation_keys WHERE legal_business_id = ? AND op_key LIKE ?", [BIZ, `approval-${w.requestId}%`]);
    assert.equal(Number(keys.n), 0, "no reference left behind");
    const [[pays]] = await pool.query("SELECT COUNT(*) AS n FROM acct_expense_payments p JOIN acct_expenses e ON e.id = p.expense_id WHERE e.description = ?", [`Paid rent 80`]);
    assert.equal(Number(pays.n), 0, "no payment");
  } finally { await w.cleanup(); }
});

test("a newer expense whose payment link row was removed is held, not treated as an older save", { skip: !enabled }, async () => {
  const { postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const w = await paidExpenseWorld(81);
  try {
    const actor = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" };
    assert.equal((await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 1)).status, "APPROVED");
    const [[k]] = await pool.query("SELECT link FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [BIZ, `approval-${w.requestId}`]);
    assert.match(String(k.link), /&payment=\d+$/, "the save names its payment on its reference");
    await pool.query("DELETE FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [BIZ, `approval-${w.requestId}-payment`]);
    await pool.query("UPDATE acct_approval_requests SET status = 'POSTING', post_attempt = 2 WHERE id = ?", [w.requestId]);
    const again = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 2);
    assert.equal(again.status, "NEEDS_CHECK");
    assert.match(again.note, /link to the payment .* missing or changed/);
  } finally { await w.cleanup(); }
});

test("older save: a payment made BEFORE the expense, or long after, is held; 0 to 5 seconds after is accepted", { skip: !enabled }, async () => {
  const { postApprovedRequest } = await import("../src/lib/approval-requests.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  let tag = 82;
  for (const [shift, want] of [[0, "APPROVED"], [5, "APPROVED"], [6, "NEEDS_CHECK"], [-4, "NEEDS_CHECK"], [3600, "NEEDS_CHECK"]]) {
    const w = await paidExpenseWorld(tag++);
    try {
      const actor = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner" };
      assert.equal((await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 1)).status, "APPROVED");
      // Make it look saved before links existed: no link row, nothing named on the reference.
      await pool.query("DELETE FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?", [BIZ, `approval-${w.requestId}-payment`]);
      await pool.query("UPDATE acct_operation_keys SET link = REGEXP_REPLACE(link, '&payment=[0-9]+', '') WHERE legal_business_id = ? AND op_key = ?", [BIZ, `approval-${w.requestId}`]);
      const [e] = await w.expense();
      await pool.query("UPDATE acct_expense_payments p JOIN acct_expenses x ON x.id = p.expense_id SET p.created_at = x.created_at + INTERVAL ? SECOND WHERE p.expense_id = ?", [shift, e.id]);
      await pool.query("UPDATE acct_approval_requests SET status = 'POSTING', post_attempt = 2 WHERE id = ?", [w.requestId]);
      const again = await postApprovedRequest(appDb, w.requestId, await w.request(), actor, 2);
      assert.equal(again.status, want, `payment ${shift} s after the expense: ${again.note}`);
    } finally { await w.cleanup(); }
  }
});

test("approve: database unreachable while posting → 'posting-interrupted', nothing booked; 'Post it now' later books it once", { skip: !enabled }, async () => {
  const { approveCore, postAgainCore } = await import("../src/lib/approval-request-core.ts");
  const w = await approvalWorld(90);
  try {
    await pool.query("UPDATE acct_approval_requests SET status = 'WAITING_FINAL', final_by = NULL, final_at = NULL, post_attempt = 0 WHERE id = ?", [w.requestId]);
    const owner = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner", role: "GROUP_OWNER", scope_division_id: null, scope: null };
    const down = { execute: async () => { throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }); }, getConnection: async () => { throw new Error("connect ECONNREFUSED"); } };
    assert.equal(await approveCore(owner, w.requestId, down), "posting-interrupted");
    assert.equal((await w.request()).status, "POSTING", "still being posted");
    assert.equal((await w.expenses()).length, 0, "nothing booked");
    await pool.query("UPDATE acct_approval_requests SET final_at = UTC_TIMESTAMP() - INTERVAL 10 MINUTE WHERE id = ?", [w.requestId]);
    assert.equal(await postAgainCore(owner, w.requestId), "approved");
    assert.equal((await w.expenses()).length, 1, "booked once");
  } finally { await w.cleanupWorld(); }
});

test("approve: connection lost while the save is confirmed → told 'approved' (it was saved), booked once, no second post", { skip: !enabled }, async () => {
  const { approveCore, postAgainCore } = await import("../src/lib/approval-request-core.ts");
  const appDb = (await import("../src/lib/db.ts")).db;
  const w = await approvalWorld(91);
  try {
    await pool.query("UPDATE acct_approval_requests SET status = 'WAITING_FINAL', final_by = NULL, final_at = NULL, post_attempt = 0 WHERE id = ?", [w.requestId]);
    const owner = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner", role: "GROUP_OWNER", scope_division_id: null, scope: null };
    // Commits for real, then reports the connection lost (the confirmation never arrives).
    const lossy = {
      execute: (...a) => appDb.execute(...a),
      getConnection: async () => {
        const c = await appDb.getConnection();
        return new Proxy(c, { get(t, k) { return k === "commit" ? async () => { await t.commit(); throw Object.assign(new Error("Connection lost: The server closed the connection."), { code: "PROTOCOL_CONNECTION_LOST" }); } : (typeof t[k] === "function" ? t[k].bind(t) : t[k]); } });
      },
    };
    assert.equal(await approveCore(owner, w.requestId, lossy), "approved");
    assert.equal((await w.request()).status, "APPROVED");
    assert.equal((await w.expenses()).length, 1, "booked once");
    await pool.query("UPDATE acct_approval_requests SET final_at = UTC_TIMESTAMP() - INTERVAL 10 MINUTE WHERE id = ?", [w.requestId]);
    assert.equal(await postAgainCore(owner, w.requestId), "not-allowed", "nothing left to post");
    assert.equal((await w.expenses()).length, 1);
  } finally { await w.cleanupWorld(); }
});

test("approve: the screen refresh fails AFTER the money is committed → the outcome is still 'approved'", { skip: !enabled }, async () => {
  const { approveCore } = await import("../src/lib/approval-request-core.ts");
  const { refreshScreens } = await import("../src/lib/refresh.ts");
  const w = await approvalWorld(92);
  try {
    await pool.query("UPDATE acct_approval_requests SET status = 'WAITING_FINAL', final_by = NULL, final_at = NULL, post_attempt = 0 WHERE id = ?", [w.requestId]);
    const owner = { id: w.ids.owner, legal_business_id: BIZ, full_name: "Owner", role: "GROUP_OWNER", scope_division_id: null, scope: null };
    const done = await approveCore(owner, w.requestId);
    assert.equal(done, "approved");
    // Outside a page request the refresh really fails here (no page store): it must be reported, not thrown.
    let failed;
    assert.doesNotThrow(() => { failed = refreshScreens("/accounting/approvals"); });
    assert.deepEqual(failed, ["/accounting/approvals"], "the refresh did fail");
    assert.equal((await w.request()).status, "APPROVED");
    assert.equal((await w.expenses()).length, 1);
  } finally { await w.cleanupWorld(); }
});

// ---- Review D16c (16 Dec 2026), Author: Ravi Shanker Vidapalapati: the reference before the approval limit ----
const requestsNow = async () => Number((await pool.query("SELECT COUNT(*) AS n FROM acct_approval_requests WHERE legal_business_id = ?", [BIZ]))[0][0].n);

test("D16c: sending for approval with a missing, empty or invalid reference sends nothing", { skip: !enabled }, async () => {
  const user = { id: 1, legal_business_id: BIZ, role: "CASHIER" };
  const before = await requestsNow();
  for (const formToken of [undefined, "", "not-a-uuid", "11111111-1111-4111-8111-11111111111Z"]) {
    for (const kind of ["EXPENSE", "SUPPLIER_PAYMENT", "SHOP_SPENDING"]) {
      assert.equal(await sendForApproval(user, { kind, amountPaise: 900000n, summary: "no ref", payload: {}, formToken }), "reload-form", `${kind} ${formToken}`);
    }
  }
  assert.equal(await requestsNow(), before, "no request made");
});

test("D16c: reference table unavailable: nothing is sent (told why)", { skip: !enabled }, async () => {
  await pool.query("RENAME TABLE acct_operation_keys TO acct_operation_keys_hidden");
  try {
    const before = await requestsNow();
    assert.equal(await sendForApproval({ id: 1, legal_business_id: BIZ, role: "CASHIER" }, { kind: "EXPENSE", amountPaise: 900000n, summary: "x", payload: {}, formToken: randomUUID() }), "no-protection");
    assert.equal(await requestsNow(), before);
    // The direct save is refused the same way (expense and supplier payment cores).
    const { createExpenseCore, ExpenseOutcome } = await import("../src/lib/expense-create.ts");
    const f = new FormData(); f.set("submit_token", randomUUID()); f.set("amount", "10"); f.set("expense_date", "2026-12-10"); f.set("category", "TRANSPORT"); f.set("description", "x"); f.set("payee_name", "Auto"); f.set("allocation_level", "BRANCH"); f.set("division_id", "1"); f.set("branch_id", "1"); f.set("mode", "DRAFT");
    const url = await createExpenseCore({ id: 1, legal_business_id: BIZ, role: "GROUP_OWNER" }, f, { activeDivisionId: 1 }).then(() => "", (e) => (e instanceof ExpenseOutcome ? e.url : `threw ${e.message}`));
    assert.match(url, /result=reload-form/);
  } finally {
    await pool.query("RENAME TABLE acct_operation_keys_hidden TO acct_operation_keys");
  }
});

test("D16c: two submissions of one form at the same moment: one request", { skip: !enabled }, async () => {
  const user = { id: 1, legal_business_id: BIZ, role: "CASHIER" };
  const formToken = randomUUID();
  const before = await requestsNow();
  const r = await Promise.all([1, 2, 3].map(() => sendForApproval(user, { kind: "EXPENSE", amountPaise: 900000n, summary: "twice", payload: {}, formToken })));
  assert.deepEqual(r.sort(), ["already", "already", "sent"]);
  assert.equal(await requestsNow(), before + 1);
});

test("D16c: sent for approval, then the limit goes up and the same form is sent again: not also saved directly", { skip: !enabled }, async () => {
  const user = { id: 1, legal_business_id: BIZ, role: "CASHIER" };
  const formToken = randomUUID();
  assert.equal(await sendForApproval(user, { kind: "EXPENSE", amountPaise: 900000n, summary: "limit up", payload: {}, formToken }), "sent");
  // Now within the limit: the screen goes to the direct save with the same form.
  const { createExpenseCore, ExpenseOutcome } = await import("../src/lib/expense-create.ts");
  const { paySupplierCore, SupplierPayOutcome } = await import("../src/lib/supplier-pay-create.ts");
  const f = new FormData(); f.set("submit_token", formToken); f.set("amount", "9000"); f.set("expense_date", "2026-12-10"); f.set("category", "TRANSPORT"); f.set("description", "limit up"); f.set("payee_name", "Auto"); f.set("allocation_level", "BRANCH"); f.set("division_id", "1"); f.set("branch_id", "1"); f.set("mode", "DRAFT");
  const url = await createExpenseCore({ id: 1, legal_business_id: BIZ, role: "GROUP_OWNER" }, f, { activeDivisionId: 1 }).then(() => "", (e) => (e instanceof ExpenseOutcome ? e.url : `threw ${e.message}`));
  assert.match(url, /result=already-sent/);
  const sp = new FormData(); sp.set("submit_token", formToken); sp.set("amount", "9000"); sp.set("supplier_id", "1"); sp.set("payment_date", "2026-12-10"); sp.set("payment_method", "CASH");
  const url2 = await paySupplierCore({ id: 1, legal_business_id: BIZ, role: "GROUP_OWNER" }, sp, { activeDivisionId: 1 }).then(() => "", (e) => (e instanceof SupplierPayOutcome ? e.url : `threw ${e.message}`));
  assert.match(url2, /already-sent|invalid/, "never saved");
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM acct_expenses WHERE legal_business_id = ? AND description LIKE 'limit up%'", [BIZ]);
  assert.equal(Number(n), 0);
});

test("D16c: saved directly, then the limit goes down and the same form is sent again: answered 'already saved', no request", { skip: !enabled }, async () => {
  const formToken = randomUUID();
  const key = ops.formKey(formToken);
  await inTx(async (c) => { await ops.claimOperation(c, BIZ, key, 1); await ops.recordOperation(c, BIZ, key, { type: "EXPENSE", id: 6, no: "EXP-0006", link: "/accounting/expenses" }); });
  const before = await requestsNow();
  assert.equal(await sendForApproval({ id: 1, legal_business_id: BIZ, role: "CASHIER" }, { kind: "EXPENSE", amountPaise: 900000n, summary: "x", payload: {}, formToken }), "already-saved");
  assert.equal(await requestsNow(), before);
});

test("D16c: below, equal to and above the limit all check the reference first (screen actions)", () => {
  const { readFileSync } = require("node:fs");
  const lib = (f) => readFileSync(new URL(`../src/lib/${f}`, import.meta.url), "utf8");
  for (const [f, ref, limit] of [["expense-actions.ts", "if (!moneyFormKey(form))", "loadLimits("], ["supplier-pay-actions.ts", "if (!moneyFormKey(form))", "loadLimits("], ["shop-spending-actions.ts", 'if (!formKey(text("submit_token")))', "shopSpendingNeedsApproval("]]) {
    const src = lib(f);
    assert.ok(src.indexOf(ref) > 0, `${f}: reference check`);
    assert.ok(src.indexOf(ref) < src.indexOf(limit), `${f}: the reference is checked before the limit`);
  }
});
