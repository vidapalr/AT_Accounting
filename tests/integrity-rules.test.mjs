// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.61): the books integrity rules, each with a passing and a failing case.
import test from "node:test";
import assert from "node:assert/strict";
import { checkBooks, balanceSheetDifference, daysBetween, WAIT_DAYS, DRAFT_MINUTES, findingsStamp } from "../src/lib/ledger/integrity-rules.ts";

const E = (id, x = {}) => ({
  id, journalNo: `JV-${id}`, entryDate: "2026-12-10", sourceType: "SALES_INVOICE", sourceId: id, lines: 2,
  debitPaise: 10_000n, creditPaise: 10_000n, badLines: 0, closedAccountLines: 0,
  yearStart: "2026-04-01", yearEnd: "2027-03-31", periodStart: "2026-12-01", periodEnd: "2026-12-31", reversed: false, ...x,
});
const base = { today: "2026-12-16", entries: [], mirrors: [], drafts: [], counters: [], totals: [], waiting: [] };
const run = (x) => checkBooks({ ...base, ...x });
const check = (r, key) => r.checks.find((c) => c.key === key);

test("clean books: every check passes; empty books are reported as empty, not as checked", () => {
  const r = run({ entries: [E(1), E(2)], totals: [{ accountCode: "1100", debit: 20_000n, credit: 0n }, { accountCode: "4000", debit: 0n, credit: 20_000n }], counters: [{ yearLabel: "2026-27", counter: 2, highest: 2 }] });
  assert.equal(r.allOk, true, JSON.stringify(r.checks.filter((c) => !c.ok).map((c) => c.key)));
  assert.equal(r.empty, false);
  assert.equal(run({}).empty, true);
});

test("an entry that does not balance, or has fewer than two lines, is found to the paisa", () => {
  const r = run({ entries: [E(1, { creditPaise: 9_999n }), E(2, { lines: 1, creditPaise: 10_000n }), E(3)] });
  const c = check(r, "balanced");
  assert.equal(c.ok, false);
  assert.deepEqual(c.findings.map((f) => f.ref), ["JV-1", "JV-2"]);
  assert.equal(c.findings[0].amountPaise, 1n, "₹0.01 is a difference");
  assert.equal(c.findings[0].fix, "reverse-and-repost", "a sourced entry is reversed and posted again");
  assert.equal(run({ entries: [E(9, { sourceType: null, sourceId: null, creditPaise: 1n })] }).checks[0].findings[0].fix, "reverse-entry", "a hand-made entry is only reversed");
  assert.equal(run({ entries: [E(9, { reversed: true, creditPaise: 1n })] }).checks[0].ok, true, "once reversed it is put right (it and its mirror cancel out)");
  assert.equal(run({ entries: [E(9, { sourceType: "JOURNAL_REVERSAL", creditPaise: 1n })] }).checks[0].ok, true, "a reversal is judged by the mirror check");
  assert.equal(run({ entries: [E(9, { lines: 0, debitPaise: 0n, creditPaise: 0n })] }).checks[0].findings[0].fix, undefined, "no lines: nothing to undo");
});

test("bad lines and heading accounts", () => {
  assert.equal(check(run({ entries: [E(1, { badLines: 1 })] }), "lines").ok, false);
  assert.equal(check(run({ entries: [E(1, { closedAccountLines: 1 })] }), "accounts").ok, false);
  assert.equal(check(run({ entries: [E(1, { closedAccountLines: 1, reversed: true })] }), "accounts").ok, true, "a reversed entry is no longer live");
});

test("dates: outside the year, outside the month, no year; on the boundaries is fine", () => {
  const d = (x) => check(run({ entries: [E(1, x)] }), "dates");
  assert.equal(d({ entryDate: "2026-04-01", periodStart: "2026-04-01", periodEnd: "2026-04-30" }).ok, true, "first day of the year");
  assert.equal(d({ entryDate: "2027-03-31", periodStart: "2027-03-01", periodEnd: "2027-03-31" }).ok, true, "last day of the year");
  assert.equal(d({ entryDate: "2027-04-01", periodStart: null, periodEnd: null }).ok, false, "a day after the year");
  assert.equal(d({ entryDate: "2026-11-30" }).ok, false, "outside its month");
  assert.equal(d({ yearStart: null, yearEnd: null }).ok, false, "no year");
  assert.equal(d({ periodStart: null, periodEnd: null }).ok, true, "an entry that names no month is checked against the year only");
  assert.equal(d({ entryDate: "2027-04-01", reversed: true }).ok, true, "reversed: put right");
  // Review D16-06 (16 Dec 2026): a month that is named but does not exist, or none covering the date, is a problem.
  assert.match(d({ periodStart: null, periodEnd: null, monthMissing: true }).findings[0].text, /no accounting month/);

});

// Regression test for review D16-05B (16 Dec 2026): the copy that matches the record is kept, not the oldest.
test("duplicates: the copy that matches the record is kept; if that cannot be told, nothing is offered", () => {
  const c = check(run({ entries: [E(1, { sourceId: 7, matchesRecord: false }), E(2, { sourceId: 7, matchesRecord: true }), E(3, { sourceId: 7, reversed: true }), E(4, { sourceType: "JOURNAL_REVERSAL", sourceId: 1 }), E(5, { sourceType: "JOURNAL_REVERSAL", sourceId: 1 })] }), "duplicates");
  assert.deepEqual(c.findings.map((f) => f.ref), ["JV-1"], "the older wrong one (₹5,000) is reversed, the matching one (₹7,000) kept");
  assert.deepEqual(c.findings[0].journalIds, [1]);
  assert.equal(c.findings[0].fix, "reverse-entry");
  for (const m of [[true, true], [false, false], [null, null]]) {
    const n = check(run({ entries: [E(1, { sourceId: 7, matchesRecord: m[0] }), E(2, { sourceId: 7, matchesRecord: m[1] })] }), "duplicates");
    assert.equal(n.ok, false);
    assert.equal(n.findings.length, 1);
    assert.equal(n.findings[0].fix, undefined, `matches ${m}: left for a person`);
    assert.match(n.findings[0].text, /check by hand/);
  }
  assert.equal(check(run({ entries: [E(1, { sourceId: 7 }), E(2, { sourceId: 7, sourceType: "SALES_RECEIPT" })] }), "duplicates").ok, true, "same id, different kind of record");
  assert.equal(check(run({ entries: [E(1, { sourceType: null, sourceId: null }), E(2, { sourceType: null, sourceId: null })] }), "duplicates").ok, true, "hand-made entries are not records");
});

// Regression test for review D16-05A (16 Dec 2026): a draft a person saved is never listed or removed.
test("drafts left behind: only system drafts, from 1,440 minutes, removed only in an open month", () => {
  const dr = (m, x = {}) => ({ id: 1, draftNo: "D-1", entryDate: "2026-12-10", ageMinutes: m, description: "x", system: true, periodOpen: true, ...x });
  assert.equal(DRAFT_MINUTES, 1440);
  assert.equal(check(run({ drafts: [dr(DRAFT_MINUTES - 1)] }), "drafts").ok, true, "23 h 59 min: not yet");
  assert.equal(check(run({ drafts: [dr(DRAFT_MINUTES)] }), "drafts").findings[0].fix, "remove-draft", "24 h exactly, same as the SQL");
  assert.equal(check(run({ drafts: [dr(99_999, { system: false })] }), "drafts").ok, true, "a person's draft is never listed");
  const closed = check(run({ drafts: [dr(DRAFT_MINUTES, { periodOpen: false })] }), "drafts").findings[0];
  assert.equal(closed.fix, undefined, "a month that is not open: listed, not removed");
  assert.match(closed.text, /not open/);
});

test("journal counter behind the highest number", () => {
  assert.equal(check(run({ counters: [{ yearLabel: "2026-27", counter: 9, highest: 10 }] }), "counter").ok, false);
  // Review D16b (16 Dec 2026): ahead means numbers were taken with no posted entry: reported, no automatic fix.
  const ah = check(run({ counters: [{ yearLabel: "2026-27", counter: 11, highest: 10 }] }), "counter");
  assert.equal(ah.ok, false);
  assert.match(ah.findings[0].text, /11 were taken/); assert.equal(ah.findings[0].fix, undefined);
  // Review D16-06: missing numbers are reported (no automatic fix); behind and gaps are two findings.
  const g = check(run({ counters: [{ yearLabel: "2026-27", counter: 8, highest: 10, missing: [4, 7] }] }), "counter");
  assert.equal(g.findings.length, 2);
  assert.match(g.findings[1].text, /2 number\(s\) missing.*4, 7/);
  assert.equal(g.findings[1].fix, undefined);
});

test("waiting: more than WAIT_DAYS days is late; reversed by hand is listed separately", () => {
  const w = (date, byHand = false) => ({ sourceType: "EXPENSE", sourceId: 1, description: "Rent", entryDate: date, reversedByHand: byHand });
  assert.equal(WAIT_DAYS, 3);
  assert.equal(check(run({ waiting: [w("2026-12-13")] }), "waiting").ok, true, "3 days: not yet late");
  assert.equal(check(run({ waiting: [w("2026-12-12")] }), "waiting").ok, false, "4 days: late");
  assert.equal(check(run({ waiting: [w("2026-12-20")] }), "waiting").ok, true, "dated in the future: not late");
  const r = run({ waiting: [w("2026-12-16", true)] });
  assert.equal(check(r, "reversed").ok, false);
  assert.equal(check(r, "waiting").ok, true, "not counted twice");
});

test("trial balance and balance sheet: exact, and independent of the reports", () => {
  const t = [{ accountCode: "1100", debit: 50_000n, credit: 0n }, { accountCode: "2000", debit: 0n, credit: 20_000n }, { accountCode: "3000", debit: 0n, credit: 10_000n }, { accountCode: "4000", debit: 0n, credit: 30_000n }, { accountCode: "5000", debit: 10_000n, credit: 0n }];
  const r = run({ totals: t });
  assert.equal(check(r, "trial").ok, true);
  assert.deepEqual(r.balanceSheet, { assets: 50_000n, liabilitiesCapitalProfit: 50_000n, difference: 0n });
  const off = run({ totals: [...t, { accountCode: "1200", debit: 1n, credit: 0n }] });
  assert.equal(check(off, "trial").findings[0].amountPaise, 1n);
  assert.equal(check(off, "sheet").ok, false);
  assert.equal(balanceSheetDifference([{ accountCode: "?", debit: 5n, credit: 0n }]).difference, 5n, "a line on a missing account is not dropped");
});

// Review D16-06: a balanced trial balance cannot show an account reported under the wrong heading; this check can.
test("account types agree with the group their code is reported under", () => {
  const ok = [{ accountCode: "1100", debit: 5n, credit: 0n, accountType: "ASSET" }, { accountCode: "5200", debit: 0n, credit: 5n, accountType: "EXPENSE" }];
  assert.equal(check(run({ totals: ok }), "types").ok, true);
  const bad = check(run({ totals: [{ accountCode: "1300", debit: 9n, credit: 0n, accountType: "EXPENSE" }, { accountCode: "?", debit: 0n, credit: 9n, accountType: null }, { accountCode: "4000", debit: 3n, credit: 3n, accountType: "ASSET" }] }), "types");
  assert.equal(bad.findings.length, 2, "an account with no balance is not listed");
  assert.match(bad.findings[0].text, /type is expense.*under assets/);
  assert.match(bad.findings[1].text, /not in the chart/);
  assert.equal(check(run({ totals: [{ accountCode: "1100", debit: 5n, credit: 0n }] }), "types").ok, true, "type not read: not judged");
});

test("daysBetween is plain calendar days (month and year ends, leap day)", () => {
  assert.equal(daysBetween("2026-12-31", "2027-01-01"), 1);
  assert.equal(daysBetween("2028-02-28", "2028-03-01"), 2);
  assert.equal(daysBetween("2026-12-16", "2026-12-13"), -3);
});

test("records changed or cancelled after posting, and records that cannot be posted", () => {
  const r = run({ stale: [{ journalNo: "JV-5", sourceType: "EXPENSE", sourceId: 5, changed: true, journalIds: [5], confirmed: true }, { journalNo: "JV-6", sourceType: "SALES_INVOICE", sourceId: 6, changed: false, journalIds: [6], confirmed: true }], problems: ["Expense payment 9: no bank or cash account recorded"] });
  assert.equal(check(r, "changed").findings[0].fix, "reverse-and-repost");
  assert.deepEqual(check(r, "changed").findings[0].journalIds, [5], "the exact entry judged is carried to the fix");
  assert.equal(check(r, "cancelled").findings[0].fix, "reverse-entry");
  // Regression test for review D16-05C: when some records cannot be built, "cancelled" is not confirmed: no fix.
  const u = check(run({ stale: [{ journalNo: "JV-6", sourceType: "SALES_INVOICE", sourceId: 6, changed: false, journalIds: [6], confirmed: false }], problems: ["x"] }), "cancelled");
  assert.equal(u.findings[0].fix, undefined);
  assert.match(u.findings[0].text, /not confirmed/);
  assert.equal(check(r, "problems").findings.length, 1);
  assert.equal(run({ problems: ["x"] }).empty, false, "a record that cannot be posted means the books are not empty");
});

test("income tax payments without 'paid from' are listed, with a matching Owner money entry named", () => {
  const r = run({ taxUnrecorded: [{ id: 3, paidOn: "2026-09-15", amountPaise: 1_000_000n, ownerMoneyEntry: "OM-0007" }, { id: 4, paidOn: "2026-12-15", amountPaise: 500_000n, ownerMoneyEntry: null }] });
  const c = check(r, "tax");
  assert.equal(c.ok, false);
  assert.match(c.findings[0].text, /OM-0007.*Already entered in Owner money/);
  assert.equal(c.findings[1].text.includes("Owner money"), false);
  assert.equal(c.findings[0].fix, undefined, "chosen by a person on the Tax screen, never guessed");
});

// ---- Review D16b (16 Dec 2026), Author: Ravi Shanker Vidapalapati ----
test("three copies of one record: ONE finding (as the SQL counts records), naming both copies to reverse", () => {
  const c = check(run({ entries: [E(1, { sourceId: 7, matchesRecord: false }), E(2, { sourceId: 7, matchesRecord: true }), E(3, { sourceId: 7, matchesRecord: false })] }), "duplicates");
  assert.equal(c.findings.length, 1);
  assert.deepEqual(c.findings[0].journalIds, [1, 3]);
  assert.match(c.findings[0].text, /JV-2 matches the record and is kept; JV-1, JV-3 are reversed/);
  const n = check(run({ entries: [E(1, { sourceId: 7 }), E(2, { sourceId: 7 }), E(3, { sourceId: 7 })] }), "duplicates");
  assert.equal(n.findings.length, 1); assert.equal(n.findings[0].fix, undefined); assert.match(n.findings[0].text, /3 copies/);
});

test("a record held for a person loses every other button: changed, cancelled, balanced, lines, accounts, dates", () => {
  // Record 7 has two live copies neither of which matches (ambiguous); one copy is also unbalanced, has bad lines,
  // a heading account and a wrong date; the record also shows as changed. Record 8 is a cancelled one not confirmed.
  const r = run({
    entries: [E(1, { sourceId: 7, creditPaise: 9_000n, badLines: 1, closedAccountLines: 1, entryDate: "2027-05-01" }), E(2, { sourceId: 7 }), E(3, { sourceId: 9, creditPaise: 9_000n })],
    stale: [{ journalNo: "JV-1", sourceType: "SALES_INVOICE", sourceId: 7, changed: true, journalIds: [1, 2], confirmed: true },
            { journalNo: "JV-8", sourceType: "SALES_INVOICE", sourceId: 8, changed: false, journalIds: [8], confirmed: false }],
    problems: ["x"],
  });
  for (const key of ["balanced", "lines", "accounts", "dates", "changed"]) {
    const f = check(r, key).findings.find((x) => x.sourceId === 7);
    assert.ok(f, key);
    assert.equal(f.fix, undefined, `${key}: no button for a held record`);
    assert.match(f.text, /held: it is in the books more than once/, key);
  }
  assert.equal(check(r, "cancelled").findings[0].fix, undefined);
  assert.equal(check(r, "balanced").findings.find((x) => x.sourceId === 9).fix, "reverse-and-repost", "another record keeps its button");
  // A duplicate that CAN be told apart is also put right under duplicates only.
  const m = run({ entries: [E(1, { sourceId: 7, matchesRecord: false, creditPaise: 9_000n }), E(2, { sourceId: 7, matchesRecord: true })] });
  assert.equal(check(m, "duplicates").findings[0].fix, "reverse-entry");
  assert.equal(check(m, "balanced").findings[0].fix, undefined);
});

test("numbers: reported, never fixed by a button", () => {
  const r = run({ badNumbers: [{ id: 1, journalNo: "AG-JV-2025-26-000001", yearLabel: "2026-27", why: "year" }, { id: 2, journalNo: "TJ-1", yearLabel: "2026-27", why: "format" }] });
  const n = check(r, "numbers");
  assert.equal(n.findings.length, 2);
  assert.match(n.findings[0].text, /numbered for another year/); assert.match(n.findings[1].text, /not numbered the app's way/);
  assert.ok(n.findings.every((f) => f.fix === undefined));
  assert.equal(check(run({}), "numbers").ok, true);
});

// ---- Review D16c (16 Dec 2026), Author: Ravi Shanker Vidapalapati ----
test("a year with posted entries but no counter is reported on its own, never renumbered", () => {
  const c = check(run({ counters: [{ yearLabel: "2026-27", counter: 0, highest: 12, missing: [], noCounter: true }] }), "counter");
  assert.equal(c.ok, false); assert.equal(c.findings.length, 1, "not also 'behind'");
  assert.match(c.findings[0].text, /no number counter/); assert.equal(c.findings[0].fix, undefined);
});

test("stock: six separate checks, each red only for its own kind; opening stock only counted", () => {
  const empty = { unposted: [], booksOnly: [], openingCount: 2, value: [], cancelled: [], division: [], duplicates: [] };
  const keys = ["stock_unposted", "stock_books_only", "stock_value", "stock_cancelled", "stock_division", "stock_duplicates"];
  const clean = run({ stock: empty });
  for (const k of keys) assert.equal(check(clean, k).ok, true, k);
  assert.match(check(clean, "stock_books_only").note, /2 opening stock entries/);
  const r = run({ stock: { ...empty,
    unposted: [{ kind: "STOCK_DAMAGE", id: 1, stockPaise: -100_000n }], booksOnly: [{ kind: "MANUAL", id: 0, booksPaise: 5_000n }],
    value: [{ kind: "SALES_INVOICE", id: 4, stockPaise: -10_000n, booksPaise: -9_000n }], cancelled: [{ kind: "STOCK_DAMAGE", id: 6, booksPaise: -3_912n }],
    division: [{ kind: "PURCHASE_RECEIPT", id: 9, text: "stock records in Textiles 100.00; books in no division 100.00" }],
    duplicates: [{ kind: "SALES_INVOICE", id: 4, line: 2, times: 2 }] } });
  for (const k of keys) { assert.equal(check(r, k).ok, false, k); assert.equal(check(r, k).findings.length, 1, k); assert.equal(check(r, k).findings[0].fix, undefined, k); }
  assert.match(check(r, "stock_cancelled").findings[0].text, /cancel out, but the books still carry/);
});

// Review D16d (16 Dec 2026): the stamp of what the owner reviewed.
test("findings stamp: same findings in any order give the same stamp; a new or changed finding gives another", () => {
  const f = (ref, x = {}) => ({ ref, text: ref, fix: "reverse-entry", journalIds: [1], liveIds: [1, 2], recordSig: "s", ...x });
  assert.equal(findingsStamp([f("A"), f("B")]), findingsStamp([f("B"), f("A")]));
  assert.notEqual(findingsStamp([f("A")]), findingsStamp([f("A"), f("B")]));
  assert.notEqual(findingsStamp([f("A")]), findingsStamp([f("A", { recordSig: "t" })]), "the record's figures changed");
  assert.notEqual(findingsStamp([f("A")]), findingsStamp([f("A", { liveIds: [1, 2, 3] })]), "another entry appeared");
  assert.equal(findingsStamp([f("A"), { ref: "N", text: "no fix" }]), findingsStamp([f("A")]), "findings with no button do not count");
  // Review D16e (16 Dec 2026): the same records with another amount, date or detail, or for another check.
  assert.notEqual(findingsStamp([f("A", { amountPaise: 100n })]), findingsStamp([f("A", { amountPaise: 101n })]), "amount");
  assert.notEqual(findingsStamp([f("A", { date: "2026-12-01" })]), findingsStamp([f("A", { date: "2026-12-02" })]), "date");
  assert.notEqual(findingsStamp([f("A", { text: "draft 1, Rs 100" })]), findingsStamp([f("A", { text: "draft 1, Rs 200" })]), "draft detail");
  assert.notEqual(findingsStamp([f("A")], "changed"), findingsStamp([f("A")], "unposted"), "another check");
});
