// Author: Ravi Shanker Vidapalapati
// Created (23 Dec 2026, tracker 4.1 approval designer): through the real routines on a real test database.
// With no design saved everything works as before (a cashier's request waits for the accountant; the manager may
// approve). One step sends a cashier's request straight to the final approver. Owner only stops the division manager
// approving, also for a request that was already waiting when the rule was tightened, while the owner can still
// approve. A stored value that cannot be read is taken as the stricter choice. Saving is all-or-nothing with history.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 930000 + Math.floor(Math.random() * 4000) * 2;
const CASHIER = B, MANAGER = B + 1, OWNER = B + 2;
let pool, appDb, create, design, core, rules;
const who = (id, role) => ({ id, legal_business_id: B, role, full_name: role });
const send = (kind = "EXPENSE") => create.sendForApproval(who(CASHIER, "CASHIER"), { kind, amountPaise: 9_000_000n, summary: "big", payload: { a: "1" }, formToken: randomUUID() });
const latest = async () => (await pool.query("SELECT id, kind, status FROM acct_approval_requests WHERE legal_business_id = ? ORDER BY id DESC LIMIT 1", [B]))[0][0];

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  appDb = (await import("../src/lib/db.ts")).db;
  create = await import("../src/lib/approval-request-create.ts");
  design = await import("../src/lib/approval-design.ts");
  core = await import("../src/lib/approval-request-core.ts");
  rules = await import("../src/lib/approval-rules.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [B, `Approvals ${B}`]);
  for (const [id, role] of [[CASHIER, "CASHIER"], [MANAGER, "DIVISION_MANAGER"], [OWNER, "GROUP_OWNER"]])
    await pool.query("INSERT INTO acct_app_users (id, full_name, email, password_hash, status, role, legal_business_id) VALUES (?, ?, ?, 'x', 'ACTIVE', ?, ?)",
      [id, role, `ap-${id}@t.test`, role, B]).catch(async () =>
      pool.query("INSERT INTO acct_app_users (id, full_name, email, password_hash, status) VALUES (?, ?, ?, 'x', 'ACTIVE')", [id, role, `ap-${id}@t.test`]));
  // Review D35-03 (25 Dec 2026): approval steps read the person's access again in the locked step, so each needs a row.
  for (const [id, role] of [[CASHIER, "CASHIER"], [MANAGER, "DIVISION_MANAGER"], [OWNER, "GROUP_OWNER"]])
    await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (?, ?, ?)", [id, B, role]);
});

after(async () => {
  if (!enabled) return;
  // Clean-up may fail (posted journals keep their user); the connections are closed either way, so the suite ends.
  try {
    for (const t of ["acct_approval_request_history", "acct_approval_requests", "acct_operation_keys", "acct_business_settings", "acct_audit_events"])
      await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [B]).catch(() => undefined);
    await pool.query("DELETE FROM acct_user_access WHERE user_id IN (?, ?, ?)", [CASHIER, MANAGER, OWNER]).catch(() => undefined);
    await pool.query("DELETE FROM acct_app_users WHERE id IN (?, ?, ?)", [CASHIER, MANAGER, OWNER]).catch(() => undefined);
  } finally {
    await pool.end();
    await appDb.end();
  }
});

test("no design saved: as before (cashier → accountant first; manager may approve)", { skip: !enabled }, async () => {
  const d = await design.loadApprovalDesign(pool, B);
  assert.deepEqual(d.EXPENSE, rules.DEFAULT_DESIGN);
  assert.equal(await send(), "sent");
  assert.equal((await latest()).status, "WAITING_CHECK");
});

test("one step sends a cashier's request straight to the final approver; owner only stops the manager", { skip: !enabled }, async () => {
  const all = (steps, finalBy) => Object.fromEntries(rules.DESIGN_KINDS.map((k) => [k, { steps, finalBy }]));
  // A wrong value saves nothing.
  assert.equal(await design.saveApprovalDesign(pool, B, OWNER, { ...all("1", "MANAGER_OR_OWNER"), EXPENSE: { steps: "3", finalBy: "OWNER_ONLY" } }), false);
  assert.deepEqual((await design.loadApprovalDesign(pool, B)).SUPPLIER_PAYMENT, rules.DEFAULT_DESIGN);

  assert.equal(await design.saveApprovalDesign(pool, B, OWNER, all("1", "MANAGER_OR_OWNER")), true);
  assert.equal(await send(), "sent");
  const waiting = await latest();
  assert.equal(waiting.status, "WAITING_FINAL");

  // The owner tightens to owner only while that request waits: the manager can no longer approve it.
  assert.equal(await design.saveApprovalDesign(pool, B, OWNER, all("1", "OWNER_ONLY")), true);
  assert.equal(await core.approveCore(who(MANAGER, "DIVISION_MANAGER"), Number(waiting.id), appDb), "owner-only");
  assert.equal((await latest()).status, "WAITING_FINAL", "nothing changed");
  // The owner can (the payload is not a real expense, so posting fails, but the approval step was allowed).
  assert.notEqual(await core.approveCore(who(OWNER, "GROUP_OWNER"), Number(waiting.id), appDb), "not-allowed");
  assert.notEqual((await latest()).status, "WAITING_FINAL");

  const [h] = await pool.query("SELECT details_json FROM acct_audit_events WHERE legal_business_id = ? AND action = 'APPROVAL_DESIGN_CHANGED' ORDER BY id", [B]);
  assert.equal(h.length, 2);
  const last = typeof h[1].details_json === "string" ? JSON.parse(h[1].details_json) : h[1].details_json;
  assert.equal(last.before.EXPENSE.finalBy, "MANAGER_OR_OWNER");
  assert.equal(last.after.EXPENSE.finalBy, "OWNER_ONLY");
});

test("a stored value that cannot be read gives the stricter choice", { skip: !enabled }, async () => {
  await pool.query("UPDATE acct_business_settings SET setting_value = 'x' WHERE legal_business_id = ? AND setting_key IN ('approval_steps_SHOP_SPENDING', 'approval_final_SHOP_SPENDING')", [B]);
  assert.deepEqual((await design.loadApprovalDesign(pool, B)).SHOP_SPENDING, { steps: 2, finalBy: "OWNER_ONLY" });
  // Another company keeps the standard.
  assert.deepEqual((await design.loadApprovalDesign(pool, B + 1)).EXPENSE, rules.DEFAULT_DESIGN);
});
