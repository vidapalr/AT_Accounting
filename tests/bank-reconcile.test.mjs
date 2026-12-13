import { test } from "node:test";
import assert from "node:assert/strict";
import { reconView, reconDifference, finishProblem, needsNoneSeenConfirm } from "../src/lib/bank-reconcile.ts";

const L = (id, date, inn, out, ticked) => ({ id, date, text: "x", moneyIn: BigInt(inn), moneyOut: BigInt(out), ticked });

test("opening balance, running balance and ticked balance", () => {
  const all = [
    L(1, "2026-10-01", 1000000, 0, true),   // opening 10,000
    L(2, "2026-10-20", 0, 200000, false),   // cheque not yet cleared
    L(3, "2026-11-02", 500000, 0, true),
    L(4, "2026-11-05", 0, 100000, true),
    L(5, "2026-11-28", 0, 50000, false),    // after the check date: left out
  ];
  const v = reconView(all, "2026-11-01", "2026-11-27");
  assert.equal(v.opening, 800000n);
  assert.deepEqual(v.olderUnticked.map((l) => l.id), [2]);
  assert.deepEqual(v.lines.map((l) => [l.id, l.running]), [[3, 1300000n], [4, 1200000n]]);
  assert.equal(v.booksBalance, 1200000n);
  assert.equal(v.tickedBalance, 1400000n);
  assert.equal(v.untickedOut, 200000n);
  // Bank shows 14,000: the unticked 2,000 cheque explains the gap between books and bank.
  assert.equal(reconDifference(1400000n, v.tickedBalance), 0n);
  assert.equal(v.booksBalance + v.untickedOut - v.untickedIn, v.tickedBalance);
});

// Review finding 01: "Matched with the bank" only on figures that were read, and never on a blank statement.
const RL = (id, date, moneyIn, moneyOut, ticked) => ({ id, date, text: "", moneyIn, moneyOut, ticked });
test("finishProblem: not ready is refused even when the numbers would agree", () => {
  assert.equal(finishProblem(false, [], "2026-12-31", 0n), "not-ready");
});
test("finishProblem: a zero balance with nothing ticked is not a match", () => {
  const lines = [RL(1, "2026-12-01", 50000n, 0n, false), RL(2, "2026-12-05", 0n, 20000n, false)];
  assert.equal(finishProblem(true, lines, "2026-12-31", 0n), "none-ticked");
});
test("finishProblem: an account with no entries and a zero bank balance can be matched", () => {
  assert.equal(finishProblem(true, [], "2026-12-31", 0n), null);
});
test("finishProblem: ticked entries agreeing with the bank pass; a difference is reported", () => {
  const lines = [RL(1, "2026-12-01", 50000n, 0n, true), RL(2, "2026-12-05", 0n, 20000n, false), RL(3, "2027-01-02", 9900n, 0n, true)];
  assert.equal(finishProblem(true, lines, "2026-12-31", 50000n), null);
  assert.equal(finishProblem(true, lines, "2026-12-31", 30000n), "different");
});

// Review D1 (follow-up): entries that add up to 0 but none ticked need "none is on the statement yet".
test("finishProblem: a deposit and a withdrawal of the same amount, nothing ticked, needs confirming", () => {
  const lines = [RL(1, "2026-12-01", 1000000n, 0n, false), RL(2, "2026-12-02", 0n, 1000000n, false)];
  assert.equal(finishProblem(true, lines, "2026-12-31", 0n), "none-ticked");
  assert.equal(finishProblem(true, lines, "2026-12-31", 0n, true), null);
  assert.equal(finishProblem(true, lines, "2026-12-31", 500n, true), "different");
});
test("needsNoneSeenConfirm: only when there are entries and none is ticked", () => {
  assert.equal(needsNoneSeenConfirm(0, 0), false);
  assert.equal(needsNoneSeenConfirm(3, 0), true);
  assert.equal(needsNoneSeenConfirm(3, 1), false);
});
test("a line matched from a statement file counts as ticked", () => {
  const lines = [{ ...RL(1, "2026-12-01", 5000n, 0n, true), fromFile: true }];
  assert.equal(finishProblem(true, lines, "2026-12-31", 5000n), null);
});
