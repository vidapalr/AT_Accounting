// Author: Ravi Shanker Vidapalapati
// Created (25 Dec 2026, review D35-03 / D38 "approval rule race"): the approval steps read the owner's rule and the
// person's authority inside their own locked transaction. Through the real routines (approveCore, rejectCore,
// postAgainCore, saveApprovalDesign) on a real test database, with real row locks (two connections), not timing:
// - the owner tightens a kind to "owner only" while a manager approves or rejects: both orders;
// - access changed after the screen was opened (role changed, change access taken away, a change being saved);
// - two people approve at once: one approval, one history line;
// - "Post it now" finishes an approval already given, never a waiting request, and only once;
// - the rules cannot be read, or the step's save fails: nothing changes;
// - the history names the rule (kind, steps, final approver, revision) and the authority applied;
// - companies are apart: another company's rule, lock or request never affects this one.
// Each test failed on the code before this change (490c65d / c4e90fa) and passes after it.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const A = 940000 + Math.floor(Math.random() * 20000) * 2, B = A + 1;
const U = A * 10; // user ids: A*10 .. A*10+5
const CASHIER = U, MANAGER = U + 1, OWNER = U + 2, CASHIER_B = U + 3, MANAGER_B = U + 4, OWNER_B = U + 5;
let pool, appDb, create, design, core, rules;
const who = (id, role, biz = A) => ({ id, legal_business_id: biz, role, full_name: role, scope: null });
const manager = () => who(MANAGER, "DIVISION_MANAGER");
const owner = () => who(OWNER, "GROUP_OWNER");
const all = (steps, finalBy) => Object.fromEntries(rules.DESIGN_KINDS.map((k) => [k, { steps, finalBy }]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const settledWithin = async (p, ms = 500) => Promise.race([p.then(() => true, () => true), sleep(ms).then(() => false)]);
const json = (v) => (typeof v === "string" ? JSON.parse(v) : v);

async function send(biz = A, asker = CASHIER) {
  assert.equal(await create.sendForApproval(who(asker, "CASHIER", biz), { kind: "EXPENSE", amountPaise: 9_000_000n, summary: "big", payload: { a: "1" }, formToken: randomUUID() }), "sent");
  const [[r]] = await pool.query("SELECT id, status FROM acct_approval_requests WHERE legal_business_id = ? ORDER BY id DESC LIMIT 1", [biz]);
  assert.equal(r.status, "WAITING_FINAL", "one-step design: straight to the final approver");
  return Number(r.id);
}
const statusOf = async (id) => String((await pool.query("SELECT status FROM acct_approval_requests WHERE id = ?", [id]))[0][0].status);
const historyOf = async (id, action) => (await pool.query(
  "SELECT id, actor_user_id, details_json FROM acct_audit_events WHERE subject_type = 'APPROVAL_REQUEST' AND subject_id = ? AND action = ? ORDER BY id", [id, action]))[0];
const setDesign = async (steps, finalBy, biz = A, by = OWNER) => assert.equal(await design.saveApprovalDesign(pool, biz, by, all(steps, finalBy)), true);

/** The owner's save of "owner only", held open in its own transaction (as saveApprovalDesign does, before its commit). */
async function ownerSavingOwnerOnly(biz = A) {
  const c = await pool.getConnection();
  await c.beginTransaction();
  await c.query("SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE", [biz]);
  await c.query(`INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value, updated_by) VALUES (?, 'approval_final_EXPENSE', 'OWNER_ONLY', ?)
                 ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`, [biz, OWNER]);
  await c.query(`INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
                 VALUES (?, ?, 'APPROVAL_DESIGN_CHANGED', 'SETTING', 0, '{}')`, [biz, OWNER]);
  return c;
}

/** Makes the app's connections fail on SQL matching `pattern` (the real routine runs; only that statement fails). */
async function failing(pattern, work) {
  const real = appDb.getConnection;
  appDb.getConnection = async function () {
    const c = await real.call(appDb);
    const ex = c.execute, rel = c.release;
    c.execute = function (sql, params) { return pattern.test(String(sql)) ? Promise.reject(Object.assign(new Error("Connection lost (test)"), { code: "PROTOCOL_CONNECTION_LOST" })) : ex.call(c, sql, params); };
    c.release = function () { c.execute = ex; c.release = rel; return rel.call(c); };
    return c;
  };
  try { return await work(); } finally { appDb.getConnection = real; }
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 8 });
  appDb = (await import("../src/lib/db.ts")).db;
  create = await import("../src/lib/approval-request-create.ts");
  design = await import("../src/lib/approval-design.ts");
  core = await import("../src/lib/approval-request-core.ts");
  rules = await import("../src/lib/approval-rules.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const biz of [A, B]) await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [biz, `Approval race ${biz}`]);
  const people = [[CASHIER, "CASHIER", A], [MANAGER, "DIVISION_MANAGER", A], [OWNER, "GROUP_OWNER", A],
    [CASHIER_B, "CASHIER", B], [MANAGER_B, "DIVISION_MANAGER", B], [OWNER_B, "GROUP_OWNER", B]];
  for (const [id, role, biz] of people) {
    await pool.query("INSERT INTO acct_app_users (id, full_name, email, password_hash, status) VALUES (?, ?, ?, 'x', 'ACTIVE')", [id, role, `race-${id}@t.test`]);
    await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (?, ?, ?)", [id, biz, role]);
  }
  await setDesign("1", "MANAGER_OR_OWNER", A);
  await setDesign("1", "MANAGER_OR_OWNER", B, OWNER_B);
});

after(async () => {
  if (!enabled) return;
  try {
    for (const biz of [A, B])
      for (const t of ["acct_approval_request_history", "acct_approval_requests", "acct_operation_keys", "acct_business_settings", "acct_audit_events"])
        await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [biz]).catch(() => undefined);
    await pool.query("DELETE FROM acct_user_access WHERE user_id BETWEEN ? AND ?", [U, U + 5]).catch(() => undefined);
    await pool.query("DELETE FROM acct_app_users WHERE id BETWEEN ? AND ?", [U, U + 5]).catch(() => undefined);
    await pool.query("DELETE FROM acct_legal_businesses WHERE id IN (?, ?)", [A, B]).catch(() => undefined);
  } finally {
    await pool.end();
    await appDb.end();
  }
});

test("owner switches to owner only WHILE the manager approves (owner's save first): the manager is refused", { skip: !enabled }, async () => {
  await setDesign("1", "MANAGER_OR_OWNER");
  const id = await send();
  const saving = await ownerSavingOwnerOnly();
  try {
    const approving = core.approveCore(manager(), id, appDb);
    assert.equal(await settledWithin(approving), false, "the approval waits for the owner's save (same company lock)");
    await saving.commit();
    assert.equal(await approving, "owner-only");
  } finally {
    await saving.rollback().catch(() => undefined);
    saving.release();
  }
  assert.equal(await statusOf(id), "WAITING_FINAL", "nothing changed");
  assert.equal((await historyOf(id, "APPROVAL_APPROVED")).length, 0);
  // The owner can still approve it (the payload is not a real expense, so posting fails, but the step was allowed).
  assert.notEqual(await core.approveCore(owner(), id, appDb), "not-allowed");
  assert.notEqual(await statusOf(id), "WAITING_FINAL");
});

test("manager's approval first, owner's save waits: approved under the rule in force, recorded with its revision", { skip: !enabled }, async () => {
  await setDesign("1", "MANAGER_OR_OWNER");
  const [[{ rev }]] = await pool.query("SELECT MAX(id) AS rev FROM acct_audit_events WHERE legal_business_id = ? AND action = 'APPROVAL_DESIGN_CHANGED'", [A]);
  const id = await send();
  // Hold the request so the approval stops after taking the company lock and reading the rule.
  const hold = await pool.getConnection();
  await hold.beginTransaction();
  await hold.query("SELECT id FROM acct_approval_requests WHERE id = ? FOR UPDATE", [id]);
  let approving, saving;
  try {
    approving = core.approveCore(manager(), id, appDb);
    await sleep(300);
    saving = design.saveApprovalDesign(pool, A, OWNER, all("1", "OWNER_ONLY"));
    assert.equal(await settledWithin(saving), false, "the owner's save waits for the approval step (same company lock)");
    await hold.commit();
  } finally {
    await hold.rollback().catch(() => undefined);
    hold.release();
  }
  assert.notEqual(await approving, "not-allowed");
  assert.equal(await saving, true);
  const h = await historyOf(id, "APPROVAL_APPROVED");
  assert.equal(h.length, 1);
  const d = json(h[0].details_json);
  assert.deepEqual(d.rule, { kind: "EXPENSE", steps: 1, finalBy: "MANAGER_OR_OWNER", revision: Number(rev) });
  assert.deepEqual(d.authority, { userId: MANAGER, role: "DIVISION_MANAGER" });
  const [[{ rev: after }]] = await pool.query("SELECT MAX(id) AS rev FROM acct_audit_events WHERE legal_business_id = ? AND action = 'APPROVAL_DESIGN_CHANGED'", [A]);
  assert.ok(Number(after) > Number(h[0].id), "the design change is recorded after the approval, never in between");
});

test("owner switches to owner only WHILE the manager rejects: refused; the owner may reject", { skip: !enabled }, async () => {
  await setDesign("1", "MANAGER_OR_OWNER");
  const id = await send();
  const saving = await ownerSavingOwnerOnly();
  try {
    const rejecting = core.rejectCore(manager(), id, "too much");
    assert.equal(await settledWithin(rejecting), false);
    await saving.commit();
    assert.equal(await rejecting, "owner-only");
  } finally {
    await saving.rollback().catch(() => undefined);
    saving.release();
  }
  assert.equal(await statusOf(id), "WAITING_FINAL");
  assert.equal(await core.rejectCore(owner(), id, "   "), "reason-needed");
  assert.equal(await core.rejectCore(owner(), id, "too much"), "rejected");
  assert.equal(await statusOf(id), "REJECTED");
  const d = json((await historyOf(id, "APPROVAL_REJECTED"))[0].details_json);
  assert.equal(d.rule.finalBy, "OWNER_ONLY");
  assert.deepEqual(d.authority, { userId: OWNER, role: "GROUP_OWNER" });
});

test("access changed after the screen was opened: refused, nothing changed", { skip: !enabled }, async () => {
  await setDesign("1", "MANAGER_OR_OWNER");
  const id = await send();
  try {
    // Role changed to cashier (the page was opened as manager).
    await pool.query("UPDATE acct_user_access SET role = 'CASHIER' WHERE user_id = ? AND legal_business_id = ?", [MANAGER, A]);
    assert.equal(await core.approveCore(manager(), id, appDb), "access-changed");
    assert.equal(await core.rejectCore(manager(), id, "no"), "access-changed");
    await pool.query("UPDATE acct_user_access SET role = 'DIVISION_MANAGER' WHERE user_id = ? AND legal_business_id = ?", [MANAGER, A]);
    // Person switched off.
    await pool.query("UPDATE acct_app_users SET status = 'DISABLED' WHERE id = ?", [MANAGER]);
    assert.equal(await core.approveCore(manager(), id, appDb), "access-changed");
    await pool.query("UPDATE acct_app_users SET status = 'ACTIVE' WHERE id = ?", [MANAGER]);
    // Own access: approvals only to look at.
    const own = await pool.query("UPDATE acct_user_access SET custom_access = 1 WHERE user_id = ? AND legal_business_id = ?", [MANAGER, A]).then(() => true, () => false);
    if (own) {
      await pool.query("INSERT INTO acct_user_permissions (legal_business_id, user_id, feature, level) VALUES (?, ?, 'approval_requests', 'VIEW')", [A, MANAGER]);
      assert.equal(await core.approveCore(manager(), id, appDb), "access-changed");
      await pool.query("DELETE FROM acct_user_permissions WHERE legal_business_id = ? AND user_id = ?", [A, MANAGER]);
      await pool.query("UPDATE acct_user_access SET custom_access = 0 WHERE user_id = ? AND legal_business_id = ?", [MANAGER, A]);
    }
    // A role change being saved at that moment is waited for, then applies.
    const c = await pool.getConnection();
    try {
      await c.beginTransaction();
      await c.query("UPDATE acct_user_access SET role = 'CASHIER' WHERE user_id = ? AND legal_business_id = ?", [MANAGER, A]);
      const approving = core.approveCore(manager(), id, appDb);
      assert.equal(await settledWithin(approving), false, "waits for the access change");
      await c.commit();
      assert.equal(await approving, "access-changed");
    } finally {
      await c.rollback().catch(() => undefined);
      c.release();
    }
    assert.equal(await statusOf(id), "WAITING_FINAL", "nothing changed by any of these");
    assert.equal((await historyOf(id, "APPROVAL_APPROVED")).length + (await historyOf(id, "APPROVAL_REJECTED")).length, 0);
  } finally {
    await pool.query("UPDATE acct_user_access SET role = 'DIVISION_MANAGER' WHERE user_id = ? AND legal_business_id = ?", [MANAGER, A]);
    await pool.query("UPDATE acct_app_users SET status = 'ACTIVE' WHERE id = ?", [MANAGER]);
  }
  assert.notEqual(await core.approveCore(manager(), id, appDb), "access-changed", "access given back: allowed again");
});

test("two people approve at the same moment: one approval, one history line", { skip: !enabled }, async () => {
  await setDesign("1", "MANAGER_OR_OWNER");
  const id = await send();
  const results = await Promise.all([core.approveCore(manager(), id, appDb), core.approveCore(owner(), id, appDb), core.approveCore(manager(), id, appDb)]);
  assert.equal(results.filter((r) => r === "not-allowed").length, 2, `results: ${results}`);
  assert.equal((await historyOf(id, "APPROVAL_APPROVED")).length, 1);
  const [[r]] = await pool.query("SELECT post_attempt FROM acct_approval_requests WHERE id = ?", [id]);
  assert.equal(Number(r.post_attempt), 1, "one posting attempt");
});

test("Post it now: finishes an approval already given (rule tightened later), never a waiting request, only once", { skip: !enabled }, async () => {
  await setDesign("1", "MANAGER_OR_OWNER");
  const waiting = await send();
  assert.equal(await core.postAgainCore(owner(), waiting), "not-allowed", "a waiting request cannot be pushed through");
  assert.equal(await statusOf(waiting), "WAITING_FINAL");

  // An approval given by the manager, left "being posted" (the app stopped), then the owner tightens the rule.
  const id = await send();
  await pool.query("UPDATE acct_approval_requests SET status = 'POSTING', final_by = ?, final_at = UTC_TIMESTAMP() - INTERVAL 10 MINUTE, result_note = 'Being posted' WHERE id = ?", [MANAGER, id]);
  await setDesign("1", "OWNER_ONLY");
  const both = await Promise.all([core.postAgainCore(manager(), id), core.postAgainCore(owner(), id)]);
  assert.equal(both.filter((r) => r === "not-allowed").length, 1, `one press runs: ${both}`);
  const h = await historyOf(id, "APPROVAL_POST_AGAIN");
  assert.equal(h.length, 1);
  const d = json(h[0].details_json);
  assert.equal(Number(d.approvedBy), MANAGER, "the original approver is recorded");
  assert.equal(d.rule.finalBy, "OWNER_ONLY", "and the rule in force when it was pressed");
  assert.equal(await core.postAgainCore(owner(), id), "not-allowed", "nothing left to post");
});

test("the rules cannot be read, or the step's save fails: nothing changes", { skip: !enabled }, async () => {
  await setDesign("1", "MANAGER_OR_OWNER");
  const id = await send();
  assert.equal(await failing(/acct_business_settings/, () => core.approveCore(manager(), id, appDb)), "design-unread");
  assert.equal(await failing(/acct_business_settings/, () => core.rejectCore(manager(), id, "no")), "design-unread");
  assert.equal(await failing(/acct_user_access/, () => core.approveCore(manager(), id, appDb)), "design-unread");
  assert.equal(await failing(/APPROVAL_DESIGN_CHANGED/, () => core.approveCore(manager(), id, appDb)), "design-unread");
  // The history line cannot be written: the step is rolled back with it.
  assert.equal(await failing(/INSERT INTO acct_audit_events/, () => core.approveCore(manager(), id, appDb)), "step-failed");
  assert.equal(await statusOf(id), "WAITING_FINAL");
  const [[r]] = await pool.query("SELECT final_by, post_attempt FROM acct_approval_requests WHERE id = ?", [id]);
  assert.equal(r.final_by, null);
  assert.equal(Number(r.post_attempt ?? 0), 0, "no posting attempt was taken");
  assert.equal((await historyOf(id, "APPROVAL_APPROVED")).length, 0);
  // With the database back, the same press works.
  assert.notEqual(await core.approveCore(manager(), id, appDb), "not-allowed");
});

test("companies are apart: another company's rule, lock and requests never affect this one", { skip: !enabled }, async () => {
  await setDesign("1", "MANAGER_OR_OWNER", A);
  await setDesign("1", "OWNER_ONLY", B, OWNER_B);
  const inB = await send(B, CASHIER_B);
  const inA = await send(A);
  // Company A's manager cannot act on company B's request (not found in A), nor B's manager under B's own rule.
  assert.equal(await core.approveCore(manager(), inB, appDb), "not-allowed");
  assert.equal(await core.approveCore(who(MANAGER, "DIVISION_MANAGER", B), inB, appDb), "access-changed", "no access in company B");
  assert.equal(await core.approveCore(who(MANAGER_B, "DIVISION_MANAGER", B), inB, appDb), "owner-only");
  assert.equal(await statusOf(inB), "WAITING_FINAL");
  // Company B's design save held open does not hold up company A, and B's "owner only" does not apply in A.
  const saving = await ownerSavingOwnerOnly(B);
  try {
    const approving = core.approveCore(manager(), inA, appDb);
    assert.equal(await settledWithin(approving, 3000), true, "company A is not waiting for company B");
    assert.notEqual(await approving, "not-allowed");
  } finally {
    await saving.rollback().catch(() => undefined);
    saving.release();
  }
  const d = json((await historyOf(inA, "APPROVAL_APPROVED"))[0].details_json);
  assert.equal(d.rule.finalBy, "MANAGER_OR_OWNER");
});
