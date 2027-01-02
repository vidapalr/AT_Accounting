// Author: Ravi Shanker Vidapalapati
// Created (2 Jan 2027, owner 2 Jan 18:02, migration 162): cancelling a chitti that did not start, money returned to
// members, member details (Aadhaar last 4 only, PAN encrypted) and expenses for a chitti, through the real routines
// and posting on a real test database:
// - cancelling is refused while a member has money paid in; a refund above what was paid in, a double press and two
//   refunds of the last of a member's money at once save once; a cash refund shows in the drawer's closing; our own
//   division's ticket gets its money back inside the books; cancelling a payment already refunded is refused; a
//   cancelled refund is reversed; the books end with the dues, bank and ticket accounts back at zero; once cancelled,
//   no payment, lift or refund is taken;
// - member details: a wrong PAN or Aadhaar is refused; a full Aadhaar number keeps only its last 4 digits; the PAN is
//   saved encrypted with a masked hint and can be removed;
// - an expense names its chitti only in the chitti's division, and the chitti's statement lists it.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BANK_ENCRYPTION_KEY ??= "a".repeat(64); // the test server's key (the live server has its own)
const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const C = 1070000 + Math.floor(Math.random() * 4000) * 2;
const DIV = C, TEX = C + 1, BANK = C, DRAWER = C;
const ACC = { bank: C * 10 + 1, cash: C * 10 + 2, dues: C * 10 + 3, income: C * 10 + 4, tickets: C * 10 + 7 };
const R = (r) => BigInt(Math.round(r * 100));
const actor = { id: 1, legal_business_id: C, role: "GROUP_OWNER" };
const key = () => `form-${randomUUID()}`;
let pool, appDb, save, data, buildLedgerDrafts, postDrafts, loadCashMovements, expense, group, members;

async function postNow() {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const built = await buildLedgerDrafts(conn, C);
    assert.deepEqual(built.problems, [], "no posting problems");
    await postDrafts(conn, { businessId: C, userId: 1, drafts: built.drafts, chart: built.chart, auditAction: "TEST_POSTED" });
    await conn.commit();
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}
async function balance(accountId, divisionId) {
  const [r] = await pool.query(`SELECT COALESCE(SUM(l.debit - l.credit), 0) AS b FROM acct_journal_lines l JOIN acct_journal_entries j ON j.id = l.journal_entry_id
                                 WHERE l.legal_business_id = ? AND l.account_id = ? AND j.status IN ('POSTED', 'REVERSED')${divisionId ? " AND l.division_id = ?" : ""}`,
  [C, accountId, ...(divisionId ? [divisionId] : [])]);
  return R(Number(r[0].b));
}
const bankPlace = { kind: "BANK", id: BANK }, cashPlace = { kind: "CASH", id: DRAWER }, textiles = { kind: "OWN_DIVISION", id: TEX };
const pay = (memberId, amount, extra = {}) => save.recordChitReceipt(pool, actor, { groupId: group, memberId, month: 1, date: "2026-12-05", amount: R(amount), place: bankPlace, method: "UPI", reference: "", opKey: key(), ...extra });
const refund = (memberId, amount, extra = {}) => save.recordChitRefund(pool, actor, { groupId: group, memberId, date: "2026-12-08", amount: R(amount), place: bankPlace, method: "UPI", reference: "", opKey: key(), ...extra });
const refused = async (p, re) => { await assert.rejects(p, (e) => e instanceof save.ChitStop && re.test(e.message), re.toString()); };
const load = () => data.loadChitGroup(pool, C, group, null);

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 8 });
  appDb = (await import("../src/lib/db.ts")).db;
  save = await import("../src/lib/chit-save.ts");
  data = await import("../src/lib/chit-data.ts");
  expense = await import("../src/lib/expense-create.ts");
  ({ buildLedgerDrafts } = await import("../src/lib/ledger/source-events.ts"));
  ({ postDrafts } = await import("../src/lib/ledger/post-drafts.ts"));
  ({ loadCashMovements } = await import("../src/lib/cash-closing.ts"));
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [C, `Chit cancel ${C}`]);
  await pool.query("INSERT INTO acct_divisions (id, legal_business_id, code, name, status) VALUES (?, ?, 'CHT', 'Abhiram Chits', 'ACTIVE'), (?, ?, 'TEX', 'Abhiram Textiles', 'ACTIVE')", [DIV, C, TEX, C]);
  await pool.query("INSERT INTO acct_financial_years (id, legal_business_id, label, starts_on, ends_on, status) VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 'OPEN')", [C, C]);
  await pool.query(`INSERT INTO acct_accounting_periods (id, legal_business_id, fiscal_year_label, period_no, period_name, start_date, end_date, status, created_by)
                    VALUES (?, ?, '2026-27', 9, 'December 2026', '2026-12-01', '2026-12-31', 'OPEN', 1)`, [C, C]);
  for (const [id, code, type, bal] of [[ACC.bank, "1010", "ASSET", "DEBIT"], [ACC.cash, "1001", "ASSET", "DEBIT"], [ACC.dues, "1140", "ASSET", "DEBIT"], [ACC.income, "4400", "REVENUE", "CREDIT"], [ACC.tickets, "1145", "ASSET", "DEBIT"]]) {
    await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                      VALUES (?, ?, ?, ?, ?, 'TEST', ?, 1, 'ACTIVE', 1)`, [id, C, code, `Acct ${code}`, type, bal]);
  }
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, gl_account_id, can_send)
     VALUES (?, ?, 'BUSINESS', 'Current', 'Abhiram Group', 'Canara', 'CNRB0000001', 'CURRENT', 'x', 'x', 'x', '7882', ?, 1, 'VERIFIED', 'ACTIVE', ?, 1)`, [BANK, C, `fp-chc-${C}`, ACC.bank]);
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, division_id, created_by)
                    VALUES (?, ?, 'CC', 'Chit drawer', 'SHOP_CASH', 'Tester', ?, ?, 1)`, [DRAWER, C, ACC.cash, DIV]);
  await pool.query(`INSERT INTO acct_cash_closings (legal_business_id, cash_account_id, closing_date, opening_amount, cash_in, cash_out, expected_amount, counted_amount, difference, closed_at, closed_by)
                    VALUES (?, ?, '2026-11-30', 0, 0, 0, 0, 0, 0, '2026-11-30 21:00:00', 1)`, [C, DRAWER]);
  await pool.query("INSERT INTO acct_journal_post_sequences (legal_business_id, financial_year_id, last_number) VALUES (?, ?, 0)", [C, C]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => {
  if (!enabled) return;
  try {
    await pool.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const t of ["acct_cash_closings", "acct_chit_refunds", "acct_chit_receipts", "acct_chit_lifts", "acct_chit_members", "acct_chit_schedule", "acct_chit_groups", "acct_operation_keys",
      "acct_expense_payments", "acct_expenses", "acct_document_sequences", "acct_bank_accounts", "acct_cash_accounts", "acct_audit_events"])
      await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [C]).catch(() => undefined);
    await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  } finally { await pool.end(); await appDb.end(); }
});

test("a chitti with three members paid in (bank, cash, and Abhiram Textiles inside the books)", { skip: !enabled }, async () => {
  const g = await save.createChitGroup(pool, actor, { name: "Not started", value: R(150000), members: 3, months: 3, startMonth: "2026-12-01", dueDay: 10, divisionId: DIV, note: null });
  group = g.id;
  await save.saveChitSchedule(pool, actor, group, [1, 2, 3].map((m) => ({ month: m, notLifted: R(50000), lifted: R(55000), payout: R(150000) })));
  await save.saveChitMembers(pool, actor, group, [1, 2, 3].map((t) => ({ ticketNo: t, name: t === 3 ? "Abhiram Textiles" : `Member ${t}`, phone: "", isOwner: false, heldBy: t === 3 ? TEX : null })));
  members = (await load()).members;
  await pay(members[0].id, 50000);
  await pay(members[1].id, 20000, { place: cashPlace, method: "CASH" });
  await pay(members[2].id, 50000, { place: textiles, method: "IN_BOOKS" });
  await refused(save.cancelChitGroup(pool, actor, group, "not enough members"), /Return the money first: Member 1 ₹50,000, Member 2 ₹20,000, Abhiram Textiles ₹50,000/);
});

test("money returned: not more than paid in; a double press and two at once save once; cash in the closing; Textiles inside the books", { skip: !enabled }, async () => {
  await refused(refund(members[0].id, 50000.01), /more than this member paid in/);
  await refused(refund(members[0].id, 100, { place: textiles, method: "IN_BOOKS" }), /Only a ticket held by our own division/);
  await refused(refund(members[2].id, 100), /inside the books/);
  const k = key();
  const a = await refund(members[0].id, 30000, { opKey: k });
  assert.equal(a.state, "saved");
  assert.equal((await refund(members[0].id, 30000, { opKey: k })).state, "already");
  await refused(refund(members[0].id, 31000, { opKey: k }), /now differs/);
  const both = await Promise.allSettled([refund(members[0].id, 20000), refund(members[0].id, 20000)]);
  assert.equal(both.filter((x) => x.status === "fulfilled").length, 1, JSON.stringify(both.map((x) => (x.status === "rejected" ? x.reason.message : "ok"))));
  assert.match(both.find((x) => x.status === "rejected").reason.message, /nothing paid in|more than/);
  await refund(members[1].id, 20000, { place: cashPlace, method: "CASH" });
  await refund(members[2].id, 50000, { place: textiles, method: "IN_BOOKS" });
  const cash = await loadCashMovements(pool, C, DRAWER, "2026-11-30", "2026-12-31");
  assert.ok(cash.some((x) => x.direction === "OUT" && x.amount === R(20000) && /returned/.test(x.label)));
});

test("a payment already refunded cannot be cancelled; a cancelled refund is reversed; the books end at zero", { skip: !enabled }, async () => {
  const d = await load();
  const r1 = d.receipts.find((x) => x.memberId === members[0].id);
  await refused(save.cancelChitReceipt(pool, actor, group, r1.id, "typo"), /Cancel that refund first/);
  await postNow();
  assert.equal(await balance(ACC.dues), 0n, "paid in and returned");
  assert.equal(await balance(ACC.bank), 0n);
  assert.equal(await balance(ACC.cash), 0n);
  assert.equal(await balance(ACC.tickets, TEX), 0n);
  // A refund entered by mistake is cancelled: its entry is reversed and the member has money paid in again.
  const f = d.refunds.find((x) => x.memberId === members[1].id && x.status === "RECORDED");
  await save.cancelChitRefund(pool, actor, group, f.id, "was not given");
  await refused(save.cancelChitGroup(pool, actor, group, "x"), /Member 2 ₹20,000/);
  assert.equal(await balance(ACC.cash), R(20000));
  await refund(members[1].id, 20000, { place: cashPlace, method: "CASH" });
  await postNow();
  assert.equal(await balance(ACC.cash), 0n);
});

test("cancel the chitti; after that no payment, lift or refund is taken", { skip: !enabled }, async () => {
  await refused(save.cancelChitGroup(pool, actor, group, "  "), /Say why/);
  await save.cancelChitGroup(pool, actor, group, "not enough members joined");
  const d = await load();
  assert.equal(d.group.status, "CANCELLED");
  assert.equal(d.group.cancelReason, "not enough members joined");
  await refused(pay(members[0].id, 100), /cancelled/);
  await refused(save.recordChitLift(pool, actor, { groupId: group, month: 1, memberId: members[0].id, date: "2026-12-10", place: bankPlace, method: "UPI", reference: "", opKey: key() }), /cancelled/);
  await refused(refund(members[0].id, 1), /not running/);
  await refused(save.cancelChitGroup(pool, actor, group, "again"), /not running/);
});

test("member details: Aadhaar last 4 only, PAN encrypted with a masked hint, wrong shapes refused", { skip: !enabled }, async () => {
  const m = members[0].id;
  await refused(save.saveChitMemberDetails(pool, actor, group, m, { emergencyPhone: "", address: "", aadhaar: "", pan: "ABC123", removePan: false }), /PAN is 5 letters/);
  await refused(save.saveChitMemberDetails(pool, actor, group, m, { emergencyPhone: "", address: "", aadhaar: "12345", pan: "", removePan: false }), /Aadhaar/);
  await refused(save.saveChitMemberDetails(pool, actor, group, m, { emergencyPhone: "12", address: "", aadhaar: "", pan: "", removePan: false }), /emergency phone/);
  await save.saveChitMemberDetails(pool, actor, group, m, { emergencyPhone: "98765 43210", address: "Kapra, Hyderabad", aadhaar: "1234 5678 9012", pan: "abcde1234f", removePan: false });
  const [[row]] = await pool.query("SELECT emergency_phone, address, aadhaar_last4, pan_hint, pan_sealed FROM acct_chit_members WHERE id = ?", [m]);
  assert.deepEqual([row.emergency_phone, row.address, row.aadhaar_last4, row.pan_hint], ["9876543210", "Kapra, Hyderabad", "9012", "XXXXX1234F"]);
  assert.ok(!Buffer.from(row.pan_sealed).toString("latin1").includes("ABCDE1234F"), "the PAN is not stored as plain text");
  const { openSecret } = await import("../src/lib/secret-box.ts");
  assert.equal(openSecret(Buffer.from(row.pan_sealed), save.PAN_PURPOSE), "ABCDE1234F");
  // An empty PAN box keeps the saved PAN; "remove" clears it.
  await save.saveChitMemberDetails(pool, actor, group, m, { emergencyPhone: "", address: "", aadhaar: "9012", pan: "", removePan: false });
  assert.equal((await pool.query("SELECT pan_hint FROM acct_chit_members WHERE id = ?", [m]))[0][0].pan_hint, "XXXXX1234F");
  await save.saveChitMemberDetails(pool, actor, group, m, { emergencyPhone: "", address: "", aadhaar: "", pan: "", removePan: true });
  const [[after]] = await pool.query("SELECT pan_hint, pan_sealed, aadhaar_last4 FROM acct_chit_members WHERE id = ?", [m]);
  assert.deepEqual([after.pan_hint, after.pan_sealed, after.aadhaar_last4], [null, null, null]);
  const [audit] = await pool.query("SELECT details_json FROM acct_audit_events WHERE legal_business_id = ? AND action = 'CHIT_MEMBER_DETAILS'", [C]);
  assert.ok(audit.every((a) => !String(a.details_json).includes("1234") && !String(a.details_json).includes("9012")), "history never holds the numbers");
});

test("an expense names its chitti only in the chitti's division; the statement lists it", { skip: !enabled }, async () => {
  const form = (x) => {
    const f = new FormData();
    const v = { submit_token: randomUUID(), amount: "450", expense_date: "2026-12-09", category: "TRANSPORT", description: "Stamp paper", payee_name: "Vendor",
      allocation_level: "DIVISION", division_id: String(DIV), mode: "CONFIRMED", chit_group_id: String(group), ...x };
    for (const [k, val] of Object.entries(v)) f.set(k, val);
    return f;
  };
  const run = (f, div) => expense.createExpenseCore(actor, f, { activeDivisionId: div }).then(() => "", (e) => (e instanceof expense.ExpenseOutcome ? e.url : `threw ${e.message}`));
  const wrong = await run(form({ division_id: String(TEX) }), TEX);
  assert.match(wrong, /result=chit-division/);
  const [[none]] = await pool.query("SELECT COUNT(*) AS n FROM acct_expenses WHERE legal_business_id = ?", [C]);
  assert.equal(Number(none.n), 0, "nothing saved");
  const ok = await run(form({}), DIV);
  assert.match(ok, /result=created/);
  const d = await load();
  assert.deepEqual(d.expenses.map((e) => [e.description, e.amount]), [["Stamp paper", R(450)]]);
});
