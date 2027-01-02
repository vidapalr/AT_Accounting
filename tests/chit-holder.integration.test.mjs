// Author: Ravi Shanker Vidapalapati
// Created (2 Jan 2027, owner 2 Jan 13:31, migration 161): a chit run for the chit holder and a ticket held by our own
// division (Abhiram Textiles), through the real save routines and the real posting on a real test database:
// - only the month's fee is income; the rest is held for the chit holder (a liability), never income;
// - the fee is typed each month; a fee above the leftover, a missing fee, or a fee on a group that takes none is refused;
//   a second press with another percentage is not taken as the same lift;
// - transfers to the chit holder: never more than held, a double press saves once, two at once cannot both take the last;
//   cash transfers show in the drawer's closing; cancelling a lift is refused while transfers would exceed what is held;
// - the Textiles ticket pays and receives inside the books: no bank or drawer moves, "Chit tickets we hold" in Textiles;
// - each bank account split by division adds up to the account's balance.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const C = 1040000 + Math.floor(Math.random() * 4000) * 2;
const DIV = C, TEX = C + 1, BANK = C, DRAWER = C;
const ACC = { bank: C * 10 + 1, cash: C * 10 + 2, dues: C * 10 + 3, income: C * 10 + 4, holder: C * 10 + 5, fee: C * 10 + 6, tickets: C * 10 + 7 };
const R = (r) => BigInt(Math.round(r * 100));
const NL = [50000, 47500, 46000, 44000, 42000, 40000, 37000, 32500, 27500, 22500, 20000, 17500];
const actor = { id: 1, legal_business_id: C };
const key = () => `form-${randomUUID()}`;
let pool, appDb, save, data, buildLedgerDrafts, postDrafts, loadCashMovements, loadBankByDivision, splitByDivision, group, members;

async function postNow() {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const built = await buildLedgerDrafts(conn, C);
    assert.deepEqual(built.problems, [], "no posting problems");
    const r = await postDrafts(conn, { businessId: C, userId: 1, drafts: built.drafts, chart: built.chart, auditAction: "TEST_POSTED" });
    await conn.commit();
    return r;
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}
async function balance(accountId, divisionId) {
  const [r] = await pool.query(`SELECT COALESCE(SUM(l.debit - l.credit), 0) AS b FROM acct_journal_lines l JOIN acct_journal_entries j ON j.id = l.journal_entry_id
                                 WHERE l.legal_business_id = ? AND l.account_id = ? AND j.status IN ('POSTED', 'REVERSED')${divisionId ? " AND l.division_id = ?" : ""}`,
  [C, accountId, ...(divisionId ? [divisionId] : [])]);
  return R(Number(r[0].b));
}
const bankPlace = { kind: "BANK", id: BANK }, cashPlace = { kind: "CASH", id: DRAWER }, textiles = { kind: "OWN_DIVISION", id: TEX };
const lift = (month, memberId, extra = {}) => save.recordChitLift(pool, actor, { groupId: group, month, memberId, date: "2026-12-10", place: bankPlace, method: "BANK_TRANSFER", reference: "", opKey: key(), feePct: 100, ...extra });
const pay = (memberId, month, amount, extra = {}) => save.recordChitReceipt(pool, actor, { groupId: group, memberId, month, date: "2026-12-05", amount: R(amount), place: bankPlace, method: "UPI", reference: "", opKey: key(), ...extra });
const transfer = (amount, extra = {}) => save.recordChitHolderPayment(pool, actor, { groupId: group, date: "2026-12-12", amount: R(amount), place: bankPlace, method: "BANK_TRANSFER", reference: "", opKey: key(), ...extra });
const refused = async (p, re) => { await assert.rejects(p, (e) => e instanceof save.ChitStop && re.test(e.message), re.toString()); };

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 8 });
  appDb = (await import("../src/lib/db.ts")).db;
  save = await import("../src/lib/chit-save.ts");
  data = await import("../src/lib/chit-data.ts");
  ({ buildLedgerDrafts } = await import("../src/lib/ledger/source-events.ts"));
  ({ postDrafts } = await import("../src/lib/ledger/post-drafts.ts"));
  ({ loadCashMovements } = await import("../src/lib/cash-closing.ts"));
  ({ loadBankByDivision } = await import("../src/lib/held-by-place-data.ts"));
  ({ splitByDivision } = await import("../src/lib/bank-by-division.ts"));
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [C, `Chit holder ${C}`]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name, status) VALUES (?, ?, 'CHT', 'Abhiram Chits', 'ACTIVE'), (?, ?, 'TEX', 'Abhiram Textiles', 'ACTIVE')", [DIV, C, TEX, C]);
  await pool.query("INSERT INTO acct_financial_years (id, legal_business_id, label, starts_on, ends_on, status) VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 'OPEN')", [C, C]);
  await pool.query(`INSERT INTO acct_accounting_periods (id, legal_business_id, fiscal_year_label, period_no, period_name, start_date, end_date, status, created_by)
                    VALUES (?, ?, '2026-27', 9, 'December 2026', '2026-12-01', '2026-12-31', 'OPEN', 1)`, [C, C]);
  for (const [id, code, type, bal] of [[ACC.bank, "1010", "ASSET", "DEBIT"], [ACC.cash, "1001", "ASSET", "DEBIT"], [ACC.dues, "1140", "ASSET", "DEBIT"], [ACC.income, "4400", "REVENUE", "CREDIT"],
    [ACC.holder, "2150", "LIABILITY", "CREDIT"], [ACC.fee, "4410", "REVENUE", "CREDIT"], [ACC.tickets, "1145", "ASSET", "DEBIT"]]) {
    await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                      VALUES (?, ?, ?, ?, ?, 'TEST', ?, 1, 'ACTIVE', 1)`, [id, C, code, `Acct ${code}`, type, bal]);
  }
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, gl_account_id, can_send)
     VALUES (?, ?, 'BUSINESS', 'Current', 'Abhiram Group', 'Canara', 'CNRB0000001', 'CURRENT', 'x', 'x', 'x', '7882', ?, 1, 'VERIFIED', 'ACTIVE', ?, 1)`, [BANK, C, `fp-chh-${C}`, ACC.bank]);
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, division_id, created_by)
                    VALUES (?, ?, 'CC', 'Chit drawer', 'SHOP_CASH', 'Tester', ?, ?, 1)`, [DRAWER, C, ACC.cash, DIV]);
  // The drawer's first count (30 Nov, nothing in it), so cash can be paid out of it later.
  await pool.query(`INSERT INTO acct_cash_closings (legal_business_id, cash_account_id, closing_date, opening_amount, cash_in, cash_out, expected_amount, counted_amount, difference, closed_at, closed_by)
                    VALUES (?, ?, '2026-11-30', 0, 0, 0, 0, 0, 0, '2026-11-30 21:00:00', 1)`, [C, DRAWER]);
  await pool.query("INSERT INTO acct_journal_post_sequences (legal_business_id, financial_year_id, last_number) VALUES (?, ?, 0)", [C, C]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => {
  if (!enabled) return;
  try {
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const t of ["acct_expenses", "acct_expense_payments", "acct_document_sequences", "acct_cash_closings", "acct_chit_holder_payments", "acct_chit_receipts", "acct_chit_lifts", "acct_chit_members", "acct_chit_schedule", "acct_chit_groups", "acct_operation_keys",
      "acct_bank_accounts", "acct_cash_accounts", "acct_audit_events"])
      await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [C]).catch(() => undefined);
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  } finally { await pool.end(); await appDb.end(); }
});

test("a group run for the chit holder, with Abhiram Textiles holding ticket 2", { skip: !enabled }, async () => {
  const g = await save.createChitGroup(pool, actor, { name: "Holder 5L", value: R(500000), members: 12, months: 12, startMonth: "2026-12-01", dueDay: 10, divisionId: DIV, note: null, runFor: "HOLDER" });
  group = g.id;
  await save.saveChitSchedule(pool, actor, group, NL.map((n, i) => ({ month: i + 1, notLifted: R(n), lifted: R(50000), payout: R(500000) })));
  const rows = Array.from({ length: 12 }, (_, i) => ({ ticketNo: i + 1, name: i === 1 ? "Abhiram Textiles" : `Member ${i + 1}`, phone: "", isOwner: false, heldBy: i === 1 ? TEX : null }));
  await refused(save.saveChitMembers(pool, actor, group, rows.map((r) => (r.ticketNo === 2 ? { ...r, heldBy: DIV } : r))), /chit's own division cannot hold/);
  await refused(save.saveChitMembers(pool, actor, group, rows.map((r) => (r.ticketNo === 2 ? { ...r, isOwner: true } : r))), /either yours or held by a division/);
  await refused(save.saveChitMembers(pool, actor, group, rows.map((r) => (r.ticketNo === 2 ? { ...r, heldBy: C + 999 } : r))), /cannot be used/);
  await save.saveChitMembers(pool, actor, group, rows);
  const d = await data.loadChitGroup(pool, C, group, null);
  members = d.members;
  assert.equal(d.group.runFor, "HOLDER");
  assert.equal(members[1].heldByDivisionId, TEX);
  assert.equal(members[0].heldByDivisionId, null);
});

test("month 1: the fee % is typed; only the fee is income, the rest is held for the chit holder", { skip: !enabled }, async () => {
  await refused(lift(1, members[0].id, { feePct: null }), /fee percentage/);
  await refused(lift(1, members[0].id, { feePct: 3000 }), /more than this month's leftover/); // 30% = 1,50,000 > 1,00,000
  await refused(lift(1, members[1].id), /inside the books/); // Textiles' ticket cannot be paid from the bank
  await refused(lift(1, members[0].id, { place: textiles, method: "IN_BOOKS" }), /Only a ticket held by our own division/);
  const k = key();
  const a = await lift(1, members[0].id, { opKey: k });
  assert.equal(a.state, "saved");
  await refused(lift(1, members[0].id, { opKey: k, feePct: 200 }), /now differs \(.*fee/); // same press, another percentage
  assert.equal((await lift(1, members[0].id, { opKey: k })).state, "already");
  const [[l]] = await pool.query("SELECT foreman_income, fee_amount, holder_amount FROM acct_chit_lifts WHERE id = ?", [a.id]);
  assert.deepEqual([l.foreman_income, l.fee_amount, l.holder_amount].map(String), ["100000.00", "5000.00", "95000.00"]);
  await refused(save.saveChitRunFor(pool, actor, group, "OWN"), /cannot change now/);
});

test("Textiles' ticket pays inside the books; a bank payment for it is refused, and its division cannot change now", { skip: !enabled }, async () => {
  await refused(pay(members[1].id, 1, 50000), /inside the books/);
  const r = await pay(members[1].id, 1, 50000, { place: textiles, method: "IN_BOOKS" });
  assert.equal(r.state, "saved");
  await refused(pay(members[2].id, 1, 50000, { place: textiles, method: "IN_BOOKS" }), /Only a ticket held by our own division/);
  const rows = members.map((m) => ({ ticketNo: m.ticketNo, name: m.name, phone: "", isOwner: false, heldBy: m.heldByDivisionId }));
  await refused(save.saveChitMembers(pool, actor, group, rows.map((x) => (x.ticketNo === 2 ? { ...x, heldBy: null } : x))), /cannot change now/);
  await pay(members[2].id, 1, 50000); // an outside member through the bank
});

test("transfers to the chit holder: not more than held; a double press and two at once save once", { skip: !enabled }, async () => {
  await refused(transfer(95000.01), /more than is held/);
  const k = key();
  const a = await transfer(40000, { opKey: k });
  assert.equal((await transfer(40000, { opKey: k })).state, "already");
  assert.equal((await transfer(40000, { opKey: k })).id, a.id);
  const both = await Promise.allSettled([transfer(55000), transfer(55000)]);
  assert.equal(both.filter((x) => x.status === "fulfilled").length, 1, JSON.stringify(both.map((x) => x.status === "rejected" ? x.reason.message : "ok")));
  assert.match(both.find((x) => x.status === "rejected").reason.message, /Nothing is held|more than is held/);
  const d = await data.loadChitGroup(pool, C, group, null);
  assert.equal(d.transfers.filter((t) => t.status === "RECORDED").reduce((s, t) => s + t.amount, 0n), R(95000));
});

test("the books: fee is income, the holder's share is a liability, Textiles' ticket never touches the bank", { skip: !enabled }, async () => {
  await postNow();
  assert.equal(await balance(ACC.fee), -R(5000), "fee income");
  assert.equal(await balance(ACC.income), 0n, "no foreman income for a chit run for the holder");
  assert.equal(await balance(ACC.holder), 0n, "95,000 held, 95,000 transferred");
  assert.equal(await balance(ACC.tickets, TEX), R(50000), "Textiles paid 50,000 into its ticket, inside the books");
  assert.equal(await balance(ACC.bank), -R(450000) + R(50000) - R(95000), "paid to the lifter, member 3 paid in, transfers out; nothing for Textiles");
  assert.equal(await balance(ACC.dues), R(600000 - 50000) - R(50000) - R(50000), "dues less set-off less two payments");
  // Cancelling the lift now would leave more transferred than held.
  const d = await data.loadChitGroup(pool, C, group, null);
  const m1 = d.lifts.find((l) => l.month === 1 && l.status === "RECORDED");
  await refused(save.cancelChitLift(pool, actor, group, m1.id, "test"), /Cancel a transfer first/);
});

test("each bank account split by division adds up to its balance", { skip: !enabled }, async () => {
  const { lines, divisionNames } = await loadBankByDivision(C, "2026-12-31", pool);
  const split = splitByDivision(lines, divisionNames);
  const bank = split.find((a) => a.accountId === ACC.bank);
  assert.ok(bank, JSON.stringify(split, (k, v) => (typeof v === "bigint" ? v.toString() : v)));
  assert.equal(bank.total, await balance(ACC.bank));
  assert.equal(bank.parts.find((p) => p.divisionId === DIV)?.held, bank.total, "every chit movement is the chit division's");
  assert.ok(!bank.parts.some((p) => p.divisionId === TEX), "Textiles' ticket moved no bank money");
});

test("Textiles lifts month 2 inside the books; a cash transfer shows in the drawer's closing", { skip: !enabled }, async () => {
  const r = await lift(2, members[1].id, { place: textiles, method: "IN_BOOKS", feePct: 0 });
  assert.equal(r.state, "saved");
  await pay(members[3].id, 1, 50000, { place: cashPlace, method: "CASH" });
  await transfer(1000, { place: cashPlace, method: "CASH" });
  await postNow();
  const m2 = (await data.loadChitGroup(pool, C, group, null)).lifts.find((l) => l.month === 2 && l.status === "RECORDED");
  assert.equal(m2.paidFrom, "OWN_DIVISION");
  assert.equal(m2.fee, 0n);
  assert.equal(await balance(ACC.tickets, TEX), R(50000) - (R(500000) - R(47500)), "Textiles received 4,52,500 inside the books");
  assert.equal(await balance(ACC.bank), -R(450000) + R(50000) - R(95000), "the bank did not move for Textiles' lift");
  const lines = await loadCashMovements(pool, C, DRAWER, "2026-11-30", "2026-12-31");
  assert.ok(lines.some((x) => x.direction === "OUT" && x.amount === R(1000) && /chit holder/.test(x.label)), JSON.stringify(lines, (k, v) => (typeof v === "bigint" ? v.toString() : v)));
  // The holder's money: 95,000 (month 1) + month 2's leftover; 96,000 transferred.
  const d = await data.loadChitGroup(pool, C, group, null);
  assert.equal(await balance(ACC.holder), -(R(95000) + m2.holder - R(96000)));
  // Cancelling a cash transfer reverses it.
  const cashT = d.transfers.find((t) => t.paidFrom === "CASH");
  await save.cancelChitHolderPayment(pool, actor, group, cashT.id, "test");
  await refused(save.cancelChitHolderPayment(pool, actor, group, cashT.id, "again"), /already cancelled/);
  assert.equal(await balance(ACC.holder), -(R(95000) + m2.holder - R(95000)));
});

test("a group whose leftover is our income takes no fee", { skip: !enabled }, async () => {
  const g = await save.createChitGroup(pool, actor, { name: "Own 2", value: R(100000), members: 2, months: 2, startMonth: "2026-12-01", dueDay: 10, divisionId: DIV, note: null });
  await save.saveChitSchedule(pool, actor, g.id, [1, 2].map((m) => ({ month: m, notLifted: R(50000), lifted: R(55000), payout: R(100000) })));
  await save.saveChitMembers(pool, actor, g.id, [1, 2].map((t) => ({ ticketNo: t, name: `O${t}`, phone: "", isOwner: false })));
  const d = await data.loadChitGroup(pool, C, g.id, null);
  await refused(save.recordChitLift(pool, actor, { groupId: g.id, month: 1, memberId: d.members[0].id, date: "2026-12-10", place: bankPlace, method: "UPI", reference: "", opKey: key(), feePct: 100 }), /takes no fee/);
  await refused(save.recordChitHolderPayment(pool, actor, { groupId: g.id, date: "2026-12-12", amount: R(1), place: bankPlace, method: "UPI", reference: "", opKey: key() }), /not run for a chit holder/);
});

// 2 Jan 2027 (owner 14:29, division dashboards): spending by kind for one division counts only that division's lines.
test("spending by kind for one division only", { skip: !enabled }, async () => {
  const { getExpenseBreakdown } = await import("../src/lib/reports/report-data.ts");
  const EXP = C * 10 + 8;
  await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                    VALUES (?, ?, '6000', 'Rent', 'EXPENSE', 'TEST', 'DEBIT', 1, 'ACTIVE', 1)`, [EXP, C]);
  const [j] = await pool.query(`INSERT INTO acct_journal_entries (legal_business_id, journal_no, financial_year_id, accounting_period_id, entry_date, description, source_type, source_id, status, created_by)
                                VALUES (?, ?, ?, ?, '2026-12-15', 'Rent test', 'MANUAL', NULL, 'DRAFT', 1)`, [C, `JT-${C}`, C, C]);
  await pool.query(`INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, division_id, branch_id, description, debit, credit)
                    VALUES (?, ?, 1, ?, ?, NULL, 'rent chits', 3000, 0), (?, ?, 2, ?, ?, NULL, 'rent textiles', 7000, 0), (?, ?, 3, ?, NULL, NULL, 'paid', 0, 10000)`,
  [j.insertId, C, EXP, DIV, j.insertId, C, EXP, TEX, j.insertId, C, ACC.bank]);
  await pool.query("UPDATE acct_journal_entries SET status = 'POSTED', posted_at = NOW(), posted_by = 1 WHERE id = ?", [j.insertId]);
  const chitsOnly = await getExpenseBreakdown(pool, C, "2026-12-01", "2026-12-31", DIV);
  const all = await getExpenseBreakdown(pool, C, "2026-12-01", "2026-12-31");
  assert.deepEqual(chitsOnly.filter((e) => e.code === "6000").map((e) => e.amount), [300000n]);
  assert.deepEqual(all.filter((e) => e.code === "6000").map((e) => e.amount), [1000000n]);
  // A posted journal cannot be deleted (immutable): it is left; this company's figures are only for this test.
});

// Regression (2 Jan 2027, owner 17:15 "the pages are not loading"): on live the bank and cash tables keep their names in
// different text collations; the first version joined the two names in one SQL UNION and MariaDB refused it, so the
// division dashboard and Bank balance by division failed. Here the drawer name is given another collation for the test.
test("bank by division works when the bank and cash tables use different text collations", { skip: !enabled }, async () => {
  const [[col]] = await pool.query(
    `SELECT COLLATION_NAME AS c, IS_NULLABLE AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'acct_cash_accounts' AND COLUMN_NAME = 'cash_name'`);
  const [[bankCol]] = await pool.query(
    `SELECT COLLATION_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'acct_bank_accounts' AND COLUMN_NAME = 'bank_name'`);
  const other = bankCol.c === "utf8mb4_unicode_ci" ? "utf8mb4_general_ci" : "utf8mb4_unicode_ci";
  await pool.query(`ALTER TABLE acct_cash_accounts MODIFY cash_name VARCHAR(150) CHARACTER SET utf8mb4 COLLATE ${other} NOT NULL`);
  try {
    const { lines, divisionNames } = await loadBankByDivision(C, "2026-12-31", pool);
    const split = splitByDivision(lines, divisionNames);
    assert.ok(split.some((a) => a.accountId === ACC.bank && a.accountName.startsWith("Canara")));
    assert.ok(split.some((a) => a.accountId === ACC.cash && a.accountName === "Cash: Chit drawer"));
  } finally {
    await pool.query(`ALTER TABLE acct_cash_accounts MODIFY cash_name VARCHAR(150) CHARACTER SET utf8mb4 COLLATE ${col.c} ${col.n === "YES" ? "NULL" : "NOT NULL"}`);
  }
});


// 2 Jan 2027 (owner 19:33 "all the expenses from chit holder"): an expense for a chitti run for the chit holder comes out
// of the holder's money: booked to 2150 (not a business expense), "still to transfer" drops by it, a transfer cannot
// take it, it cannot be a set-up cost, and who the chitti is run for can no longer change.
test("a chitti run for the chit holder pays its expenses from the holder's money", { skip: !enabled }, async () => {
  const expense = await import("../src/lib/expense-create.ts");
  const { holderBalance } = await import("../src/lib/chit.ts");
  await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                    VALUES (?, ?, '2200', 'Accrued expenses', 'LIABILITY', 'TEST', 'CREDIT', 1, 'ACTIVE', 1)`, [C * 10 + 9, C]);
  const form = (x) => {
    const f = new FormData();
    const v = { submit_token: randomUUID(), amount: "700", expense_date: "2026-12-20", category: "TRANSPORT", description: "Registration", payee_name: "Office",
      allocation_level: "DIVISION", division_id: String(DIV), mode: "CONFIRMED", chit_group_id: String(group), ...x };
    for (const [k, val] of Object.entries(v)) f.set(k, val);
    return f;
  };
  const run = (f) => expense.createExpenseCore({ ...actor, role: "GROUP_OWNER" }, f, { activeDivisionId: DIV }).then(() => "", (e) => (e instanceof expense.ExpenseOutcome ? e.url : `threw ${e.message}`));
  assert.match(await run(form({ is_setup_cost: "1" })), /result=chit-holder-kind/);
  assert.match(await run(form({})), /result=created/);
  const before = await data.loadChitGroup(pool, C, group, null);
  const bal = holderBalance(before.lifts, before.transfers, before.expenses);
  assert.equal(bal.charged, R(700));
  const heldBefore = await balance(ACC.holder);
  await postNow();
  assert.equal(await balance(ACC.holder), heldBefore + R(700), "the holder's money goes down by the expense");
  const [[biz]] = await pool.query(`SELECT COUNT(*) AS n FROM acct_journal_lines l JOIN acct_chart_of_accounts a ON a.id = l.account_id
                                     WHERE l.legal_business_id = ? AND a.account_type = 'EXPENSE' AND l.description LIKE '%charged to the chit holder%'`, [C]);
  assert.equal(Number(biz.n), 0, "never a business expense");
  // A transfer cannot take the expense's share.
  if (bal.left > 0n) await refused(transfer(Number(bal.left + 1n) / 100), /more than is held/);
  await refused(save.saveChitRunFor(pool, actor, group, "OWN"), /cannot change now/);
});
