// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, tracker 1.77): the clean start of My money (my-money-start.ts) and the start line's effect.
import test from "node:test";
import assert from "node:assert/strict";
import { balanceBefore, dayBefore, startCorrection, startDateProblem, typedBalance, startFinished } from "../src/lib/my-money-start.ts";
import { entryEffect } from "../src/lib/personal-money.ts";

const R = (r) => BigInt(Math.round(r * 100));

test("the start morning's balance: opening plus every line before the start; lines on or after it do not count", () => {
  const lines = [{ date: "2026-12-30", amount: R(-500) }, { date: "2026-12-31", amount: R(2000) }, { date: "2027-01-01", amount: R(-300) }];
  assert.equal(balanceBefore(R(10000), lines, "2027-01-01"), R(11500));
  assert.equal(balanceBefore(R(0), [], "2027-01-01"), 0n, "a new account with nothing: zero");
});

test("one correcting line only when My money differs; up or down; exact to the paisa", () => {
  assert.equal(startCorrection(R(11500), R(11500)), null);
  assert.deepEqual(startCorrection(R(11500), R(12000.5)), { kind: "ADJUST_IN", amount: R(500.5) });
  assert.deepEqual(startCorrection(R(11500), R(11000)), { kind: "ADJUST_OUT", amount: R(500) });
  assert.deepEqual(startCorrection(R(-100), R(250)), { kind: "ADJUST_IN", amount: R(350) }, "from overdrawn to in credit");
});

test("a card is typed as what is owed and kept below zero", () => {
  assert.equal(typedBalance("CREDIT_CARD", R(4200)), R(-4200));
  assert.equal(typedBalance("CREDIT_CARD", R(-50)), R(50), "a card in credit, typed as minus owed");
  assert.equal(typedBalance("BANK", R(4200)), R(4200));
});

test("the start line moves only the balance: never money in, spent, a loan or an investment", () => {
  assert.deepEqual(entryEffect("ADJUST_IN", R(500)), { account: R(500), toAccount: 0n, loan: 0n, invested: 0n, income: 0n, expense: 0n });
  assert.deepEqual(entryEffect("ADJUST_OUT", R(500)), { account: R(-500), toAccount: 0n, loan: 0n, invested: 0n, income: 0n, expense: 0n });
});

test("dates: the line is dated the day before the start (across a year end); entries before the start are refused", () => {
  assert.equal(dayBefore("2027-01-01"), "2026-12-31");
  assert.equal(dayBefore("2028-03-01"), "2028-02-29", "a leap year");
  assert.equal(startDateProblem("2026-12-31", "2027-01-01"), "My money starts on 1 Jan 2027. An entry dated 31 Dec 2026 is before that, so it is not added. Use a date from 1 Jan 2027, or change the start date on the Overview tab.");
  assert.equal(startDateProblem("2027-01-01", "2027-01-01"), null, "the start day itself is allowed");
  assert.equal(startDateProblem("2026-06-01", null), null, "no start set: any date as before");
});

// Added 21 Dec 2026 (review D28-03, D28-04), Ravi Shanker Vidapalapati. Both failed on 215e01c.
import { billCycles } from "../src/lib/personal-money.ts";
import { isDate } from "../src/lib/reports/money.ts";

test("D28-03 regression: the start correction on a card is neither a payment nor spending in its bill cycle", () => {
  const lines = [{ date: "2026-12-05", amount: R(-1000) }, { date: "2026-12-09", amount: R(300), startSet: true }];
  const c = billCycles({ lines, opening: 0n, openingDate: "2026-12-01", billDay: 20, dueDay: 5, today: "2026-12-15" });
  assert.equal(c.open.credits, 0n, "not ₹300 paid");
  assert.equal(c.open.spent, R(1000));
  assert.equal(c.open.startSet, R(300));
  assert.equal(c.open.owedNow, R(700), "the balance is still right");
  const down = billCycles({ lines: [{ date: "2026-12-09", amount: R(-200), startSet: true }], opening: 0n, openingDate: "2026-12-01", billDay: 20, dueDay: 5, today: "2026-12-15" });
  assert.equal(down.open.spent, 0n, "a negative correction is not spending");
});

test("D28-04 regression: only real calendar dates", () => {
  assert.equal(isDate("2027-02-29"), false, "2027 is not a leap year");
  assert.equal(isDate("2028-02-29"), true);
  assert.equal(isDate("2026-04-31"), false);
  assert.equal(isDate("2026-12-31"), true);
  assert.equal(isDate("2026-13-01"), false);
});

// Added 21 Dec 2026 (review D28-03 follow-up, D30 round). On d70aa87 a card set to ₹700 owed at the start still
// showed a previous bill of ₹1,000 due, worked out from the entries before the start.
test("D28-03 follow-up: a bill dated before the start is not worked out (no amount due shown); bills after the start are", () => {
  const lines = [
    { date: "2026-12-05", amount: R(-1000) },                 // spending before the start
    { date: "2026-12-31", amount: R(300), startSet: true },   // start line: the card app says ₹700 owed on 1 Jan
    { date: "2027-01-10", amount: R(-200) },                  // spending after the start
  ];
  const c = billCycles({ lines, opening: 0n, openingDate: "2026-12-01", billDay: 15, dueDay: 5, today: "2027-01-20" });
  const [jan, dec] = c.past; // newest first
  assert.equal(dec.billOn, "2026-12-15");
  assert.equal(dec.known, false, "from before the start: the card's own bill is the source");
  assert.equal(dec.stillDue, 0n, "no ₹1,000 shown as due");
  assert.equal(jan.billOn, "2027-01-15");
  assert.equal(jan.known, false, "its cycle holds the start line");
  assert.equal(c.open.owedNow, R(900), "₹700 at the start + ₹200 spent");
  const later = billCycles({ lines, opening: 0n, openingDate: "2026-12-01", billDay: 15, dueDay: 5, today: "2027-02-20" });
  assert.equal(later.past[0].billOn, "2027-02-15");
  assert.equal(later.past[0].known, true, "a whole cycle after the start is worked out");
  const noStart = billCycles({ lines: [{ date: "2026-12-05", amount: R(-1000) }], opening: 0n, openingDate: "2026-12-01", billDay: 15, dueDay: 5, today: "2026-12-20" });
  assert.equal(noStart.past[0].known, true);
  assert.equal(noStart.past[0].stillDue, R(1000), "without a start nothing changes");
});

// Added 21 Dec 2026 (review D31 / D28-03 retest). On 159c7ed a card whose balance already matched at the start (no
// correcting line) still had its earlier bill worked out as known.
test("D28-03 retest: the confirmed start date decides, even when no correcting line was needed", () => {
  const lines = [{ date: "2026-12-05", amount: R(-1000) }, { date: "2027-01-10", amount: R(-200) }];
  const c = billCycles({ lines, opening: 0n, openingDate: "2026-12-01", billDay: 15, dueDay: 5, today: "2027-02-20", startDate: "2027-01-01" });
  const [feb, jan, dec] = c.past;
  assert.equal(dec.known, false, "15 Dec bill: before the start");
  assert.equal(dec.stillDue, 0n);
  assert.equal(jan.known, false, "15 Jan bill: its cycle began before the start");
  assert.equal(feb.known, true, "15 Feb bill: wholly after the start");
});

// Author: Ravi Shanker Vidapalapati
// Created (1 Jan 2027, owner 1 Jan 13:40): the start boxes give way to one line only when the step is really finished.
test("the start step is finished only when every balance is set and nothing changed", () => {
  const set = { typed: 100n, openedAfter: false, drift: false };
  assert.equal(startFinished("2027-01-01", "2027-01-01", [set, { typed: null, openedAfter: true, drift: false }]), true);
  assert.equal(startFinished("2027-01-01", "2027-01-01", [set, { typed: null, openedAfter: false, drift: false }]), false, "an account with no balance");
  assert.equal(startFinished("2027-01-01", "2027-01-01", [{ ...set, drift: true }]), false, "something before the start changed");
  assert.equal(startFinished("2027-01-01", "2026-12-31", [set]), false, "the start morning has not come");
  assert.equal(startFinished(null, "2027-01-01", [set]), false, "no start date");
  assert.equal(startFinished("2027-01-01", "2027-01-01", []), false, "no accounts");
});
