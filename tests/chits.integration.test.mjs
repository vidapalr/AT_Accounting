// Author: Ravi Shanker Vidapalapati
// Created (1 Jan 2027, owner 1 Jan 18:59 and 19:06 "Abhiram Chits", migration 159): chit groups through the real save
// routines and the real posting on a real test database: the owner's sheet, tickets, a lift in order with the
// set-off, members' payments (part payments, no overpaying), a double press, two lifts of the same month at once,
// the books (dues, bank, foreman income), cancelling with reversal, and cash in the drawer's closing.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const C = 1030000 + Math.floor(Math.random() * 4000) * 2;
const DIV = C, BANK = C, DRAWER = C;
const ACC = { bank: C * 10 + 1, cash: C * 10 + 2, dues: C * 10 + 3, income: C * 10 + 4 };
const R = (r) => BigInt(Math.round(r * 100));
const NL = [50000, 47500, 46000, 44000, 42000, 40000, 37000, 32500, 27500, 22500, 20000, 17500];
const actor = { id: 1, legal_business_id: C };
const key = () => `form-${randomUUID()}`;
let pool, appDb, save, data, buildLedgerDrafts, postDrafts, loadCashMovements, group, members;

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
async function balance(accountId) {
  const [r] = await pool.query(`SELECT COALESCE(SUM(l.debit - l.credit), 0) AS b FROM acct_journal_lines l JOIN acct_journal_entries j ON j.id = l.journal_entry_id
                                 WHERE l.legal_business_id = ? AND l.account_id = ? AND j.status IN ('POSTED', 'REVERSED')`, [C, accountId]);
  return R(Number(r[0].b));
}
const bankPlace = { kind: "BANK", id: BANK }, cashPlace = { kind: "CASH", id: DRAWER };
const lift = (month, memberId, extra = {}) => save.recordChitLift(pool, actor, { groupId: group, month, memberId, date: "2026-12-10", place: bankPlace, method: "BANK_TRANSFER", reference: "", opKey: key(), ...extra });
const pay = (memberId, month, amount, extra = {}) => save.recordChitReceipt(pool, actor, { groupId: group, memberId, month, date: "2026-12-05", amount: R(amount), place: bankPlace, method: "UPI", reference: "", opKey: key(), ...extra });
const refused = async (p, re) => { await assert.rejects(p, (e) => e instanceof save.ChitStop && re.test(e.message)); };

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
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [C, `Chits ${C}`]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name, status) VALUES (?, ?, 'CHT', 'Abhiram Chits', 'ACTIVE')", [DIV, C]);
  await pool.query("INSERT INTO acct_financial_years (id, legal_business_id, label, starts_on, ends_on, status) VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 'OPEN')", [C, C]);
  await pool.query(`INSERT INTO acct_accounting_periods (id, legal_business_id, fiscal_year_label, period_no, period_name, start_date, end_date, status, created_by)
                    VALUES (?, ?, '2026-27', 9, 'December 2026', '2026-12-01', '2026-12-31', 'OPEN', 1)`, [C, C]);
  for (const [id, code, type, bal] of [[ACC.bank, "1010", "ASSET", "DEBIT"], [ACC.cash, "1001", "ASSET", "DEBIT"], [ACC.dues, "1140", "ASSET", "DEBIT"], [ACC.income, "4400", "REVENUE", "CREDIT"]]) {
    await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                      VALUES (?, ?, ?, ?, ?, 'TEST', ?, 1, 'ACTIVE', 1)`, [id, C, code, `Acct ${code}`, type, bal]);
  }
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, gl_account_id, can_send)
     VALUES (?, ?, 'BUSINESS', 'Chit bank', 'Abhiram Chits', 'Canara', 'CNRB0000001', 'CURRENT', 'x', 'x', 'x', '7882', ?, 1, 'VERIFIED', 'ACTIVE', ?, 1)`, [BANK, C, `fp-chit-${C}`, ACC.bank]);
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by)
                    VALUES (?, ?, 'CC', 'Chit drawer', 'SHOP_CASH', 'Tester', ?, 1)`, [DRAWER, C, ACC.cash]);
  await pool.query("INSERT INTO acct_journal_post_sequences (legal_business_id, financial_year_id, last_number) VALUES (?, ?, 0)", [C, C]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => {
  if (!enabled) return;
  try {
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const t of ["acct_chit_receipts", "acct_chit_lifts", "acct_chit_members", "acct_chit_schedule", "acct_chit_groups", "acct_operation_keys",
      "acct_bank_accounts", "acct_cash_accounts", "acct_audit_events"])
      await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [C]).catch(() => undefined);
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  } finally { await pool.end(); await appDb.end(); }
});

test("a group on the owner's sheet: schedule, 12 tickets, and nothing lifts before every ticket is named", { skip: !enabled }, async () => {
  const g = await save.createChitGroup(pool, actor, { name: "Abhiram 5L", value: R(500000), members: 12, months: 12, startMonth: "2026-12-01", dueDay: 10, divisionId: DIV, note: null });
  group = g.id;
  assert.match(g.no, /^CHIT-\d{3}$/);
  await save.saveChitSchedule(pool, actor, group, NL.map((n, i) => ({ month: i + 1, notLifted: R(n), lifted: R(50000), payout: R(500000) })));
  await save.saveChitMembers(pool, actor, group, Array.from({ length: 11 }, (_, i) => ({ ticketNo: i + 1, name: `Member ${i + 1}`, phone: "98480 00000", isOwner: i === 0 })));
  await refused(lift(1, 0), /Name all 12 tickets/);
  await save.saveChitMembers(pool, actor, group, [{ ticketNo: 12, name: "Member 12", phone: "", isOwner: false }]);
  await refused(save.saveChitMembers(pool, actor, group, [{ ticketNo: 13, name: "X", phone: "", isOwner: false }]), /not part of this group/);
  const d = await data.loadChitGroup(pool, C, group, null);
  members = d.members;
  assert.equal(members.length, 12);
  assert.equal(members[0].isOwner, true);
  assert.equal(d.schedule[11].notLifted, R(17500));
  assert.equal(await data.loadChitGroup(pool, C, group, [DIV + 999]), null, "a person not in the division does not see it");
});

test("month 1 lifts in order; the lifter's own instalment is kept back; a double press saves once", { skip: !enabled }, async () => {
  await refused(lift(2, members[1].id), /next is month 1/);
  const k = key();
  const a = await lift(1, members[0].id, { opKey: k });
  const b = await lift(1, members[0].id, { opKey: k });
  assert.equal(a.state, "saved"); assert.equal(b.state, "already"); assert.equal(b.id, a.id);
  const [[l]] = await pool.query("SELECT payout_amount, set_off_amount, paid_amount, month_dues, foreman_income FROM acct_chit_lifts WHERE id = ?", [a.id]);
  assert.deepEqual([l.payout_amount, l.set_off_amount, l.paid_amount, l.month_dues, l.foreman_income].map(String), ["500000.00", "50000.00", "450000.00", "600000.00", "100000.00"]);
  await refused(lift(2, members[0].id), /already lifted in month 1/);
  // The same reference with a different member is not saved again as something else.
  await refused(lift(1, members[1].id, { opKey: k }), /now differs/);
});

test("payments: part payments, never more than due; the lifter's month is already paid by the set-off", { skip: !enabled }, async () => {
  await refused(pay(members[0].id, 1, 1), /already paid this month in full/);
  await pay(members[1].id, 1, 20000);
  await refused(pay(members[1].id, 1, 30001), /more than still due/);
  const k = key();
  const a = await pay(members[1].id, 1, 30000, { opKey: k });
  const b = await pay(members[1].id, 1, 30000, { opKey: k });
  assert.equal(b.state, "already"); assert.equal(b.id, a.id);
  await refused(pay(members[1].id, 13, 1), /month from 1 to 12/);
  // Cash into the drawer shows in the drawer's closing.
  await pay(members[2].id, 1, 50000, { place: cashPlace, method: "CASH" });
  await refused(pay(members[3].id, 1, 1000, { place: cashPlace, method: "UPI" }), /cash only/);
  const lines = await loadCashMovements(pool, C, DRAWER, "2026-11-30", "2026-12-31");
  assert.ok(lines.some((x) => x.direction === "IN" && x.amount === R(50000) && /Chit payment received/.test(x.label)), JSON.stringify(lines, (k, v) => (typeof v === "bigint" ? v.toString() : v)));
  const d = await data.loadChitGroup(pool, C, group, null);
  assert.equal(save.stillDue(d, members[1].id, 1).paid, R(50000));
});

test("two people lift month 2 at the same moment: one is saved, the other is refused", { skip: !enabled }, async () => {
  const both = await Promise.allSettled([lift(2, members[1].id), lift(2, members[2].id)]);
  assert.equal(both.filter((x) => x.status === "fulfilled").length, 1, JSON.stringify(both.map((x) => x.status === "rejected" ? x.reason.message : "ok")));
  assert.match(both.find((x) => x.status === "rejected").reason.message, /next is month 3/);
  const [[n]] = await pool.query("SELECT COUNT(*) AS n FROM acct_chit_lifts WHERE legal_business_id = ? AND month_no = 2 AND status = 'RECORDED'", [C]);
  assert.equal(Number(n.n), 1);
});

test("the books: dues, bank and foreman income agree with the lifts and payments; cancelling reverses", { skip: !enabled }, async () => {
  await postNow();
  const d = await data.loadChitGroup(pool, C, group, null);
  const live = d.lifts.filter((l) => l.status === "RECORDED");
  const m2 = live.find((l) => l.month === 2);
  assert.equal(m2.dues, R(50000 + 11 * 47500));
  const receipts = d.receipts.filter((r) => r.status === "RECORDED").reduce((t, r) => t + r.amount, 0n);
  assert.equal(await balance(ACC.dues), R(600000 - 50000) + (m2.dues - m2.setOff) - receipts, "dues less set-offs less payments");
  assert.equal(await balance(ACC.income), -(R(100000) + R(72500)), "foreman income 1,00,000 + 72,500");
  assert.equal(await balance(ACC.bank), -R(450000) - R(452500) + R(50000), "paid out, plus payments into the bank");
  assert.equal(await balance(ACC.cash), R(50000));
  // Month 1 cannot be cancelled while month 2 stands; a payment can, and its entry is reversed.
  const m1 = live.find((l) => l.month === 1);
  await refused(save.cancelChitLift(pool, actor, group, m1.id, "test"), /Only the latest/);
  const cashReceipt = d.receipts.find((r) => r.paidInto === "CASH");
  await save.cancelChitReceipt(pool, actor, group, cashReceipt.id, "entered twice");
  assert.equal(await balance(ACC.cash), 0n, "reversed");
  await refused(save.cancelChitReceipt(pool, actor, group, cashReceipt.id, "again"), /already cancelled/);
  await save.cancelChitLift(pool, actor, group, m2.id, "wrong member");
  assert.equal(await balance(ACC.income), -R(100000), "month 2's income reversed");
  // A corrected month 2 can be recorded again, with its own number.
  const again = await lift(2, members[3].id);
  assert.match(again.no, /-M02-2$/);
});
