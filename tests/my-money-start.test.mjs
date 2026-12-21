// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, tracker 1.77): the clean start of My money (my-money-start.ts) and the start line's effect.
import test from "node:test";
import assert from "node:assert/strict";
import { balanceBefore, dayBefore, startCorrection, startDateProblem, typedBalance } from "../src/lib/my-money-start.ts";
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
