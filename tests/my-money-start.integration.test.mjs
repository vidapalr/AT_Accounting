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

  // Changed 21 Dec 2026 (review D28 follow-up): balances are typed for the saved start date, as on the screen.
  await start.setStartDateOnly(pool, B, OWNER, START);
  // Two presses at the same moment: the second waits for the first and adds nothing.
  const typed = new Map([[BANK, R(12000)], [CARD, R(4200)]]);
  const both = await Promise.all([start.setStart(pool, B, OWNER, START, TODAY, typed, START), start.setStart(pool, B, OWNER, START, TODAY, typed, START)]);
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
  const again = await start.setStart(pool, B, OWNER, START, TODAY, new Map([[BANK, R(12000)]]), START);
  assert.equal(again.added, 1);
  assert.deepEqual((await lines()).at(-1), [BANK, "2026-12-09", "ADJUST_OUT", "100.00"]);
  assert.ok((await start.startCheck(pool, B, OWNER, START, TODAY)).every((r) => !r.drift));
  const [[row]] = await pool.query("SELECT balance, found_balance FROM acct_personal_start_balances WHERE legal_business_id = ? AND account_id = ?", [B, BANK]);
  assert.deepEqual([String(row.balance), String(row.found_balance)], ["12000.00", "12100.00"], "what was typed and what was found, kept");
});

test("1.77: another owner's account is refused and nothing is saved; another owner sees no start", { skip: !enabled }, async () => {
  const before = (await lines()).length;
  await assert.rejects(start.setStart(pool, B, OWNER, START, TODAY, new Map([[BANK, R(1)], [OTHER_ACC, R(999)]]), START), /not one of yours/);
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

// Added 21 Dec 2026 (review D28), Ravi Shanker Vidapalapati. D28-01 and D28-02 failed on 215e01c.
test("D28-01 regression: a company backup holds only the private My money rows of the person taking it", { skip: !enabled }, async () => {
  const { dumpSql } = await import("../src/lib/backup-dump.ts");
  await notesData.addNote(pool, B, OTHER, { notedOn: "2026-12-20", title: `Private of the other owner ${B}`, body: null, kind: "PERSONAL", stage: "IDEA", targetDate: null });
  await notesData.addNote(pool, B, OWNER, { notedOn: "2026-12-20", title: `Mine ${B}`, body: null, kind: "PERSONAL", stage: "IDEA", targetDate: null });
  const take = async (person) => { let sql = ""; for await (const c of dumpSql(pool, async () => {}, B, person)) sql += c; return sql; };
  const mine = await take(OWNER);
  assert.ok(mine.includes(`Mine ${B}`), "the person's own notes are in their backup");
  assert.ok(!mine.includes(`Private of the other owner ${B}`), "another owner's notes are not");
  assert.ok(!mine.includes("Someone else's"), "nor another owner's accounts");
  assert.ok(mine.includes("SBI savings"), "the person's own accounts are");
  const nobody = await take(undefined);
  assert.ok(!nobody.includes(`Mine ${B}`) && !nobody.includes("SBI savings"), "with no person named, no private rows at all");
  assert.match(mine, /Private to one person/);
});

test("D28-02 regression: when a figure cannot be read, the start is not saved (no guessing)", { skip: !enabled }, async () => {
  const before = (await lines()).length;
  // A connection that fails reading the business money linked to accounts (as a dropped connection would).
  const failing = {
    getConnection: async () => {
      const c = await pool.getConnection();
      const real = c.execute.bind(c);
      c.execute = async (sql, params) => {
        if (/acct_cash_closings|acct_expenses|owner_account/i.test(sql) && /SELECT/i.test(sql) && !/acct_owner_accounts\s+WHERE legal_business_id = \? AND status/i.test(sql)) throw Object.assign(new Error("Lost connection"), { code: "PROTOCOL_CONNECTION_LOST" });
        return real(sql, params);
      };
      return c;
    },
  };
  await assert.rejects(start.setStart(failing, B, OWNER, START, TODAY, new Map([[BANK, R(5)]]), START), /Lost connection/);
  assert.equal((await lines()).length, before, "no correcting line saved");
  const [[row]] = await pool.query("SELECT balance FROM acct_personal_start_balances WHERE legal_business_id = ? AND account_id = ?", [B, BANK]);
  assert.equal(String(row.balance), "12000.00", "the earlier start balance is unchanged");
});

test("D28: the start date is checked under the same lock as a money save (a start changed at that moment is seen)", { skip: !enabled }, async () => {
  const { startDateProblem } = await import("../src/lib/my-money-start.ts");
  // One save changes the start to 20 Dec and is still open; another tries to add money dated 15 Dec at that moment.
  let release;
  const holding = start.withOwnerLock(pool, B, OWNER, async (conn) => {
    await conn.execute("UPDATE acct_personal_settings SET start_date = '2026-12-20' WHERE legal_business_id = ? AND owner_user_id = ?", [B, OWNER]);
    await new Promise((r) => { release = r; setTimeout(r, 400); });
    return null;
  });
  await new Promise((r) => setTimeout(r, 50));
  const entry = await start.withOwnerLock(pool, B, OWNER, async (conn, s) => startDateProblem("2026-12-15", s));
  await holding;
  assert.match(entry ?? "", /starts on 20 Dec 2026/, "the entry waited and saw the new start");
  await start.setStartDateOnly(pool, B, OWNER, START);
  void release;
});

test("D28: a loan and its money line are one save: a failure after the first leaves neither", { skip: !enabled }, async () => {
  const [[{ n: before }]] = await pool.query("SELECT COUNT(*) AS n FROM acct_personal_loans WHERE legal_business_id = ?", [B]);
  await assert.rejects(start.withOwnerLock(pool, B, OWNER, async (conn) => {
    await conn.execute("INSERT INTO acct_personal_loans (legal_business_id, owner_user_id, direction, party_name, start_date, opening_outstanding) VALUES (?, ?, 'GIVEN', 'Test friend', '2026-12-20', 0)", [B, OWNER]);
    throw new Error("the money line failed");
  }), /money line failed/);
  const [[{ n: after }]] = await pool.query("SELECT COUNT(*) AS n FROM acct_personal_loans WHERE legal_business_id = ?", [B]);
  assert.equal(Number(after), Number(before));
});

test("D28: an account opened after the start keeps its own opening figure; nothing is set for it", { skip: !enabled }, async () => {
  const [ins] = await pool.query("INSERT INTO acct_owner_accounts (legal_business_id, owner_user_id, account_name, kind, opening_balance, opening_date, status) VALUES (?, ?, 'New wallet', 'WALLET', '700.00', '2026-12-15', 'ACTIVE')", [B, OWNER]);
  const row = (await start.startCheck(pool, B, OWNER, START, TODAY)).find((r) => r.accountId === ins.insertId);
  assert.equal(row.openedAfter, true);
  const before = (await lines()).length;
  const r = await start.setStart(pool, B, OWNER, START, TODAY, new Map([[ins.insertId, R(1)]]), START);
  assert.equal(r.added, 0);
  assert.equal((await lines()).length, before);
});

test("D28: the same idea sent twice at once is saved once; a changed target date keeps the old and the new", { skip: !enabled }, async () => {
  const n = { notedOn: "2026-12-21", title: `Twice ${B}`, body: "same words", kind: "BUSINESS", stage: "IDEA", targetDate: null };
  const ids = await Promise.all([notesData.addNote(pool, B, OWNER, n), notesData.addNote(pool, B, OWNER, n)]);
  assert.equal(ids[0], ids[1]);
  const other = await notesData.addNote(pool, B, OWNER, { ...n, title: `Another ${B}` });
  assert.notEqual(other, ids[0], "a separate idea is its own");
  await notesData.updateNote(pool, B, OWNER, ids[0], { notedOn: "2026-12-21", words: null, stage: null, targetDate: "2027-01-31" });
  await notesData.updateNote(pool, B, OWNER, ids[0], { notedOn: "2026-12-22", words: null, stage: null, targetDate: "2027-02-28" });
  const note = (await notesData.loadNotes(pool, B, OWNER)).find((x) => x.id === ids[0]);
  assert.deepEqual(note.updates.map((u) => u.words).filter(Boolean), ["Target date set to 2027-01-31", "Target date changed from 2027-01-31 to 2027-02-28"]);
});

// Added 21 Dec 2026 (review D28 follow-up, D30 round): on d70aa87 balances typed for one start date were saved for
// another (the date box changed, or the start changed in another window); only the screen warned.
test("D28 follow-up: balances are saved only for the start date they were typed for", { skip: !enabled }, async () => {
  const before = (await lines()).length;
  // The date box was changed to another day while the balances (typed for START) were sent with it.
  await assert.rejects(start.setStart(pool, B, OWNER, "2026-12-05", TODAY, new Map([[BANK, R(99)]]), START), start.StartChanged);
  // The start was changed in another window after this screen showed the balances for START.
  await start.setStartDateOnly(pool, B, OWNER, "2026-12-08");
  await assert.rejects(start.setStart(pool, B, OWNER, START, TODAY, new Map([[BANK, R(99)]]), START), start.StartChanged);
  // A screen from before this check sends no date for its balances.
  await assert.rejects(start.setStart(pool, B, OWNER, START, TODAY, new Map([[BANK, R(99)]]), ""), start.StartChanged);
  assert.equal((await lines()).length, before, "nothing saved");
  await start.setStartDateOnly(pool, B, OWNER, START); // put the start back for the other tests
});

// Added 21 Dec 2026 (review D28-02 follow-up, D30 round): on d70aa87 a missing column in a business link read still
// counted as "no business money", and the start correction was saved from the incomplete figure.
test("D28-02 follow-up: a missing column in a linked read stops the start too (only a missing table means none)", { skip: !enabled }, async () => {
  const before = (await lines()).length;
  const missingColumn = {
    getConnection: async () => {
      const c = await pool.getConnection();
      const real = c.execute.bind(c);
      c.execute = async (sql, params) => {
        if (/acct_cash_closings/i.test(sql) && /SELECT/i.test(sql)) throw Object.assign(new Error("Unknown column 'c.taken_owner_account_id'"), { code: "ER_BAD_FIELD_ERROR", errno: 1054 });
        return real(sql, params);
      };
      return c;
    },
  };
  await assert.rejects(start.setStart(missingColumn, B, OWNER, START, TODAY, new Map([[BANK, R(7)]]), START), /Unknown column/);
  assert.equal((await lines()).length, before, "no correcting line saved");
});

// Added 21 Dec 2026 (review D31 / D28-02 retest): on 159c7ed a missing business table still counted as "no money".
test("D28-02 retest: a missing business table in a linked read stops the start too", { skip: !enabled }, async () => {
  const before = (await lines()).length;
  const missingTable = {
    getConnection: async () => {
      const c = await pool.getConnection();
      const real = c.execute.bind(c);
      c.execute = async (sql, params) => {
        if (/acct_cash_closings/i.test(sql) && /SELECT/i.test(sql)) throw Object.assign(new Error("Table 'acct_cash_closings' doesn't exist"), { code: "ER_NO_SUCH_TABLE", errno: 1146 });
        return real(sql, params);
      };
      return c;
    },
  };
  await assert.rejects(start.setStart(missingTable, B, OWNER, START, TODAY, new Map([[BANK, R(7)]]), START), /doesn't exist/);
  assert.equal((await lines()).length, before, "no correcting line saved");
});

// Added 21 Dec 2026 (review D31 / D28-03 retest): read through the real My money loading, with the saved start date.
test("D28-03 retest: a card bill from before the saved start is shown as 'see the card's bill', even with no correcting line", { skip: !enabled }, async () => {
  const { loadPersonalMoney } = await import("../src/lib/personal-money-data.ts");
  const [ins] = await pool.query("INSERT INTO acct_owner_accounts (legal_business_id, owner_user_id, account_name, kind, opening_balance, opening_date, bill_day, due_day, status) VALUES (?, ?, 'Axis card', 'CREDIT_CARD', '-1000.00', '2026-11-20', 1, 15, 'ACTIVE')", [B, OWNER]);
  const data = await loadPersonalMoney(pool, B, OWNER, TODAY); // start is START (10 Dec); the 1 Dec bill is before it
  const card = data.accounts.find((a) => a.id === ins.insertId).card;
  assert.equal(card.billDue, null, "no amount due worked out");
  assert.deepEqual(card.billUnknown, { billOn: "2026-12-01", dueOn: "2026-12-15" });
});
