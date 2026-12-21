// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, tracker 1.77): the clean start of My money and the Plans and ideas notebook, through the real
// routines (setStart, startCheck, loadPersonalMoney, addNote, updateNote, loadNotes) on a real test database
// (migration 146 applied): the start sets each account to the typed balance with one dated line that is not income
// or spending; two presses at once add it once; a later change before the start is flagged and put right; another
// owner sees nothing; a failure changes nothing; a note and its dated history are kept, only for their owner.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const B = 840000 + Math.floor(Math.random() * 4000) * 2;
const OWNER = B, OTHER = B + 1;
let pool, start, notesData, money, BANK, CARD, OTHER_ACC;
const R = (r) => BigInt(Math.round(r * 100));
const START = "2026-12-10", TODAY = "2026-12-21";

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  start = await import("../src/lib/my-money-start-data.ts");
  notesData = await import("../src/lib/plans-notebook-data.ts");
  money = await import("../src/lib/personal-money-data.ts");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [B, `My money ${B}`]);
  const acc = async (owner, name, kind, opening) => (await pool.query(
    "INSERT INTO acct_owner_accounts (legal_business_id, owner_user_id, account_name, kind, opening_balance, opening_date, status) VALUES (?, ?, ?, ?, ?, '2026-11-30', 'ACTIVE')",
    [B, owner, name, kind, opening]))[0].insertId;
  BANK = await acc(OWNER, "SBI savings", "BANK", "10000.00");
  CARD = await acc(OWNER, "HDFC card", "CREDIT_CARD", "0.00");
  OTHER_ACC = await acc(OTHER, "Someone else's", "BANK", "500.00");
  const entry = (date, kind, amount, account, category = null) => pool.query(
    "INSERT INTO acct_personal_entries (legal_business_id, owner_user_id, entry_date, kind, amount, account_id, category) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [B, OWNER, date, kind, amount, account, category]);
  await entry("2026-12-05", "EXPENSE", "500.00", BANK, "Household");     // before the start
  await entry("2026-12-08", "INCOME", "2000.00", BANK, "Rent received");  // before the start
  await entry("2026-12-06", "EXPENSE", "4000.00", CARD, "Shopping");      // card owes 4,000 before the start
  await entry("2026-12-15", "EXPENSE", "300.00", BANK, "Fuel and transport"); // after the start
});

after(async () => {
  if (!enabled) return;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of ["acct_personal_note_updates", "acct_personal_notes", "acct_personal_start_balances", "acct_personal_settings", "acct_personal_entries", "acct_owner_accounts"])
    await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [B]);
  await pool.query("DELETE FROM acct_legal_businesses WHERE id = ?", [B]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  await pool.end(); (await import("../src/lib/db.ts")).db.end?.();
});

const lines = async () => (await pool.query(
  "SELECT account_id, DATE_FORMAT(entry_date, '%Y-%m-%d') AS d, kind, amount FROM acct_personal_entries WHERE legal_business_id = ? AND kind IN ('ADJUST_IN','ADJUST_OUT') AND status = 'RECORDED' ORDER BY id", [B]))[0]
  .map((r) => [Number(r.account_id), r.d, r.kind, String(r.amount)]);

test("1.77: the start sets each account to the typed balance with one line dated the day before; it is not money in or spent", { skip: !enabled }, async () => {
  const check = await start.startCheck(pool, B, OWNER, START, TODAY);
  assert.deepEqual(check.map((r) => [r.name, r.foundNow]), [["SBI savings", R(11500)], ["HDFC card", R(-4000)]], "what My money has for the start morning");

  // Two presses at the same moment: the second waits for the first and adds nothing.
  const typed = new Map([[BANK, R(12000)], [CARD, R(4200)]]);
  const both = await Promise.all([start.setStart(pool, B, OWNER, START, TODAY, typed), start.setStart(pool, B, OWNER, START, TODAY, typed)]);
  assert.deepEqual(both.map((x) => x.added).sort(), [0, 2]);
  assert.deepEqual(await lines(), [[BANK, "2026-12-09", "ADJUST_IN", "500.00"], [CARD, "2026-12-09", "ADJUST_OUT", "200.00"]]);
  assert.equal(await start.startOf(pool, B, OWNER), START);

  const data = await money.loadPersonalMoney(pool, B, OWNER, TODAY);
  const bank = data.accounts.find((a) => a.id === BANK), card = data.accounts.find((a) => a.id === CARD);
  assert.equal(bank.balance, R(12000 - 300), "the typed start balance, then what came after");
  assert.equal(card.card.owed, R(4200));
  assert.equal(data.month.income, R(2000), "the start line is not money in");
  assert.equal(data.month.expense, R(500 + 4000 + 300), "nor spending");
  assert.ok((data.statements.get(BANK) ?? []).some((l) => l.label === "Balance set for the start"));
  const after = await start.startCheck(pool, B, OWNER, START, TODAY);
  assert.ok(after.every((r) => !r.drift), "nothing to put right");
});

test("1.77: something dated before the start changes later: flagged, and setting it again puts it right with one more line", { skip: !enabled }, async () => {
  await pool.query("UPDATE acct_owner_accounts SET opening_balance = '10100.00' WHERE id = ?", [BANK]);
  const check = await start.startCheck(pool, B, OWNER, START, TODAY);
  const bank = check.find((r) => r.accountId === BANK);
  assert.equal(bank.drift, true);
  assert.equal(bank.foundNow, R(12100));
  const again = await start.setStart(pool, B, OWNER, START, TODAY, new Map([[BANK, R(12000)]]));
  assert.equal(again.added, 1);
  assert.deepEqual((await lines()).at(-1), [BANK, "2026-12-09", "ADJUST_OUT", "100.00"]);
  assert.ok((await start.startCheck(pool, B, OWNER, START, TODAY)).every((r) => !r.drift));
  const [[row]] = await pool.query("SELECT balance, found_balance FROM acct_personal_start_balances WHERE legal_business_id = ? AND account_id = ?", [B, BANK]);
  assert.deepEqual([String(row.balance), String(row.found_balance)], ["12000.00", "12100.00"], "what was typed and what was found, kept");
});

test("1.77: another owner's account is refused and nothing is saved; another owner sees no start", { skip: !enabled }, async () => {
  const before = (await lines()).length;
  await assert.rejects(start.setStart(pool, B, OWNER, START, TODAY, new Map([[BANK, R(1)], [OTHER_ACC, R(999)]])), /not one of yours/);
  assert.equal((await lines()).length, before, "the first account's line was not left behind");
  assert.equal(await start.startOf(pool, B, OTHER), null);
});

test("1.77 Plans and ideas: a note and every change are kept with their dates; only for their owner", { skip: !enabled }, async () => {
  const id = await notesData.addNote(pool, B, OWNER, { notedOn: "2026-11-20", title: "Third branch", body: "Near the bus stand", kind: "BUSINESS", stage: "IDEA", targetDate: null });
  assert.equal(await notesData.updateNote(pool, B, OWNER, id, { notedOn: "2026-12-21", words: "Saw a shop for rent", stage: "PLANNED", targetDate: "2027-03-01" }), true);
  assert.equal(await notesData.updateNote(pool, B, OWNER, id, { notedOn: "2026-12-21", words: null, stage: "PLANNED", targetDate: "2027-03-01" }), true, "nothing changed: no history line");
  assert.equal(await notesData.updateNote(pool, B, OTHER, id, { notedOn: "2026-12-21", words: "not mine", stage: "DROPPED" }), false, "another owner cannot change it");
  const [mine] = await notesData.loadNotes(pool, B, OWNER);
  assert.equal(mine.stage, "PLANNED");
  assert.equal(mine.targetDate, "2027-03-01");
  assert.deepEqual(mine.updates.map((u) => [u.notedOn, u.from, u.to, u.words]), [
    ["2026-11-20", null, "IDEA", null],
    ["2026-12-21", "IDEA", "PLANNED", "Saw a shop for rent · Target date set to 2027-03-01"],
  ]);
  assert.deepEqual(await notesData.loadNotes(pool, B, OTHER), [], "another owner sees nothing");
});
