// Author: Ravi Shanker Vidapalapati
// Created (25 Dec 2026, review FR-01, FR-AUTH-01 to FR-AUTH-05): sign-in safety through the real routines on a real
// test database, with tries sent at the same moment and database failures injected into the real statements:
// - wrong-password limit: a burst of 12 checks at most 5 passwords; a failing count or write stops the sign-in;
//   only a missing table lets it go on (before migration 054);
// - two-step code: 10 tries at once take at most 5; two right backup codes at once make one sign-in only;
// - password change: new password, other sessions ended, half-finished code sign-ins cancelled and the history line
//   saved together; a failure part-way saves none; two changes at once: one wins;
// - sign-in history goes to the company signed in to;
// - sign-out removes this device's cookie even when the database fails.
// The FR-AUTH tests failed on the code before this change (629b2d7) and pass after it.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const A = 9600000 + Math.floor(Math.random() * 200000) * 2, B = A + 1;
const U = A * 10; // users U .. U+1
let pool, appDb, guard, twoStep, pw, log;
const sha = (s) => createHash("sha256").update(s).digest("hex");
const email = (n) => `fr01-${A}-${n}@t.test`;

/** Makes the app's pool fail on SQL matching `pattern` (the real routine runs; only that statement fails). */
async function failingExecute(pattern, work, error = Object.assign(new Error("Connection lost (test)"), { code: "PROTOCOL_CONNECTION_LOST" })) {
  const real = appDb.execute;
  appDb.execute = function (sql, params) { return pattern.test(String(sql)) ? Promise.reject(error) : real.call(appDb, sql, params); };
  try { return await work(); } finally { appDb.execute = real; }
}
async function failingConnection(pattern, work) {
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
  guard = await import("../src/lib/login-guard.ts");
  twoStep = await import("../src/lib/two-step.ts");
  pw = await import("../src/lib/password-change.ts");
  log = await import("../src/lib/sign-in-log.ts");
  const bcrypt = (await import("bcryptjs")).default;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const biz of [A, B]) await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [biz, `FR01 ${biz}`]);
  await pool.query("INSERT INTO acct_app_users (id, full_name, email, password_hash, status) VALUES (?, 'Owner', ?, ?, 'ACTIVE')", [U, email("u"), await bcrypt.hash("Old-pass-123", 4)]);
  await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (?, ?, 'GROUP_OWNER'), (?, ?, 'ACCOUNTANT')", [U, A, U, B]);
});

after(async () => {
  if (!enabled) return;
  try {
    await pool.query("DELETE FROM acct_login_attempts WHERE email LIKE ?", [`fr01-${A}-%`]).catch(() => undefined);
    await pool.query("DELETE FROM acct_login_challenges WHERE user_id = ?", [U]).catch(() => undefined);
    await pool.query("DELETE FROM acct_user_backup_codes WHERE user_id = ?", [U]).catch(() => undefined);
    await pool.query("DELETE FROM acct_user_totp WHERE user_id = ?", [U]).catch(() => undefined);
    await pool.query("DELETE FROM acct_sessions WHERE user_id = ?", [U]).catch(() => undefined);
    await pool.query("DELETE FROM acct_audit_events WHERE legal_business_id IN (?, ?)", [A, B]).catch(() => undefined);
    await pool.query("DELETE FROM acct_user_access WHERE user_id = ?", [U]).catch(() => undefined);
    await pool.query("DELETE FROM acct_app_users WHERE id = ?", [U]).catch(() => undefined);
    await pool.query("DELETE FROM acct_legal_businesses WHERE id IN (?, ?)", [A, B]).catch(() => undefined);
  } finally {
    await pool.end();
    await appDb.end();
  }
});

test("FR-AUTH-01: a burst of 12 sign-ins checks at most 5 passwords; the limit holds afterwards", { skip: !enabled }, async () => {
  const who = email("burst");
  const results = await Promise.all(Array.from({ length: 12 }, () => guard.reserveAttempt(who, "10.0.0.1")));
  const passed = results.filter((r) => !r.locked).length;
  assert.ok(passed <= 5, `at most 5 passwords checked, got ${passed}`);
  // (When all 12 are written before any is counted, every one sees 11 others and none is checked: safe side.)
  assert.equal((await guard.reserveAttempt(who, "10.0.0.2")).locked, true, "locked for the next try too");
  // A right password removes only its own try.
  const fresh = email("fresh");
  const r = await guard.reserveAttempt(fresh, "10.0.0.3");
  assert.equal(r.locked, false);
  await guard.releaseAttempt(r.id);
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM acct_login_attempts WHERE email = ?", [fresh]);
  assert.equal(Number(n), 0);
});

test("FR-AUTH-01: a failing count or write stops the sign-in; only a missing table lets it go on", { skip: !enabled }, async () => {
  const who = email("fail");
  await assert.rejects(failingExecute(/SELECT SUM\(email = \?\)/, () => guard.reserveAttempt(who, "10.0.1.1")));
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM acct_login_attempts WHERE email = ?", [who]);
  assert.equal(Number(n), 0, "the reserved try of a failed count is removed");
  await assert.rejects(failingExecute(/INSERT INTO acct_login_attempts/, () => guard.reserveAttempt(who, "10.0.1.1")));
  const missing = Object.assign(new Error("Table doesn't exist"), { code: "ER_NO_SUCH_TABLE", errno: 1146 });
  assert.deepEqual(await failingExecute(/INSERT INTO acct_login_attempts/, () => guard.reserveAttempt(who, "10.0.1.1"), missing), { id: null, locked: false });
});

async function challenge(attempts = 0, minutes = 5) {
  const token = randomBytes(32).toString("hex");
  await pool.query("INSERT INTO acct_login_challenges (token_hash, user_id, expires_at, attempts) VALUES (?, ?, UTC_TIMESTAMP() + INTERVAL ? MINUTE, ?)", [sha(token), U, minutes, attempts]);
  return sha(token);
}

test("FR-AUTH-02: 10 code tries at once take at most 5; expired and used-up challenges are told apart", { skip: !enabled }, async () => {
  const h = await challenge();
  const claims = await Promise.all(Array.from({ length: 10 }, () => twoStep.claimTry(h)));
  assert.equal(claims.filter((c) => c === "ok").length, 5);
  assert.equal(claims.filter((c) => c === "locked").length, 5);
  const [[r]] = await pool.query("SELECT attempts FROM acct_login_challenges WHERE token_hash = ?", [h]);
  assert.equal(Number(r.attempts), 5, "never more than the limit");
  assert.equal(await twoStep.claimTry(await challenge(0, -1)), "expired");
  assert.equal(await twoStep.finishChallenge(await challenge(0, -1)), false, "an expired challenge cannot sign in");
});

test("FR-AUTH-02: two right backup codes at the same moment make one sign-in only", { skip: !enabled }, async () => {
  const { normaliseBackupCode } = await import("../src/lib/totp.ts");
  await pool.query("INSERT INTO acct_user_totp (user_id, secret, enabled_at, last_step) VALUES (?, 'JBSWY3DPEHPK3PXP', UTC_TIMESTAMP(), 0)", [U]);
  const codes = ["AAAAA-11111", "BBBBB-22222"];
  for (const c of codes) await pool.query("INSERT INTO acct_user_backup_codes (user_id, code_hash) VALUES (?, ?)", [U, sha(normaliseBackupCode(c))]);
  const h = await challenge();
  // What the code route does, for two requests at once.
  const press = async (code) => (await twoStep.claimTry(h)) === "ok" && (await twoStep.checkLoginCode(U, code)) && (await twoStep.finishChallenge(h));
  const both = await Promise.all(codes.map(press));
  assert.equal(both.filter(Boolean).length, 1, `one sign-in, got ${both}`);
  // Each code typed was used up (it was checked), so neither works again.
  for (const c of codes) assert.equal(await twoStep.checkLoginCode(U, c), false, `${c} never works twice`);
  await pool.query("DELETE FROM acct_user_totp WHERE user_id = ?", [U]);
  await pool.query("DELETE FROM acct_user_backup_codes WHERE user_id = ?", [U]);
});

async function sessions(...names) {
  for (const n of names) await pool.query("INSERT INTO acct_sessions (user_id, token_hash, expires_at) VALUES (?, ?, UTC_TIMESTAMP() + INTERVAL 8 HOUR)", [U, sha(n)]);
}
const sessionCount = async () => Number((await pool.query("SELECT COUNT(*) AS n FROM acct_sessions WHERE user_id = ?", [U]))[0][0].n);
const storedHash = async () => String((await pool.query("SELECT password_hash FROM acct_app_users WHERE id = ?", [U]))[0][0].password_hash);

test("FR-AUTH-03: a failure part-way saves nothing; the old password and sessions stay", { skip: !enabled }, async () => {
  await sessions(`keep-${A}-1`, `other-${A}-1`);
  await challenge();
  const before = await storedHash();
  for (const step of [/DELETE FROM acct_sessions/, /DELETE FROM acct_login_challenges/, /INSERT INTO acct_audit_events/]) {
    const res = await failingConnection(step, () => pw.changeOwnPasswordCore({ userId: U, businessId: A, current: "Old-pass-123", next: "New-pass-456", again: "New-pass-456", keepTokenHash: sha(`keep-${A}-1`) }));
    assert.equal(res.ok, false, String(step));
    assert.match(res.message, /old password still works/);
    assert.equal(await storedHash(), before, "password unchanged");
    assert.equal(await sessionCount(), 2, "sessions unchanged");
  }
});

test("FR-AUTH-03: the change ends other sessions and half-finished code sign-ins, with its history, together", { skip: !enabled }, async () => {
  const bcrypt = (await import("bcryptjs")).default;
  const res = await pw.changeOwnPasswordCore({ userId: U, businessId: A, current: "Old-pass-123", next: "New-pass-456", again: "New-pass-456", keepTokenHash: sha(`keep-${A}-1`) });
  assert.equal(res.ok, true, res.message);
  assert.ok(await bcrypt.compare("New-pass-456", await storedHash()));
  const [left] = await pool.query("SELECT token_hash FROM acct_sessions WHERE user_id = ?", [U]);
  assert.deepEqual(left.map((r) => r.token_hash), [sha(`keep-${A}-1`)], "only this device stays signed in");
  const [[{ c }]] = await pool.query("SELECT COUNT(*) AS c FROM acct_login_challenges WHERE user_id = ?", [U]);
  assert.equal(Number(c), 0, "half-finished code sign-ins are cancelled");
  const [[{ a }]] = await pool.query("SELECT COUNT(*) AS a FROM acct_audit_events WHERE legal_business_id = ? AND action = 'PASSWORD_CHANGED' AND subject_id = ?", [A, U]);
  assert.equal(Number(a), 1);
  // Two changes from the same present password at once: one wins, the other changes nothing.
  const two = await Promise.all(["Third-pass-789", "Fourth-pass-012"].map((n) =>
    pw.changeOwnPasswordCore({ userId: U, businessId: A, current: "New-pass-456", next: n, again: n, keepTokenHash: sha(`keep-${A}-1`) })));
  assert.equal(two.filter((r) => r.ok).length, 1, JSON.stringify(two));
  // Wrong present password, mismatch: nothing saved.
  assert.equal((await pw.changeOwnPasswordCore({ userId: U, businessId: A, current: "wrong-1234", next: "Fifth-pass-345", again: "Fifth-pass-345", keepTokenHash: "" })).ok, false);
});

test("FR-AUTH-04: sign-in history goes to the company signed in to, and only where the person has access", { skip: !enabled }, async () => {
  assert.equal(await log.logSignIn(appDb, { userId: U, businessId: B, ip: "10.0.2.1", device: "test" }), true);
  const [[{ inB }]] = await pool.query("SELECT COUNT(*) AS inB FROM acct_audit_events WHERE legal_business_id = ? AND action = 'SIGNED_IN' AND actor_user_id = ?", [B, U]);
  const [[{ inA }]] = await pool.query("SELECT COUNT(*) AS inA FROM acct_audit_events WHERE legal_business_id = ? AND action = 'SIGNED_IN' AND actor_user_id = ?", [A, U]);
  assert.equal(Number(inB), 1);
  assert.equal(Number(inA), 0, "never in the other company's history");
  assert.equal(await log.logSignIn(appDb, { userId: U, businessId: B + 2, ip: "", device: "" }), false, "no access there: nothing written");
});

test("FR-AUTH-05: sign-out removes this device's cookie even when the database fails", { skip: !enabled }, async () => {
  await sessions(`out-${A}`);
  let removed = 0;
  const end = () => appDb.execute("DELETE FROM acct_sessions WHERE token_hash = ?", [sha(`out-${A}`)]);
  assert.equal(await failingExecute(/DELETE FROM acct_sessions/, () => log.endSessionSafely(end, () => { removed += 1; })), "server-kept");
  assert.equal(removed, 1, "cookie removed although the server session could not be ended");
  // One failure then success: ended on the second try.
  let calls = 0;
  const flaky = () => (++calls === 1 ? Promise.reject(new Error("blip")) : end());
  assert.equal(await log.endSessionSafely(flaky, () => { removed += 1; }), "ended");
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM acct_sessions WHERE token_hash = ?", [sha(`out-${A}`)]);
  assert.equal(Number(n), 0);
  assert.equal(await log.endSessionSafely(null, () => { removed += 1; }), "ended", "no session cookie: still signed out");
  assert.equal(removed, 3);
});
