// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, review D26-01): a company backup really restores. Through the real generator (dumpSql) and
// the real `mysql` import into a new, separate, empty database: the owner's password is reset with the real script
// routine (scripts/reset-password.mjs), the owner can sign in (password matches, a session is saved), the
// authenticator can be set up again, the company's sales, payments, stock, books and WhatsApp history match the
// original row for row and rupee for rupee, every table with a company column holds only this company, and the safety
// triggers are back. On 568c55b / b7e8178 the import had no session, authenticator or recovery-code tables and no
// WhatsApp history, so the sign-in step failed.
// Change (21 Dec 2026, review D27, backup test coverage): every field of every row of every company table is compared
// (before: row counts and a few totals), and signing in runs the app's real code in a separate process against the
// restored database (tests/support/restore-signin.mjs: password, session, authenticator set-up, sign-in code).

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const A = 850000 + Math.floor(Math.random() * 4000) * 2, B = A + 1;
const RESTORE = `${process.env.DB_DATABASE ?? "x"}_restore_${A}`;
const EMAIL = `owner-${A}@restore.test`;
let pool, restored, dumpSql;
const connect = (database, mysql) => mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD, database, connectionLimit: 3 });

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = connect(process.env.DB_DATABASE, mysql);
  ({ dumpSql } = await import("../src/lib/backup-dump.ts"));
  const bcrypt = (await import("bcryptjs")).default;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const [id, mark] of [[A, "ALPHA"], [B, "BRAVO"]]) {
    await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [id, `Restore ${mark} ${id}`]);
    await pool.query("INSERT INTO acct_app_users (id, full_name, email, password_hash, status) VALUES (?, ?, ?, ?, 'ACTIVE')",
      [id, `Owner ${mark}`, id === A ? EMAIL : `owner-${id}@restore.test`, await bcrypt.hash("Old-pass-12345", 4)]);
    await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (?, ?, 'GROUP_OWNER')", [id, id]);
    await pool.query("INSERT INTO acct_user_totp (user_id, secret) VALUES (?, ?)", [id, `SECRET${id}`]);
    await pool.query("INSERT INTO acct_user_backup_codes (user_id, code_hash) VALUES (?, ?)", [id, `CODE${id}`]);
    await pool.query("INSERT INTO acct_sessions (user_id, token_hash, expires_at) VALUES (?, ?, NOW() + INTERVAL 1 DAY)", [id, `restore-tok-${id}`]);
    const [s] = await pool.query(`INSERT INTO acct_sales_headers (legal_business_id, division_id, branch_id, location_id, invoice_no, invoice_date, created_by, status, grand_total)
       VALUES (?, 1, 1, 1, ?, '2026-12-10', 1, 'POSTED', ?)`, [id, `INV-${mark}-${id}`, id === A ? "1234.50" : "999.00"]);
    await pool.query(`INSERT INTO acct_sales_payments (legal_business_id, division_id, sale_id, payment_no, payment_date, amount, payment_method, status, created_by)
       VALUES (?, 1, ?, ?, '2026-12-10', ?, 'CASH', 'RECORDED', 1)`, [id, s.insertId, `PAY-${mark}-${id}`, id === A ? "1000.00" : "500.00"]).catch(() => {});
    await pool.query(`INSERT INTO acct_stock_movements (legal_business_id, division_id, location_id, variant_id, movement_date, movement_type, source_type, source_id, source_line_id, quantity_change, unit_cost, total_cost, created_by)
       VALUES (?, 1, 1, 1, '2026-12-10', 'PURCHASE_RECEIPT', 'PURCHASE', ?, 1, ?, 100, ?, 1)`, [id, id, id === A ? 7 : 3, id === A ? "700.00" : "300.00"]);
    const [j] = await pool.query(`INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, journal_no, entry_date, description, created_by)
       VALUES (?, 1, ?, '2026-12-10', 'Restore test', 1)`, [id, `JV-${mark}-${id}`]);
    await pool.query(`INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, debit, credit) VALUES (?, ?, 1, 1, ?, 0), (?, ?, 2, 2, 0, ?)`,
      [j.insertId, id, id === A ? "1234.50" : "999.00", j.insertId, id, id === A ? "1234.50" : "999.00"]);
    const [m] = await pool.query(`INSERT INTO acct_whatsapp_inbox (provider_message_id, legal_business_id, phone_number_id, from_phone, status, payload_json, attempts, claimed_at)
       VALUES (?, ?, 'pn', '919876500001', 'DONE', ?, 1, NOW())`, [`wamid.restore-${id}`, id, JSON.stringify({ text: { body: `hello ${mark}` } })]);
    await pool.query("INSERT INTO acct_whatsapp_inbox_history (inbox_id, attempt, status) VALUES (?, 1, 'RECEIVED'), (?, 1, 'DONE')", [m.insertId, m.insertId]);
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");

  // Back up company A and restore it into a new, empty database with the mysql client (as phpMyAdmin Import would).
  let sql = "";
  for await (const chunk of dumpSql(pool, async () => {}, A)) sql += chunk;
  await pool.query(`DROP DATABASE IF EXISTS \`${RESTORE}\``);
  await pool.query(`CREATE DATABASE \`${RESTORE}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  const r = spawnSync("mysql", ["-h", process.env.DB_HOST, "-P", String(process.env.DB_PORT || 3306), "-u", process.env.DB_USERNAME, `-p${process.env.DB_PASSWORD}`, RESTORE],
    { input: sql, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`Restore import failed: ${r.stderr}`);
  restored = connect(RESTORE, mysql);
});

after(async () => {
  if (!enabled) return;
  await restored?.end();
  await pool.query(`DROP DATABASE IF EXISTS \`${RESTORE}\``);
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const id of [A, B]) {
    await pool.query("DELETE h FROM acct_whatsapp_inbox_history h JOIN acct_whatsapp_inbox i ON i.id = h.inbox_id WHERE i.legal_business_id = ?", [id]);
    for (const t of ["acct_whatsapp_inbox", "acct_journal_lines", "acct_journal_entries", "acct_stock_movements", "acct_sales_payments", "acct_sales_headers", "acct_user_access", "acct_audit_events"])
      await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [id]);
    for (const t of ["acct_sessions", "acct_user_totp", "acct_user_backup_codes"]) await pool.query(`DELETE FROM ${t} WHERE user_id = ?`, [id]);
    await pool.query("DELETE FROM acct_app_users WHERE id = ?", [id]);
    await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [id]);
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  await pool.end(); (await import("../src/lib/db.ts")).db.end?.();
});

const plain = (v) => (v instanceof Date ? v.toISOString() : Buffer.isBuffer(v) ? v.toString("hex") : typeof v === "bigint" ? String(v) : v);
const rowsOf = async (db, sql, params) => (await db.query(sql, params))[0].map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plain(v)]))));

test("D27 backup coverage: every field of every row of every company table is the same after the restore", { skip: !enabled }, async () => {
  const [tables] = await restored.query(
    "SELECT TABLE_NAME AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND COLUMN_NAME = 'legal_business_id' ORDER BY TABLE_NAME", [RESTORE]);
  let compared = 0;
  for (const { t } of tables) {
    const sql = `SELECT * FROM \`${t}\` WHERE legal_business_id = ? ORDER BY 1`;
    assert.deepEqual(await rowsOf(restored, sql, [A]), await rowsOf(pool, sql, [A]), `${t}: every field the same`);
    compared++;
  }
  assert.ok(compared > 50);
  // People of this company: every field but the password (replaced on purpose by the backup).
  const people = "SELECT u.* FROM acct_app_users u JOIN acct_user_access a ON a.user_id = u.id WHERE a.legal_business_id = ? ORDER BY u.id";
  const strip = (rows) => rows.map((r) => { const o = JSON.parse(r); delete o.password_hash; return JSON.stringify(o); });
  assert.deepEqual(strip(await rowsOf(restored, people, [A])), strip(await rowsOf(pool, people, [A])));
  const hist = "SELECT h.* FROM acct_whatsapp_inbox_history h JOIN acct_whatsapp_inbox i ON i.id = h.inbox_id WHERE i.legal_business_id = ? ORDER BY h.id";
  assert.deepEqual(await rowsOf(restored, hist, [A]), await rowsOf(pool, hist, [A]), "WhatsApp history, field by field");
});

test("D26-01 regression: after restoring into an empty database the owner resets the password, signs in and sets up the authenticator", { skip: !enabled }, async () => {
  for (const t of ["acct_sessions", "acct_user_totp", "acct_user_backup_codes", "acct_whatsapp_inbox_history"]) {
    const [[x]] = await restored.query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?", [RESTORE, t]);
    assert.equal(Number(x.n), 1, `${t} exists after the restore`);
  }
  const [[secrets]] = await restored.query("SELECT (SELECT COUNT(*) FROM acct_user_totp) + (SELECT COUNT(*) FROM acct_user_backup_codes) + (SELECT COUNT(*) FROM acct_sessions) AS n");
  assert.equal(Number(secrets.n), 0, "no sign-in secrets came with the backup");
  const bcrypt = (await import("bcryptjs")).default;
  const [[before]] = await restored.query("SELECT password_hash FROM acct_app_users WHERE email = ?", [EMAIL]);
  assert.equal(await bcrypt.compare("Old-pass-12345", String(before.password_hash)), false, "the old password does not work from a backup");

  const { resetPassword } = await import("../scripts/reset-password.mjs");
  const conn = await restored.getConnection();
  try {
    const done = await resetPassword(conn, EMAIL, "New-pass-12345");
    assert.equal(done.userId, A);
  } finally { conn.release(); }
  // Signing in through the app's real code, against the restored database, in its own process.
  const run = spawnSync(process.execPath, ["--import", "tsx", "--import", "./tests/support/next-headers-register.mjs", "tests/support/restore-signin.mjs", EMAIL, "New-pass-12345"], {
    encoding: "utf8", env: { ...process.env, DB_DATABASE: RESTORE, DEFAULT_BUSINESS_ID: String(A), NODE_PATH: "tests/stubs" } });
  assert.equal(run.status, 0, run.stderr);
  const got = JSON.parse(run.stdout.trim().split("\n").at(-1));
  assert.deepEqual(got, { wrongPasswordRefused: true, signedIn: true, sessionCompany: A, authenticatorSetUp: true, codeAccepted: true });
  const [[s]] = await restored.query("SELECT COUNT(*) AS n FROM acct_sessions WHERE user_id = ?", [A]);
  assert.equal(Number(s.n), 1, "the session the sign-in saved");
  const [[t]] = await restored.query("SELECT COUNT(*) AS n FROM acct_user_totp WHERE user_id = ? AND enabled_at IS NOT NULL", [A]);
  assert.equal(Number(t.n), 1, "the authenticator set up again");
});

test("D26-01: the restored company matches the original row for row; no other company is in it; the triggers are back", { skip: !enabled }, async () => {
  const [tables] = await restored.query(
    "SELECT TABLE_NAME AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND COLUMN_NAME = 'legal_business_id'", [RESTORE]);
  assert.ok(tables.length > 50, "the company tables are there");
  for (const { t } of tables) {
    const [[orig]] = await pool.query(`SELECT COUNT(*) AS n FROM \`${t}\` WHERE legal_business_id = ?`, [A]);
    const [[copy]] = await restored.query(`SELECT COUNT(*) AS n, COALESCE(SUM(legal_business_id <> ?), 0) AS others FROM \`${t}\``, [A]);
    // The password reset and the sign-in in the test above wrote their own audit lines in the restored copy.
    if (t !== "acct_audit_events") assert.equal(Number(copy.n), Number(orig.n), `${t}: same number of rows`);
    assert.equal(Number(copy.others), 0, `${t}: no other company's rows`);
  }
  const sums = async (q, db) => (await db.query(q, [A]))[0][0];
  for (const q of [
    "SELECT SUM(grand_total) AS v FROM acct_sales_headers WHERE legal_business_id = ?",
    "SELECT SUM(amount) AS v FROM acct_sales_payments WHERE legal_business_id = ?",
    "SELECT SUM(quantity_change) AS v FROM acct_stock_movements WHERE legal_business_id = ?",
    "SELECT SUM(debit) - SUM(credit) AS v, SUM(debit) AS d FROM acct_journal_lines WHERE legal_business_id = ?",
  ]) assert.deepEqual({ ...(await sums(q, restored)) }, { ...(await sums(q, pool)) }, q);
  const [[hist]] = await restored.query("SELECT COUNT(*) AS n FROM acct_whatsapp_inbox_history h JOIN acct_whatsapp_inbox i ON i.id = h.inbox_id WHERE i.legal_business_id = ?", [A]);
  assert.equal(Number(hist.n), 2, "the company's WhatsApp history came with its messages");
  const [[strays]] = await restored.query("SELECT COUNT(*) AS n FROM acct_whatsapp_inbox_history h LEFT JOIN acct_whatsapp_inbox i ON i.id = h.inbox_id WHERE i.id IS NULL");
  assert.equal(Number(strays.n), 0, "no history of another company's messages");
  const [[people]] = await restored.query("SELECT COUNT(*) AS n FROM acct_app_users WHERE id = ?", [B]);
  assert.equal(Number(people.n), 0, "company B's owner is not in A's copy");
  const [[trig]] = await restored.query("SELECT COUNT(*) AS n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?", [RESTORE]);
  const [[origTrig]] = await pool.query("SELECT COUNT(*) AS n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND EVENT_OBJECT_TABLE LIKE 'acct\\_%'");
  assert.equal(Number(trig.n), Number(origTrig.n), "the safety triggers are back");
});

// Added 21 Dec 2026 (review D27-03): on a one-company server (the restored copy holds company A only) the owner links
// the WhatsApp number once; messages held because it was not linked are given to the company, with history and audit.
test("D27-03: on a one-company server the owner links the number; held messages to it are given to the company", { skip: !enabled }, async () => {
  const { linkServerNumber, numberLink } = await import("../src/lib/whatsapp-inbox.ts");
  await restored.query("INSERT INTO acct_whatsapp_inbox (provider_message_id, legal_business_id, phone_number_id, from_phone, status, hold_reason, attempts, claimed_at) VALUES ('wamid.held-1', NULL, 'pn-server', '91', 'HELD', 'UNLINKED', 1, NOW())");
  const before = await numberLink(restored, A, "pn-server", 1);
  assert.deepEqual([before.linked, before.canLink, before.held], [null, true, 1]);
  const r = await linkServerNumber(restored, A, "pn-server", A);
  assert.deepEqual(r, { released: 1 });
  const [[m]] = await restored.query("SELECT legal_business_id, status FROM acct_whatsapp_inbox WHERE provider_message_id = 'wamid.held-1'");
  assert.deepEqual([Number(m.legal_business_id), m.status], [A, "FAILED"]);
  const [[a]] = await restored.query("SELECT COUNT(*) AS n FROM acct_audit_events WHERE legal_business_id = ? AND action = 'WHATSAPP_NUMBER_LINKED'", [A]);
  assert.equal(Number(a.n), 1);
  assert.equal((await numberLink(restored, A, "pn-server", 1)).linked, "pn-server");
});
