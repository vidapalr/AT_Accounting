// Author: Ravi Shanker Vidapalapati
// Created (19 Dec 2026, tracker 1.72, owner 19 Dec "cancel a ₹100 deposit from the investor's bank entered by
// mistake"): database tests of cancelAdvanceCore through the real routine on a real MySQL/MariaDB test database.
// Each check compares the saved advance, its payment, the books entry and its reversal, "Money in each place"
// (the investor's money), the history and the words shown.
//
//   DB_HOST=127.0.0.1 DB_PORT=3306 DB_USERNAME=... DB_PASSWORD=... DB_DATABASE=acct_ci_test \
//   NODE_PATH=tests/stubs node --import tsx --test tests/advance-cancel.integration.test.mjs

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

const enabled = /_test$/.test(process.env.DB_DATABASE ?? "");
const C = 920000 + Math.floor(Math.random() * 4000) * 2;
const ACC = { deposits: C * 10 + 1, bank: C * 10 + 2 };
const DRAWER = C, BANK = C, PARTY = C;
const user = { id: 1, legal_business_id: C };
let pool, cancel, n = 0;

async function cleanup() {
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  // Posted journals cannot be deleted (the database refuses); a fresh random company id is used each run instead.
  for (const t of ["acct_advance_transactions", "acct_advances", "acct_cash_closings", "acct_cash_accounts", "acct_bank_accounts", "acct_funding_parties", "acct_audit_events"]) {
    await pool.query(`DELETE FROM ${t} WHERE legal_business_id = ?`, [C]).catch((e) => { if (e.code !== "ER_NO_SUCH_TABLE") throw e; });
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
}

before(async () => {
  if (!enabled) return;
  const mysql = (await import("mysql2/promise")).default;
  pool = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE, connectionLimit: 6 });
  ({ cancelAdvanceCore: cancel } = await import("../src/lib/advance-cancel.ts"));
  await cleanup();
  await pool.query("INSERT IGNORE INTO acct_app_users (id, full_name, password_hash, status) VALUES (1, 'Test owner', 'x', 'ACTIVE')");
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  await pool.query("INSERT INTO acct_legal_businesses (id, legal_name) VALUES (?, ?)", [C, `Cancel ${C}`]);
  await pool.query("INSERT INTO acct_financial_years (id, legal_business_id, label, starts_on, ends_on, status) VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 'OPEN')", [C, C]);
  await pool.query(`INSERT INTO acct_accounting_periods (id, legal_business_id, fiscal_year_label, period_no, period_name, start_date, end_date, status, created_by)
                    VALUES (?, ?, '2026-27', 9, 'December 2026', '2026-12-01', '2026-12-31', 'OPEN', 1),
                           (?, ?, '2026-27', 8, 'November 2026', '2026-11-01', '2026-11-30', 'CLOSED', 1)`, [C, C, C + 1, C]);
  for (const [id, code, type, bal] of [[ACC.deposits, "1400", "ASSET", "DEBIT"], [ACC.bank, "3100", "LIABILITY", "CREDIT"]]) {
    await pool.query(`INSERT INTO acct_chart_of_accounts (id, legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance, is_posting_account, status, created_by)
                      VALUES (?, ?, ?, ?, ?, 'TEST', ?, 1, 'ACTIVE', 1)`, [id, C, code, `Acct ${code}`, type, bal]);
  }
  await pool.query("INSERT INTO acct_journal_post_sequences (legal_business_id, financial_year_id, last_number) VALUES (?, ?, 0)", [C, C]);
  await pool.query(`INSERT INTO acct_cash_accounts (id, legal_business_id, cash_code, cash_name, cash_type, custodian_name, gl_account_id, created_by, status)
                    VALUES (?, ?, ?, 'Counter', 'SHOP_CASH', 'Staff', 1, 1, 'ACTIVE')`, [DRAWER, C, `AC${C}`]);
  await pool.query(`INSERT INTO acct_bank_accounts (id, legal_business_id, ownership_type, account_label, account_holder_name, bank_name, ifsc_code, account_type,
        account_number_encrypted, account_number_iv, account_number_auth_tag, account_number_last4, account_number_fingerprint, created_by, verification_status, status, can_send)
     VALUES (?, ?, 'INVESTOR', 'Investor', 'Inv', 'Bank', 'TEST0000001', 'SAVINGS', 'x', 'x', 'x', '0000', ?, 1, 'VERIFIED', 'ACTIVE', 1)`, [BANK, C, `fp-adv-${C}`]);
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
});
after(async () => { if (enabled) { await cleanup(); await pool.end(); (await import("../src/lib/db.ts")).db.end?.(); } });

/** An ACTIVE deposit of ₹amount paid on `date` (investor's bank unless `cash`), with its posted books entry. */
async function deposit(amount = "100.00", { date = "2026-12-18", cash = false, post = true } = {}) {
  n += 1;
  await pool.query("SET FOREIGN_KEY_CHECKS = 0");
  const [a] = await pool.query(`INSERT INTO acct_advances (legal_business_id, advance_no, advance_type, advance_date, recipient_name, description, original_amount, status, created_by)
     VALUES (?, ?, 'REFUNDABLE_SHOP_DEPOSIT', ?, 'Landlord', 'Rent deposit', ?, 'ACTIVE', 1)`, [C, `ADV_${C}_${n}`, date, amount]);
  const [t] = await pool.query(`INSERT INTO acct_advance_transactions (legal_business_id, advance_id, transaction_date, transaction_type, amount, payment_method, payment_source,
       bank_account_id, cash_account_id, funding_party_id, status, created_by)
     VALUES (?, ?, ?, 'ADVANCE_PAID', ?, ?, ?, ?, ?, ?, 'CONFIRMED', 1)`,
    [C, a.insertId, date, amount, cash ? "CASH" : "BANK_TRANSFER", cash ? "BUSINESS_CASH" : "INVESTOR_BANK", cash ? null : BANK, cash ? DRAWER : null, cash ? null : PARTY]);
  let journal = null;
  if (post) {
    const period = date.slice(0, 7) === "2026-11" ? C + 1 : C;
    const [j] = await pool.query(`INSERT INTO acct_journal_entries (legal_business_id, financial_year_id, accounting_period_id, journal_no, entry_date, description, source_type, source_id, status, created_by, posted_at, posted_by)
       VALUES (?, ?, ?, ?, ?, 'Deposit paid', 'DEPOSIT_PAID', ?, 'DRAFT', 1, NULL, NULL)`, [C, C, period, `J-${C}-${n}`, date, t.insertId]);
    await pool.query("INSERT INTO acct_journal_lines (journal_entry_id, legal_business_id, line_no, account_id, debit, credit) VALUES (?, ?, 1, ?, ?, '0.00'), (?, ?, 2, ?, '0.00', ?)",
      [j.insertId, C, ACC.deposits, amount, j.insertId, C, ACC.bank, amount]);
    await pool.query("UPDATE acct_journal_entries SET status = 'POSTED', posted_at = NOW(), posted_by = 1 WHERE id = ?", [j.insertId]);
    journal = j.insertId;
  }
  await pool.query("SET FOREIGN_KEY_CHECKS = 1");
  return { id: a.insertId, tx: t.insertId, journal };
}
const state = async (d) => {
  const [[a]] = await pool.query("SELECT status, remarks FROM acct_advances WHERE id = ?", [d.id]);
  const [[t]] = await pool.query("SELECT status FROM acct_advance_transactions WHERE id = ?", [d.tx]);
  const [[r]] = await pool.query("SELECT COUNT(*) AS n FROM acct_journal_reversals WHERE legal_business_id = ? AND original_journal_id = ?", [C, d.journal ?? 0]);
  const [[h]] = await pool.query("SELECT COUNT(*) AS n FROM acct_audit_events WHERE legal_business_id = ? AND action = 'advance.cancel' AND subject_id = ?", [C, d.id]);
  return { advance: a.status, payment: t.status, reversed: Number(r.n), history: Number(h.n), remarks: String(a.remarks ?? "") };
};
/** What "Money in each place" counts as the investor's deposit money (its own query, CONFIRMED rows). */
const investorDeposits = async () => Number((await pool.query(
  `SELECT COALESCE(SUM(t.amount), 0) AS s FROM acct_advance_transactions t WHERE t.legal_business_id = ? AND t.status = 'CONFIRMED' AND t.payment_source = 'INVESTOR_BANK'`, [C]))[0][0].s);

test("1.72: a ₹100 deposit from the investor's bank is cancelled: books reversed, VOID, out of the investor's money, history kept", { skip: !enabled }, async () => {
  const before = await investorDeposits();
  const d = await deposit("100.00");
  assert.equal(await investorDeposits(), before + 100);
  const r = await cancel(pool, user, d.id, "Entered by mistake");
  assert.equal(r.state, "cancelled", r.message);
  assert.match(r.message, /cancelled/);
  assert.deepEqual(await state(d), { advance: "VOID", payment: "VOID", reversed: 1, history: 1, remarks: "Cancelled (entered by mistake): Entered by mistake" });
  assert.equal(await investorDeposits(), before, "no longer counted as the investor's money");
  // The reversal mirrors the original lines, so the deposits and the investor's account net to zero.
  const [[net]] = await pool.query(`SELECT SUM(l.debit - l.credit) AS s FROM acct_journal_lines l JOIN acct_journal_entries j ON j.id = l.journal_entry_id
     WHERE j.legal_business_id = ? AND j.status = 'POSTED' AND l.account_id = ? AND (j.id = ? OR (j.source_type = 'JOURNAL_REVERSAL' AND j.source_id = ?))`, [C, ACC.deposits, d.journal, d.journal]);
  assert.equal(Number(net.s), 0);
});

test("1.72: pressed twice, or twice at the same moment: cancelled once, one reversal, one history line", { skip: !enabled }, async () => {
  const d = await deposit("250.00");
  const [a, b] = await Promise.all([cancel(pool, user, d.id, "mistake"), cancel(pool, user, d.id, "mistake")]);
  assert.deepEqual([a.state, b.state].sort(), ["cancelled", "refused"]);
  assert.match([a, b].find((x) => x.state === "refused").message, /already cancelled/);
  const s = await state(d);
  assert.equal(s.reversed, 1); assert.equal(s.history, 1);
});

test("1.72: refused, with nothing changed: money already back, drawer closed for the day, month closed, no reason, another company", { skip: !enabled }, async () => {
  const back = await deposit("300.00");
  await pool.query(`INSERT INTO acct_advance_transactions (legal_business_id, advance_id, transaction_date, transaction_type, amount, payment_method, payment_source, bank_account_id, status, created_by)
                    VALUES (?, ?, '2026-12-19', 'REFUND_RECEIVED', '50.00', 'BANK_TRANSFER', 'INVESTOR_BANK', ?, 'CONFIRMED', 1)`, [C, back.id, BANK]);
  const cash = await deposit("80.00", { cash: true });
  await pool.query(`INSERT INTO acct_cash_closings (legal_business_id, cash_account_id, closing_date, opening_amount, cash_in, cash_out, expected_amount, counted_amount, difference, closed_at, closed_by)
                    VALUES (?, ?, '2026-12-18', 0, 0, 80, 0, 0, 0, NOW(), 1)`, [C, DRAWER]);
  const old = await deposit("90.00", { date: "2026-11-20" });
  const cases = [
    [back, "x mistake", /come back or been adjusted/],
    [cash, "x mistake", /drawer is already closed for 2026-12-18/],
    [old, "x mistake", /month of .* is closed/],
    [await deposit("60.00"), "  ", /Write why/],
  ];
  for (const [d, why, words] of cases) {
    const r = await cancel(pool, user, d.id, why);
    assert.equal(r.state, "refused", String(words)); assert.match(r.message, words);
    const s = await state(d);
    assert.equal(s.advance, "ACTIVE"); assert.equal(s.payment, "CONFIRMED"); assert.equal(s.reversed, 0); assert.equal(s.history, 0);
  }
  const mine = await deposit("70.00");
  const other = await cancel(pool, { id: 1, legal_business_id: C + 1 }, mine.id, "mistake");
  assert.equal(other.state, "refused"); assert.match(other.message, /not found/);
  assert.equal((await state(mine)).advance, "ACTIVE", "another company cannot cancel it");
});

test("1.72: the commit's reply is lost -> read again and told 'cancelled'; a failed commit -> 'not cancelled'", { skip: !enabled }, async () => {
  const lossy = (commitFirst) => ({
    getConnection: async () => { const c = await pool.getConnection(); return new Proxy(c, { get(t, k) {
      if (k === "commit") return async () => { if (commitFirst) await t.commit(); throw Object.assign(new Error("Connection lost"), { code: "PROTOCOL_CONNECTION_LOST" }); };
      const v = t[k]; return typeof v === "function" ? v.bind(t) : v; } }); },
    query: (...a) => pool.query(...a),
  });
  const a = await deposit("40.00");
  const r1 = await cancel(lossy(true), user, a.id, "mistake");
  assert.equal(r1.state, "cancelled", r1.message); assert.match(r1.message, /confirmed after a connection problem/);
  assert.equal((await state(a)).reversed, 1);
  const b = await deposit("45.00");
  const r2 = await cancel(lossy(false), user, b.id, "mistake");
  assert.equal(r2.state, "not-cancelled", r2.message);
  assert.deepEqual(await state(b), { advance: "ACTIVE", payment: "CONFIRMED", reversed: 0, history: 0, remarks: "" });
});
