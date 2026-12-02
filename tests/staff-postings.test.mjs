import { test } from "node:test";
import assert from "node:assert/strict";
import { postingOn, daysByPlace, splitExact, costByPlace, workedUnits, datesBetween } from "../src/lib/staff-postings.ts";

const kapra = { divisionId: 1, branchId: 1 }, ecil = { divisionId: 1, branchId: 2 };
const postings = [
  { ...kapra, fromDate: "2026-01-01", toDate: "2026-12-14" },
  { ...ecil, fromDate: "2026-12-15", toDate: null },
];

test("posting on a date", () => {
  assert.equal(postingOn(postings, "2026-12-14").branchId, 1);
  assert.equal(postingOn(postings, "2026-12-15").branchId, 2);
  assert.equal(postingOn(postings, "2025-12-31"), null);
});

test("worked units", () => {
  assert.equal(workedUnits({ date: "x", status: "PRESENT" }), 1);
  assert.equal(workedUnits({ date: "x", status: "HALF_DAY" }), 0.5);
  assert.equal(workedUnits({ date: "x", status: "LEAVE" }), 0);
  assert.equal(workedUnits({ date: "x", status: null, inTime: "10:00:00" }), 1);
  assert.equal(workedUnits({ date: "x", status: null }), 0);
});

test("owner's example: 23 days at Kapra, 3 at ECIL on 15,000", () => {
  const days = datesBetween("2026-11-01", "2026-11-26").map((date) => ({ date, status: "PRESENT" }));
  const moves = ["2026-11-10", "2026-11-11", "2026-11-12"].map((date) => ({ date, ...ecil }));
  const parts = costByPlace(1500000n, days, postings, moves, kapra, "2026-11-30");
  assert.deepEqual(parts.map((p) => [p.branchId, p.days, p.amount]), [[1, 23, 1326923n], [2, 3, 173077n]]);
  assert.equal(parts.reduce((t, p) => t + p.amount, 0n), 1500000n);
});

test("transfer in the middle of a month splits by the posting each day", () => {
  const days = datesBetween("2026-12-10", "2026-12-19").map((date) => ({ date, status: "PRESENT" }));
  const m = daysByPlace(days, postings, [], kapra);
  assert.deepEqual([...m.values()].map((v) => [v.place.branchId, v.days]), [[1, 5], [2, 5]]);
});

test("half days count half; nothing worked goes to the month-end posting", () => {
  const parts = costByPlace(1000n, [{ date: "2026-12-01", status: "HALF_DAY" }, { date: "2026-12-16", status: "PRESENT" }], postings, [], kapra, "2026-12-31");
  assert.deepEqual(parts.map((p) => [p.branchId, p.amount]), [[2, 667n], [1, 333n]]);
  assert.deepEqual(costByPlace(1000n, [{ date: "2026-12-01", status: "LEAVE" }], postings, [], kapra, "2026-12-31").map((p) => [p.branchId, p.amount]), [[2, 1000n]]);
});

test("exact split always adds up", () => {
  for (const [t, w] of [[100n, [1, 1, 1]], [1n, [1, 1]], [999999n, [0.5, 2.5, 7]], [0n, [1, 2]]]) {
    assert.equal(splitExact(t, w).reduce((a, b) => a + b, 0n), t);
  }
  assert.deepEqual(splitExact(100n, [1, 1, 1]), [34n, 33n, 33n]);
  assert.deepEqual(splitExact(50n, [0, 0]), [50n, 0n]);
});

test("dates between", () => {
  assert.deepEqual(datesBetween("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.equal(datesBetween("2026-01-01", "2026-12-31").length, 31);
});

test("a salary split across branches posts one cost line per branch, one payable line", async () => {
  const { expenseEntry } = await import("../src/lib/ledger/posting-rules.ts");
  const j = expenseEntry({ id: 9, expenseNo: "EXP-9", date: "2026-11-30", category: "SALARY", description: "salary", amount: "15000.00", dims: { divisionId: 1, branchId: 1 },
    shares: [{ dims: { divisionId: 1, branchId: 1 }, amount: "13269.23" }, { dims: { divisionId: 1, branchId: 2 }, amount: "1730.77" }] });
  const debits = j.lines.filter((l) => l.debit && l.debit !== "0.00" && l.debit !== 0n);
  assert.equal(debits.length, 2);
  assert.deepEqual(debits.map((l) => l.dims?.branchId ?? l.branchId), [1, 2]);
  // shares that do not add up are ignored: one line for the whole amount
  const one = expenseEntry({ id: 9, expenseNo: "EXP-9", date: "2026-11-30", category: "SALARY", description: "salary", amount: "15000.00", dims: { divisionId: 1, branchId: 1 },
    shares: [{ dims: { divisionId: 1, branchId: 1 }, amount: "100.00" }, { dims: { divisionId: 1, branchId: 2 }, amount: "1.00" }] });
  assert.equal(one.lines.filter((l) => l.debit && l.debit !== "0.00" && l.debit !== 0n).length, 1);
});

test("planTransfer: closes the open posting the day before, refuses future and earlier dates", async () => {
  const { planTransfer } = await import("../src/lib/staff-postings.ts");
  const open = { divisionId: 1, branchId: 10, fromDate: "2026-04-01", toDate: null };
  const ecil = { divisionId: 1, branchId: 11 };
  assert.deepEqual(planTransfer(open, ecil, "2026-11-16", "2026-12-02"), { kind: "MOVE", closeOn: "2026-11-15" });
  assert.deepEqual(planTransfer(open, ecil, "2026-04-01", "2026-12-02"), { kind: "CHANGE", closeOn: null });
  assert.ok("error" in planTransfer(open, ecil, "2026-12-03", "2026-12-02"));
  assert.ok("error" in planTransfer(open, ecil, "2026-03-31", "2026-12-02"));
  assert.ok("error" in planTransfer(open, { divisionId: 1, branchId: 10 }, "2026-11-16", "2026-12-02"));
  assert.deepEqual(planTransfer(null, ecil, "2026-11-16", "2026-12-02"), { kind: "FIRST", closeOn: null });
  assert.equal((await import("../src/lib/staff-postings.ts")).dayBefore("2026-03-01"), "2026-02-28");
});
