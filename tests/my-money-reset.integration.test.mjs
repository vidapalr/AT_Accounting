// Author: Ravi Shanker Vidapalapati
// Created (31 Dec 2026, owner 31 Dec 12:19 "clear all the details in my money"): "Start My money again" through the
// real routine on a real test database. Only the signed-in owner's My money records in this company are removed, all
// together or none; a private copy is kept first; the accounts list, Owner money entries, another owner's records and
// another company's records stay; the wrong words or a failure part-way remove nothing; a second press finds nothing.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 9800000 + Math.floor(Math.random() * 100000) * 2, B2 = B + 1;
const U = B * 10, U2 = U + 1;
let pool, appDb, reset;

const PERSONAL = ["acct_personal_note_updates", "acct_personal_start_balances", "acct_personal_entries", "acct_personal_form16",
  "acct_personal_investments", "acct_personal_loans", "acct_personal_notes", "acct_personal_settings"];

async function seed(biz, owner) {
  await pool.query("INSERT INTO acct_personal_settings (legal_business_id, owner_user_id, start_date) VALUES (?, ?, '2026-12-01')", [biz, owner]);
  const [n] = await pool.query("INSERT INTO acct_personal_notes (legal_business_id, owner_user_id, noted_on, title) VALUES (?, ?, '2026-12-02', 'Idea')", [biz, owner]);
  await pool.query("INSERT INTO acct_personal_note_updates (note_id, legal_business_id, owner_user_id, noted_on, words) VALUES (?, ?, ?, '2026-12-03', 'more')", [n.insertId, biz, owner]);
  await pool.query("INSERT INTO acct_personal_loans (legal_business_id, owner_user_id, direction, party_name, start_date) VALUES (?, ?, 'TAKEN', 'Bank', '2026-12-01')", [biz, owner]);
  await pool.query("INSERT INTO acct_personal_investments (legal_business_id, owner_user_id, kind, name) VALUES (?, ?, 'FD', 'FD 1')", [biz, owner]);
  await pool.query("INSERT INTO acct_personal_entries (legal_business_id, owner_user_id, entry_date, kind, amount) VALUES (?, ?, '2026-12-05', 'EXPENSE', 250.50)", [biz, owner]);
  await pool.query("INSERT INTO acct_personal_start_balances (legal_business_id, owner_user_id, account_id, start_date, balance, found_balance) VALUES (?, ?, 1, '2026-12-01', 500, 0)", [biz, owner]);
  await pool.query("INSERT INTO acct_personal_form16 (legal_business_id, owner_user_id, tax_year, employer_name) VALUES (?, ?, 2026, 'Employer')", [biz, owner]);
}
const counts = async (biz, owner) => {
  const out = {};
  for (const t of PERSONAL) out[t] = Number((await pool.query(`SELECT COUNT(*) AS n FROM ${t} WHERE legal_business_id = ? AND owner_user_id = ?`, [biz, owner]))[0][0].n);
  return out;
};
const all = (n) => Object.fromEntries(PERSONAL.map((t) => [t, n]));
const history = async () => (await pool.query("SELECT subject_type, details_json FROM acct_personal_history WHERE legal_business_id = ? AND owner_user_id = ? AND action = 'MY_MONEY_STARTED_AGAIN' ORDER BY id", [B, U]))[0];

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  appDb = (await import("../src/lib/db.ts")).db;
  reset = await import("../src/lib/my-money-reset.ts");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const biz of [B, B2]) await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [biz, `MM reset ${biz}`]);
  for (const id of [U, U2]) await pool.query("INSERT INTO acct_app_users (id, full_name, email, password_hash, status) VALUES (?, 'O', ?, 'x', 'ACTIVE')", [id, `mmr-${id}@t.test`]);
  await pool.query("INSERT INTO acct_owner_accounts (legal_business_id, account_name, owner_user_id, opening_balance, opening_date) VALUES (?, 'My SBI', ?, 27119.18, '2026-12-01'), (?, 'Their bank', ?, 500, '2026-12-01')", [B, U, B, U2]);
  await seed(B, U); await seed(B, U2); await seed(B2, U);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});

after(async () => {
  if (!enabled) return;
  try {
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const t of [...PERSONAL, "acct_personal_history", "acct_owner_accounts"]) await pool.query(`DELETE FROM ${t} WHERE legal_business_id IN (?, ?)`, [B, B2]).catch(() => undefined);
    await pool.query("DELETE FROM acct_app_users WHERE id IN (?, ?)", [U, U2]).catch(() => undefined);
    await pool.query("DELETE FROM acct_legal_businesses WHERE id IN (?, ?)", [B, B2]).catch(() => undefined);
  } finally {
    await pool.end();
    await appDb.end();
  }
});

test("wrong words, or a failure part-way: nothing is removed and no copy is written", { skip: !enabled }, async () => {
  assert.deepEqual(await reset.startMyMoneyAgain(appDb, { businessId: B, ownerId: U, typed: "start" }), { ok: false, why: "words" });
  const real = appDb.getConnection;
  appDb.getConnection = async function () {
    const c = await real.call(appDb);
    const ex = c.execute, rel = c.release;
    c.execute = function (sql, p) { return /DELETE FROM acct_personal_loans/.test(String(sql)) ? Promise.reject(Object.assign(new Error("lost (test)"), { code: "PROTOCOL_CONNECTION_LOST" })) : ex.call(c, sql, p); };
    c.release = function () { c.execute = ex; c.release = rel; return rel.call(c); };
    return c;
  };
  try {
    assert.deepEqual(await reset.startMyMoneyAgain(appDb, { businessId: B, ownerId: U, typed: "start again" }), { ok: false, why: "failed" });
  } finally { appDb.getConnection = real; }
  assert.deepEqual(await counts(B, U), all(1), "everything still there");
  assert.equal((await history()).length, 0, "no copy left behind by a failed run");
});

test("the owner's own records in this company are removed together, with a private copy; nothing else is touched", { skip: !enabled }, async () => {
  const res = await reset.startMyMoneyAgain(appDb, { businessId: B, ownerId: U, typed: " Start Again " });
  assert.equal(res.ok, true);
  assert.equal(res.removed.reduce((a, r) => a + r.rows, 0), 9, "8 kinds of records and 1 account opening balance");
  assert.deepEqual(await counts(B, U), all(0), "all of this owner's My money in this company");
  assert.deepEqual(await counts(B, U2), all(1), "another owner's records stay");
  assert.deepEqual(await counts(B2, U), all(1), "another company's records stay");
  const [[{ acc }]] = await pool.query("SELECT COUNT(*) AS acc FROM acct_owner_accounts WHERE legal_business_id = ? AND owner_user_id = ?", [B, U]);
  assert.equal(Number(acc), 1, "the accounts list stays");
  // Owner 31 Dec 13:34: the opening balance is set to zero (it kept the old balance showing); another owner's stays.
  const [[mine]] = await pool.query("SELECT opening_balance, opening_date FROM acct_owner_accounts WHERE legal_business_id = ? AND owner_user_id = ?", [B, U]);
  assert.equal(String(mine.opening_balance), "0.00");
  assert.equal(mine.opening_date, null);
  const [[theirs]] = await pool.query("SELECT opening_balance FROM acct_owner_accounts WHERE legal_business_id = ? AND owner_user_id = ?", [B, U2]);
  assert.equal(String(theirs.opening_balance), "500.00");
  const h = await history();
  assert.equal(h.filter((r) => r.subject_type === "PERSONAL_COPY").length, 9, "one copy line per kind, and the opening balances");
  const openings = h.map((r) => JSON.parse(r.details_json)).find((d) => String(d.table).startsWith("acct_owner_accounts"));
  assert.equal(String(openings.rows[0].opening_balance), "27119.18", "the old opening balance is in the copy");
  const entries = h.map((r) => JSON.parse(r.details_json)).find((d) => d.table === "acct_personal_entries");
  assert.equal(entries.rows.length, 1);
  assert.equal(String(entries.rows[0].amount), "250.50", "the copy keeps the exact figures");
  const summary = JSON.parse(h.find((r) => r.subject_type === "PERSONAL_ALL").details_json);
  // Changed 1 Jan 2027 (My money Year statements): "earlier income lines" (file 157) are one more kind: 10, was 9.
  assert.equal(summary.removed.length, 10);
  assert.ok(summary.removed.some((r) => r.label === "earlier income lines"));
  // A second press: nothing left to remove.
  const again = await reset.startMyMoneyAgain(appDb, { businessId: B, ownerId: U, typed: "START AGAIN" });
  assert.equal(again.ok && again.removed.every((r) => r.rows === 0), true);
});
