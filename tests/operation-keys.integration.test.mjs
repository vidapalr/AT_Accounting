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
let pool, ops, sendForApproval;

async function cleanup() {
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("DELETE FROM acct_operation_keys WHERE legal_business_id = ?", [BIZ]);
  await pool.query("DELETE FROM acct_approval_requests WHERE legal_business_id = ?", [BIZ]);
  await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [BIZ]);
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
  await cleanup();
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, 'Operation keys test')", [BIZ]);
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
  assert.equal(await inTx((c) => ops.claimOperation(c, BIZ, ops.aiDraftKey(7171), 1)), null); // the draft's own save key is separate
});
