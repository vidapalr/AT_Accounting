// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.61 review D16-01 / D16-02 / D16-03): saving, correcting and removing income tax
// payments on a real database, through the same cores the Tax screen calls (not only the dropdown value: the review
// found that testing the value alone missed a refusal in the real save).
//   D16-01  "Already entered in Owner money" links the exact entry (company, money out, date, amount), never twice;
//           a business-paid tax matching an unlinked Owner money withdrawal is stopped in both orders; older payments
//           get the same checks.
//   D16-02  a double click, a resent form and two saves at the same moment save once; two genuine payments of the same
//           amount are both kept; nothing half-saved (payment, form reference and history line together).
//   D16-03  removing a payment and automatic posting, in both orders and at the same moment: a removed payment never
//           stays in the books.
// Runs only on a database whose name ends in _test (migrations 135, 137 and 138 applied); fresh company each run.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const T = 980000 + Math.floor(Math.random() * 4000) * 2, OTHER = T + 1;
const ACC = { cash: T * 10 + 1, capital: T * 10 + 2 };
const DRAWER = T;
const user = { id: 1, legal_business_id: T };
let pool, core, autoPostPending;
const base = (x = {}) => ({ year: 2026, kind: "ADVANCE", paidOn: "2026-12-10", amount: 1_000_000n, bsr: null, serial: null, note: null, paidFrom: `CASH:${DRAWER}`, ownerMoneyId: null, separate: false, submitToken: randomUUID(), ...x });
let omSeq = 0;
async function ownerMoney(biz, direction, date, amount) {
  omSeq += 1;
  const [r] = await pool.query(`INSERT INTO acct_owner_money (legal_business_id, entry_no, direction, entry_date, amount, account_kind, cash_account_id, payment_method, created_by)
                                VALUES (?, ?, ?, ?, ?, 'CASH', ?, 'CASH', 1)`, [biz, `OM-X${omSeq}`, direction, date, amount, DRAWER]);
  return r.insertId;
}
const count = async (sql, args) => Number((await pool.query(sql, args))[0][0].n);
const liveTax = (id) => count(`SELECT COUNT(*) AS n FROM acct_journal_entries j WHERE j.legal_business_id = ? AND j.source_type = 'TAX_CHALLAN' AND j.source_id = ? AND j.status = 'POSTED'
                                AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.original_journal_id = j.id)`, [T, id]);

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 8, supportBigNumbers: true, bigNumberStrings: true });
  core = await import("../src/lib/tax/challan-save.ts");
  ({ autoPostPending } = await import("../src/lib/ledger/auto-post.ts"));
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const b of [T, OTHER]) {
    await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [b, `Tax ${b}`]);
    await pool.query("INSERT INTO acct_user_access (user_id, legal_business_id, role) VALUES (1, ?, 'GROUP_OWNER')", [b]);
  }
  await pool.query("INSERT INTO acct_financial_years (id, legal_business_id, label, starts_on, ends_on, status) VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 'OPEN')", [T, T]);
  await pool.query(`INSERT INTO acct_accounting_periods (id, legal_business_id, fiscal_year_label, period_no, period_name, start_date, end_date, status, created_by)
                    VALUES (?, ?, '2026-27', 9, 'December 2026', '2026-12-01', '2026-12-31', 'OPEN', 1)`, [T, T]);
  for (const [id, code, type, bal] of [[ACC.cash, "1001", "ASSET", "DEBIT"], [ACC.capital, "3000", "EQUITY", "CREDIT"]]) {
    await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                      VALUES (?, ?, ?, ?, ?, 'TEST', ?, 1, 'ACTIVE', 1)`, [id, T, code, `Acct ${code}`, type, bal]);
  }
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by)
                    VALUES (?, ?, 'TC', 'Test drawer', 'SHOP_CASH', 'Tester', ?, 1)`, [DRAWER, T, ACC.cash]);
  // Review D17 / 1.70 part 2 (17 Dec 2026): a drawer that was never counted cannot pay out, so the test drawer has a
  // first count of ₹10,00,000 a month before the earliest payment in these tests.
  await pool.query(`INSERT INTO acct_cash_closings (legal_business_id, cash_account_id, closing_date, opening_amount, cash_in, cash_out, expected_amount, counted_amount, difference, closed_at, closed_by)
                    VALUES (?, ?, '2025-01-01', 0, 1000000, 0, 1000000, 1000000, 0, '2025-01-01 21:00:00', 1)`, [T, DRAWER]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) await pool.end(); });

test("D16-02: a double click or resent form saves once; two at the same moment save once; payment, reference and history together", { skip: !enabled }, async () => {
  const token = randomUUID();
  const first = await core.saveChallanCore(pool, user, base({ submitToken: token, amount: 12_345n }));
  assert.equal(first.outcome, "saved");
  const again = await core.saveChallanCore(pool, user, base({ submitToken: token, amount: 12_345n }));
  assert.deepEqual(again, { outcome: "already", id: first.id }, "the same form pressed again names the saved payment");
  const t2 = randomUUID();
  const both = await Promise.all([1, 2, 3].map(() => core.saveChallanCore(pool, user, base({ submitToken: t2, amount: 54_321n }))));
  assert.deepEqual(both.map((b) => b.outcome).sort(), ["already", "already", "saved"]);
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_tax_challans WHERE legal_business_id = ? AND amount = '543.21'", [T]), 1);
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_audit_events WHERE legal_business_id = ? AND action = 'TAX_CHALLAN_ADDED' AND subject_id = ?", [T, first.id]), 1, "one history line");
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_operation_keys WHERE legal_business_id = ? AND record_type = 'TAX_CHALLAN' AND record_id = ?", [T, first.id]), 1, "its form reference");
  // Two genuine payments of the same amount on the same day (two forms) are both kept.
  const a = await core.saveChallanCore(pool, user, base({ amount: 77_700n }));
  const b = await core.saveChallanCore(pool, user, base({ amount: 77_700n }));
  assert.equal(a.outcome, "saved"); assert.equal(b.outcome, "saved"); assert.notEqual(a.id, b.id);
});

test("D16-02: a save that fails half-way leaves nothing behind, and the same form can then be saved", { skip: !enabled }, async () => {
  const token = randomUUID();
  // An unknown kind makes the INSERT fail after the form reference was claimed in the same transaction.
  await assert.rejects(() => core.saveChallanCore(pool, user, base({ submitToken: token, kind: "NOT_A_KIND", amount: 11_100n })));
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_tax_challans WHERE legal_business_id = ? AND amount = '111.00'", [T]), 0);
  const r = await core.saveChallanCore(pool, user, base({ submitToken: token, amount: 11_100n }));
  assert.equal(r.outcome, "saved", "the reference was not kept by the failed try");
});

test("D16-01: 'Already entered in Owner money' links the exact entry: company, money out, date and amount; never twice", { skip: !enabled }, async () => {
  const om = await ownerMoney(T, "OUT", "2026-12-11", "2500.00");
  const pay = (x) => core.saveChallanCore(pool, user, base({ paidOn: "2026-12-11", amount: 250_000n, paidFrom: "OWNER_MONEY", ...x }));
  // Nothing picked and nothing of that date and amount: refused, saying all dates were searched (review D16b).
  assert.match((await pay({ paidOn: "2026-12-09" })).message, /No Owner money withdrawal of ₹2500\.00 on 2026-12-09 was found \(all dates were searched\)/);
  assert.match((await pay({ ownerMoneyId: om, amount: 250_001n })).message, /must be the same/, "a paisa different");
  assert.match((await pay({ ownerMoneyId: om, paidOn: "2026-12-12" })).message, /must be the same/, "another day");
  const inEntry = await ownerMoney(T, "IN", "2026-12-11", "2500.00");
  assert.match((await pay({ ownerMoneyId: inEntry })).message, /put in, not taken out/);
  const elsewhere = await ownerMoney(OTHER, "OUT", "2026-12-11", "2500.00");
  assert.match((await pay({ ownerMoneyId: elsewhere })).message, /not found/, "another company's entry is never linked");
  const ok = await pay({ ownerMoneyId: om });
  assert.equal(ok.outcome, "saved");
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_tax_challans WHERE id = ? AND owner_money_id = ? AND paid_from = 'OWNER_MONEY_ENTRY'", [ok.id, om]), 1);
  assert.match((await pay({ ownerMoneyId: om })).message, /already linked/, "the same entry cannot be linked again");
  // Two people linking the same entry at the same moment: one link.
  const om2 = await ownerMoney(T, "OUT", "2026-12-11", "2500.00");
  const race = await Promise.all([pay({ ownerMoneyId: om2 }), pay({ ownerMoneyId: om2 })]);
  assert.deepEqual(race.map((r) => r.outcome).sort(), ["refused", "saved"]);
  // Nothing linked to Owner money is posted again: it is already in the books through Owner money.
  await autoPostPending(pool, T, { manual: true });
  assert.equal(await liveTax(ok.id), 0);
  // Removed: the entry is free to link again.
  assert.equal((await core.cancelChallanCore(pool, user, ok.id, 2026)).outcome, "cancelled");
  assert.equal((await pay({ ownerMoneyId: om })).outcome, "saved");
});

test("D16-01: business money matching an Owner money withdrawal is stopped in both orders; a separate payment is allowed", { skip: !enabled }, async () => {
  // Owner money first, then the tax from business cash.
  await ownerMoney(T, "OUT", "2026-12-13", "4000.00");
  const r1 = await core.saveChallanCore(pool, user, base({ paidOn: "2026-12-13", amount: 400_000n }));
  assert.equal(r1.outcome, "refused");
  assert.match(r1.message, /same amount on the same day/);
  assert.equal((await core.saveChallanCore(pool, user, base({ paidOn: "2026-12-13", amount: 400_000n, separate: true }))).outcome, "saved", "ticked separate");
  // Tax first, then Owner money of the same day and amount (the check the Owner money screen runs, in its lock).
  const t = await core.saveChallanCore(pool, user, base({ paidOn: "2026-12-14", amount: 330_000n }));
  assert.equal(t.outcome, "saved");
  const conn = await pool.getConnection();
  try {
    assert.equal(await core.businessTaxOnSameDay(conn, T, "2026-12-14", 330_000n), `income tax payment ${t.id}`);
    assert.equal(await core.businessTaxOnSameDay(conn, T, "2026-12-14", 330_001n), null);
    assert.equal(await core.businessTaxOnSameDay(conn, OTHER, "2026-12-14", 330_000n), null, "another company");
  } finally { conn.release(); }
  await core.cancelChallanCore(pool, user, t.id, 2026);
  const c2 = await pool.getConnection();
  try { assert.equal(await core.businessTaxOnSameDay(c2, T, "2026-12-14", 330_000n), null, "a removed payment does not stop it"); } finally { c2.release(); }
});

test("D16-01: an older payment (no 'paid from') gets the same checks, once", { skip: !enabled }, async () => {
  const [ins] = await pool.query("INSERT INTO acct_tax_challans (legal_business_id, tax_year, kind, paid_on, amount, created_by) VALUES (?, 2026, 'ADVANCE', '2026-12-15', '900.00', 1)", [T]);
  const old = ins.insertId;
  const om = await ownerMoney(T, "OUT", "2026-12-15", "900.00");
  const set = (x) => core.setPaidFromCore(pool, user, { challanId: old, paidFrom: `CASH:${DRAWER}`, ownerMoneyId: null, separate: false, ...x });
  assert.match((await set({})).message, /same amount on the same day/, "the duplicate check also runs for older payments");
  assert.match((await set({ paidFrom: "OWNER_MONEY", ownerMoneyId: await ownerMoney(T, "OUT", "2026-12-15", "901.00") })).message, /must be the same/);
  assert.equal((await set({ paidFrom: "OWNER_MONEY", ownerMoneyId: om })).outcome, "saved");
  assert.equal((await set({ paidFrom: "OWN" })).outcome, "already", "recorded once; not changed by a second press");
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_tax_challans WHERE id = ? AND owner_money_id = ?", [old, om]), 1);
});

test("D16-03: removing a payment and automatic posting, in both orders and at once: a removed payment never stays in the books", { skip: !enabled }, async () => {
  // Order 1: posting first, then removal: the removal reverses it.
  const a = await core.saveChallanCore(pool, user, base({ paidOn: "2026-12-16", amount: 10_100n }));
  await autoPostPending(pool, T, { manual: true });
  assert.equal(await liveTax(a.id), 1, "posted from business cash");
  assert.equal((await core.cancelChallanCore(pool, user, a.id, 2026)).outcome, "cancelled");
  assert.equal(await liveTax(a.id), 0, "reversed with the removal");

  // Order 2: removal holds the lock when posting starts: the posting waits, then reads it as removed.
  const b = await core.saveChallanCore(pool, user, base({ paidOn: "2026-12-16", amount: 20_200n }));
  const conn = await pool.getConnection();
  await conn.beginTransaction();
  await conn.query("SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE", [T]);
  const posting = autoPostPending(pool, T, { manual: true });
  await new Promise((r) => setTimeout(r, 400));
  await conn.query("UPDATE acct_tax_challans SET status = 'CANCELLED' WHERE id = ?", [b.id]);
  await conn.commit(); conn.release();
  await posting;
  assert.equal(await liveTax(b.id), 0, "the posting did not use an older reading");

  // Order 3: posting holds the lock when the removal starts: the removal waits, then reverses what was posted.
  const c = await core.saveChallanCore(pool, user, base({ paidOn: "2026-12-16", amount: 30_300n }));
  const results = await Promise.all([autoPostPending(pool, T, { manual: true }), new Promise((r) => setTimeout(r, 5)).then(() => core.cancelChallanCore(pool, user, c.id, 2026))]);
  assert.equal(results[1].outcome, "cancelled");
  assert.equal(await liveTax(c.id), 0);

  // Many at once: every removed payment is out of the books, every kept one is in once.
  const many = [];
  for (let i = 0; i < 6; i++) many.push((await core.saveChallanCore(pool, user, base({ paidOn: "2026-12-16", amount: BigInt(40_000 + i) }))).id);
  await Promise.all([autoPostPending(pool, T, { manual: true }), ...many.filter((_, i) => i % 2 === 0).map((id) => core.cancelChallanCore(pool, user, id, 2026)), autoPostPending(pool, T, { manual: true })]);
  await autoPostPending(pool, T, { manual: true });
  for (const [i, id] of many.entries()) assert.equal(await liveTax(id), i % 2 === 0 ? 0 : 1, `payment ${id}`);
  const { getBooksIntegrity } = await import("../src/lib/ledger/integrity.ts");
  const rep = await getBooksIntegrity(pool, T, "2026-12-16");
  for (const k of ["cancelled", "duplicates", "changed", "trial", "mirrors"]) assert.equal(rep.checks.find((x) => x.key === k).ok, true, k);
});

// ---- Review D16b (16 Dec 2026), Author: Ravi Shanker Vidapalapati ----
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

test("D16b: a missing, empty or invalid form reference is refused and nothing is saved; two opened forms both save", { skip: !enabled }, async () => {
  const before = await count("SELECT COUNT(*) AS n FROM acct_tax_challans WHERE legal_business_id = ?", [T]);
  for (const token of [undefined, "", "not-a-uuid", "11111111-1111-4111-8111-11111111111Z"]) {
    const r = await core.saveChallanCore(pool, user, base({ submitToken: token, amount: 70_000n, paidFrom: `CASH:${DRAWER}`, paidOn: "2026-12-05", separate: true }));
    assert.equal(r.outcome, "refused", `token ${token}`);
    assert.match(r.message, /reopen the page/);
  }
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_tax_challans WHERE legal_business_id = ?", [T]), before, "nothing saved");
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_operation_keys WHERE legal_business_id = ? AND op_key NOT LIKE 'form-%'", [T]), 0, "no stray reference");
  // The same ₹700 twice with a missing reference stays refused; with two opened forms both save (genuine payments).
  const a = await core.saveChallanCore(pool, user, base({ amount: 70_000n, paidOn: "2026-12-05", separate: true }));
  const b = await core.saveChallanCore(pool, user, base({ amount: 70_000n, paidOn: "2026-12-05", separate: true }));
  assert.equal(a.outcome, "saved"); assert.equal(b.outcome, "saved");
});

test("D16b: receipt upload fails, then is added later on the same payment: one payment, one entry, one receipt, history kept", { skip: !enabled }, async () => {
  const token = randomUUID();
  const p = await core.saveChallanCore(pool, user, base({ submitToken: token, amount: 88_800n, paidOn: "2026-12-06" }));
  assert.equal(p.outcome, "saved");
  // Storage fails (simulated): refused with a way forward; the payment stays.
  const failed = await core.attachReceiptCore(pool, user, { challanId: p.id, bytes: PNG, replace: false }, async () => { throw new Error("disk full"); });
  assert.equal(failed.outcome, "refused");
  // Review D16e (16 Dec 2026): a save that stopped with an error is "not known", so the file and its row are kept.
  assert.match(failed.message, /could not be confirmed just now\. Nothing was deleted/);
  // The same form sent again: the payment is "already" saved, and the receipt step now runs for it.
  const again = await core.saveChallanCore(pool, user, base({ submitToken: token, amount: 88_800n, paidOn: "2026-12-06" }));
  assert.deepEqual(again, { outcome: "already", id: p.id });
  const added = await core.attachReceiptCore(pool, user, { challanId: again.id, bytes: PNG, replace: false }, async () => "key-1.png");
  assert.equal(added.outcome, "added");
  // Sent once more: it already has one, nothing added.
  assert.equal((await core.attachReceiptCore(pool, user, { challanId: p.id, bytes: PNG, replace: false }, async () => "key-2.png")).outcome, "has-one");
  // Replaced deliberately: the old one is kept as removed.
  const rep = await core.attachReceiptCore(pool, user, { challanId: p.id, bytes: PNG, replace: true }, async () => "key-3.png");
  assert.equal(rep.outcome, "replaced");
  await autoPostPending(pool, T, { manual: true });
  await autoPostPending(pool, T, { manual: true });
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_tax_challans WHERE legal_business_id = ? AND amount = '888.00'", [T]), 1, "one tax payment");
  assert.equal(await liveTax(p.id), 1, "one entry in the books");
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_journal_entries WHERE legal_business_id = ? AND source_type = 'TAX_CHALLAN' AND source_id = ?", [T, p.id]), 1, "no second entry");
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_tax_documents WHERE legal_business_id = ? AND challan_id = ? AND status = 'ACTIVE'", [T, p.id]), 1, "one receipt linked");
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_tax_documents WHERE legal_business_id = ? AND challan_id = ? AND status = 'REMOVED'", [T, p.id]), 1, "the replaced one kept");
  const [hist] = await pool.query("SELECT action FROM acct_audit_events WHERE legal_business_id = ? AND subject_type = 'TAX_CHALLAN' AND subject_id = ? ORDER BY id", [T, p.id]);
  // Review D16c: each upload is noted when it starts; a refusal (already has one) adds nothing.
  assert.deepEqual(hist.map((h) => h.action), ["TAX_CHALLAN_ADDED", "TAX_RECEIPT_UPLOAD_STARTED", "TAX_RECEIPT_UPLOAD_UNCERTAIN", "TAX_RECEIPT_UPLOAD_STARTED", "TAX_RECEIPT_UPLOADED", "TAX_RECEIPT_UPLOAD_STARTED", "TAX_RECEIPT_REPLACED"], "upload history");
  // A wrong file, or a removed payment: refused, nothing added.
  assert.match((await core.attachReceiptCore(pool, user, { challanId: p.id, bytes: Buffer.from("hello"), replace: true }, async () => "x")).message, /PDF, JPG or PNG/);
  await core.cancelChallanCore(pool, user, p.id, 2026);
  assert.equal((await core.attachReceiptCore(pool, user, { challanId: p.id, bytes: PNG, replace: true }, async () => "x.png")).outcome, "refused");
});

test("D16b: Owner money is searched by date and amount over all dates: entry 501+ is found; too many is said", { skip: !enabled }, async () => {
  // 600 withdrawals on later dates, and the one wanted on an old date (it would be number 601 in a latest-500 list).
  const rows = Array.from({ length: 600 }, (_, i) => [T, `OM-BULK${i}`, "OUT", `2026-${String(5 + (i % 7)).padStart(2, "0")}-${String(1 + (i % 27)).padStart(2, "0")}`, `${1000 + i}.00`, "CASH", DRAWER, "CASH", 1]);
  await pool.query("INSERT INTO acct_owner_money (legal_business_id, entry_no, direction, entry_date, amount, account_kind, cash_account_id, payment_method, created_by) VALUES ?", [rows]);
  const old = await ownerMoney(T, "OUT", "2026-04-03", "4321.00");
  const conn = await pool.getConnection();
  try {
    const found = await core.ownerMoneyMatches(conn, T, "2026-04-03", 432_100n);
    assert.deepEqual(found.choices.map((c) => c.id), [old]);
  } finally { conn.release(); }
  // Nothing picked: the save finds it and links it.
  const r = await core.saveChallanCore(pool, user, base({ paidOn: "2026-04-03", amount: 432_100n, paidFrom: "OWNER_MONEY" }));
  assert.equal(r.outcome, "saved");
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_tax_challans WHERE id = ? AND owner_money_id = ?", [r.id, old]), 1);
  // Two of the same date and amount: refused, naming them, until one is chosen.
  const x = await ownerMoney(T, "OUT", "2026-04-04", "99.00"), y = await ownerMoney(T, "OUT", "2026-04-04", "99.00");
  const two = await core.saveChallanCore(pool, user, base({ paidOn: "2026-04-04", amount: 9_900n, paidFrom: "OWNER_MONEY" }));
  assert.equal(two.outcome, "refused");
  assert.match(two.message, /2 Owner money withdrawals/);
  assert.equal((await core.saveChallanCore(pool, user, base({ paidOn: "2026-04-04", amount: 9_900n, paidFrom: "OWNER_MONEY", ownerMoneyId: y }))).outcome, "saved");
  assert.ok(x);
  // More than the list shows: said so.
  const many = Array.from({ length: core.MATCH_LIMIT + 3 }, (_, i) => [T, `OM-SAME${i}`, "OUT", "2026-04-05", "10.00", "CASH", DRAWER, "CASH", 1]);
  await pool.query("INSERT INTO acct_owner_money (legal_business_id, entry_no, direction, entry_date, amount, account_kind, cash_account_id, payment_method, created_by) VALUES ?", [many]);
  const c2 = await pool.getConnection();
  try {
    const m = await core.ownerMoneyMatches(c2, T, "2026-04-05", 1_000n);
    assert.equal(m.choices.length, core.MATCH_LIMIT); assert.equal(m.more, true);
  } finally { c2.release(); }
});

test("D16b: two connections: Owner money's tax check sees a tax payment saved after its transaction began", { skip: !enabled }, async () => {
  const a = await pool.getConnection();
  try {
    await a.beginTransaction();
    // Connection A reads first (its view of the data is fixed here under REPEATABLE READ) ...
    await a.query("SELECT COUNT(*) FROM acct_tax_challans WHERE legal_business_id = ?", [T]);
    // ... then connection B saves a business-paid tax and commits.
    const t = await core.saveChallanCore(pool, user, base({ paidOn: "2026-12-07", amount: 12_300n, separate: true }));
    assert.equal(t.outcome, "saved");
    // A's check must still see it (a locking read sees the newest saved data).
    assert.equal(await core.businessTaxOnSameDay(a, T, "2026-12-07", 12_300n), `income tax payment ${t.id}`);
    await a.rollback();
  } finally { a.release(); }
  // And the Owner money save takes the company lock as its first statement (so its whole view is after the lock).
  // Updated 16 Dec 2026 (tracker 1.70): the save moved to owner-money-save.ts.
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/lib/owner-money-save.ts", import.meta.url), "utf8");
  const begin = src.indexOf("await conn.beginTransaction();");
  const next = src.indexOf("await conn.execute(", begin);
  assert.match(src.slice(next, next + 120), /SELECT id FROM acct_legal_businesses WHERE id = \? FOR UPDATE/);
});

// ---- Review D16c (16 Dec 2026), Author: Ravi Shanker Vidapalapati: receipt steps around every commit ----
function memStore() {
  const files = new Map(); const removed = []; const state = { unreadable: false };
  const sha = (b) => createHash("sha256").update(b).digest("hex");
  return { files, removed, state,
    save: async (b, m, key) => { files.set(key, b); return key; },
    // Review D16d: the same answers as the real storage: ok / missing / different (cut off) / unknown (not readable now).
    check: async (key, size, want) => { if (state.unreadable) return "unknown"; const b = files.get(key); if (!b) return "missing"; if (b.length !== size || (want && sha(b) !== want)) return "different"; return "ok"; },
    remove: async (key) => { removed.push(key); files.delete(key); } };
}
const docRows = async (challanId) => (await pool.query("SELECT id, status, storage_key FROM acct_tax_documents WHERE legal_business_id = ? AND challan_id = ? ORDER BY id", [T, challanId]))[0];
const newPayment = async (amount) => (await core.saveChallanCore(pool, user, base({ amount, paidOn: "2026-12-08", paidFrom: "OWN" }))).id;

test("D16c: the commit is saved but its confirmation is lost: the receipt is kept and reported added (first upload and replacement)", { skip: !enabled }, async () => {
  for (const replace of [false, true]) {
    const id = await newPayment(replace ? 20_200n : 10_100n);
    const st = memStore();
    if (replace) assert.equal((await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace: false }, st)).outcome, "added");
    const r = await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace }, st, (step) => { if (step === "after-c-commit") throw new Error("connection lost"); });
    assert.equal(r.outcome, replace ? "replaced" : "added", "read back on a fresh connection");
    const rows = await docRows(id);
    const active = rows.filter((x) => x.status === "ACTIVE");
    assert.equal(active.length, 1);
    assert.ok(st.files.has(active[0].storage_key), "the active receipt's file is there");
    assert.equal(st.removed.includes(active[0].storage_key), false, "never deleted");
    if (replace) assert.equal(rows.filter((x) => x.status === "REMOVED").length, 1);
  }
});

test("D16c: the last step fails before its commit: file kept, row left in progress, recovery finishes it (honouring 'replace')", { skip: !enabled }, async () => {
  for (const replace of [false, true]) {
    const id = await newPayment(replace ? 40_400n : 30_300n);
    const st = memStore();
    if (replace) await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace: false }, st);
    const r = await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace }, st, (step) => { if (step === "before-c-commit") throw new Error("database gone"); });
    assert.equal(r.outcome, "refused"); assert.match(r.message, /Nothing was deleted/);
    let rows = await docRows(id);
    const pending = rows.find((x) => x.status === "UPLOADING");
    assert.ok(pending && st.files.has(pending.storage_key), "row in progress, file kept");
    const rec = await core.recoverReceiptUploads(pool, T, 1, { challanId: id, olderThanMinutes: 0, store: st });
    assert.equal(rec.finished, 1);
    rows = await docRows(id);
    assert.equal(rows.filter((x) => x.status === "ACTIVE").length, 1);
    assert.equal(rows.find((x) => x.id === pending.id).status, "ACTIVE", "the new one is the receipt");
    if (replace) assert.equal(rows.filter((x) => x.status === "REMOVED").length, 1, "the earlier one replaced, as asked");
    assert.equal((await core.recoverReceiptUploads(pool, T, 1, { challanId: id, olderThanMinutes: 0, store: st })).finished, 0, "a second run does nothing");
  }
});

test("D16c: stopped right after the upload was noted (no file yet): recovery clears it; nothing points to a missing file", { skip: !enabled }, async () => {
  const id = await newPayment(50_500n);
  const st = memStore();
  await assert.rejects(core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace: false }, st, (step) => { if (step === "after-a") throw new Error("app stopped"); }));
  assert.equal((await docRows(id))[0].status, "UPLOADING");
  const rec = await core.recoverReceiptUploads(pool, T, 1, { challanId: id, olderThanMinutes: 0, store: st });
  assert.equal(rec.cleared, 1);
  assert.equal((await docRows(id))[0].status, "FAILED");
  assert.equal((await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace: false }, st)).outcome, "added", "a new upload then works");
});

test("D16c: every refusal is in the history: empty, too large, wrong type", { skip: !enabled }, async () => {
  const id = await newPayment(60_600n);
  for (const bytes of [Buffer.alloc(0), Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]), Buffer.from("plain text")]) {
    assert.equal((await core.attachReceiptCore(pool, user, { challanId: id, bytes, replace: false }, memStore())).outcome, "refused");
  }
  const [h] = await pool.query("SELECT JSON_VALUE(details_json, '$.reason') AS r FROM acct_audit_events WHERE legal_business_id = ? AND subject_id = ? AND action = 'TAX_RECEIPT_UPLOAD_REFUSED' ORDER BY id", [T, id]);
  assert.deepEqual(h.map((x) => x.r), ["empty", "too-large", "not-pdf-jpg-png"]);
});

// ---- Review D16d (16 Dec 2026), Author: Ravi Shanker Vidapalapati: older vs newer, cut-off files, unreadable storage ----
test("D16d: an older unfinished upload never replaces a newer receipt that succeeded (recovery and late finish)", { skip: !enabled }, async () => {
  const id = await newPayment(70_700n);
  const st = memStore();
  // Older attempt (replace) stops before its last step: its row stays in progress with its file.
  await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace: true }, st, (step) => { if (step === "before-c-commit") throw new Error("database gone"); });
  const older = (await docRows(id)).find((x) => x.status === "UPLOADING");
  // A newer upload succeeds.
  const newer = await core.attachReceiptCore(pool, user, { challanId: id, bytes: Buffer.concat([PNG, Buffer.from("newer")]), replace: true }, st);
  assert.equal(newer.outcome, "added");
  // Recovery of the older one: it must not take over.
  const rec = await core.recoverReceiptUploads(pool, T, 1, { challanId: id, olderThanMinutes: 0, store: st });
  assert.equal(rec.finished, 0); assert.equal(rec.cleared, 1);
  const rows = await docRows(id);
  assert.equal(rows.find((x) => x.id === older.id).status, "FAILED");
  assert.equal(Number(rows.filter((x) => x.status === "ACTIVE").map((x) => x.id)[0]), Number(newer.documentId), "the newer receipt stays the receipt");
  assert.ok(st.files.has(rows.find((x) => Number(x.id) === Number(newer.documentId)).storage_key), "its file kept");
});

test("D16d: a cut-off file is never used; a storage that cannot be read now leaves the upload as it is", { skip: !enabled }, async () => {
  const id = await newPayment(80_800n);
  const st = memStore();
  await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace: false }, st, (step) => { if (step === "before-c-commit") throw new Error("database gone"); });
  const row = (await docRows(id)).find((x) => x.status === "UPLOADING");
  // Storage cannot be read: nothing is cleared, nothing deleted.
  st.state.unreadable = true;
  let rec = await core.recoverReceiptUploads(pool, T, 1, { challanId: id, olderThanMinutes: 0, store: st });
  assert.deepEqual(rec, { finished: 0, cleared: 0 });
  assert.equal((await docRows(id)).find((x) => x.id === row.id).status, "UPLOADING");
  assert.ok(st.files.has(row.storage_key));
  // The file turns out cut off: cleared, the bad file removed, never made the receipt.
  st.state.unreadable = false;
  st.files.set(row.storage_key, PNG.subarray(0, 8));
  rec = await core.recoverReceiptUploads(pool, T, 1, { challanId: id, olderThanMinutes: 0, store: st });
  assert.equal(rec.cleared, 1);
  assert.equal((await docRows(id)).find((x) => x.id === row.id).status, "FAILED");
  assert.equal((await docRows(id)).filter((x) => x.status === "ACTIVE").length, 0);
  // A file cut off while being stored is refused at once (step B), the payment untouched.
  const cut = { ...memStore() }; const real = cut.save; cut.save = async (b, m, key) => real(b.subarray(0, 5), m, key);
  const r = await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace: false }, cut);
  assert.equal(r.outcome, "refused");
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_tax_challans WHERE id = ? AND status = 'ACTIVE'", [id]), 1);
});

test("D16d: an empty file sent from the screen is in the history (the screen action passes it to the shared routine)", { skip: !enabled }, async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/lib/tax-actions.ts", import.meta.url), "utf8");
  const action = src.slice(src.indexOf("export async function uploadChallanReceiptAction"));
  assert.doesNotMatch(action.slice(0, action.indexOf("attachReceiptCore")), /file\.size === 0/, "no early return before the shared routine");
  const id = await newPayment(90_900n);
  await core.attachReceiptCore(pool, user, { challanId: id, bytes: Buffer.alloc(0), replace: false }, memStore());
  assert.equal(await count("SELECT COUNT(*) AS n FROM acct_audit_events WHERE legal_business_id = ? AND subject_id = ? AND action = 'TAX_RECEIPT_UPLOAD_REFUSED'", [T, id]), 1);
});

// Review D16e (16 Dec 2026), Author: Ravi Shanker Vidapalapati: the reported sequence (stored, check "unknown", the
// row already changed) and every other storage answer at step B, with what may and may not be removed.
test("D16e: an uncertain stored file is never removed; only a certainly cut-off file of a row marked FAILED is", { skip: !enabled }, async () => {
  // 1. Stored, then storage cannot be read: kept, row still UPLOADING.
  let id = await newPayment(30_100n);
  let st = memStore();
  st.check = async () => "unknown";
  let r = await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace: false }, st);
  assert.equal(r.outcome, "refused"); assert.match(r.message, /Nothing was deleted/);
  assert.deepEqual(st.removed, []); assert.equal(st.files.size, 1);
  assert.deepEqual((await docRows(id)).map((x) => x.status), ["UPLOADING"]);
  // 2. The reported case: check "unknown" AND the row was already finished by another attempt: still not removed.
  id = await newPayment(30_200n);
  st = memStore();
  st.check = async (key) => { await pool.query("UPDATE acct_tax_documents SET status = 'ACTIVE' WHERE legal_business_id = ? AND storage_key = ?", [T, key]); return "unknown"; };
  r = await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace: false }, st);
  assert.deepEqual(st.removed, [], "the active receipt's file is kept");
  // 3. Cut off: FAILED, then removed.
  id = await newPayment(30_300n);
  st = memStore();
  st.save = async (b, m, key) => { st.files.set(key, b.subarray(0, 10)); return key; };
  r = await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace: false }, st);
  assert.equal(r.outcome, "refused"); assert.equal(st.removed.length, 1);
  assert.deepEqual((await docRows(id)).map((x) => x.status), ["FAILED"]);
  // 4. Cut off, but another attempt already changed the row (0 rows marked): nothing removed.
  id = await newPayment(30_400n);
  st = memStore();
  st.save = async (b, m, key) => { st.files.set(key, b.subarray(0, 10)); await pool.query("UPDATE acct_tax_documents SET status = 'ACTIVE' WHERE legal_business_id = ? AND storage_key = ?", [T, key]); return key; };
  r = await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace: false }, st);
  assert.deepEqual(st.removed, [], "row not marked by this attempt: kept");
  // 5. Certainly missing: FAILED, nothing to remove.
  id = await newPayment(30_500n);
  st = memStore();
  st.save = async (b, m, key) => key;
  r = await core.attachReceiptCore(pool, user, { challanId: id, bytes: PNG, replace: false }, st);
  assert.deepEqual((await docRows(id)).map((x) => x.status), ["FAILED"]); assert.deepEqual(st.removed, []);
});
