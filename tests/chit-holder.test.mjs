// Author: Ravi Shanker Vidapalapati
// Created (2 Jan 2027, owner 2 Jan 13:31, migration 161): the rules of a chit run for the chit holder (the fee typed each
// month, the split, what is held and transferred), the entries of a ticket held by our own division, and each bank
// account split by division.
import test from "node:test";
import assert from "node:assert/strict";
import { feeFor, holderBalance, holderSplit, holderTransferProblem, parsePercent } from "../src/lib/chit.ts";
import { chitHolderPaymentEntry, chitLiftEntry, chitReceiptEntry } from "../src/lib/ledger/posting-rules.ts";
import { splitByDivision } from "../src/lib/bank-by-division.ts";

const R = (r) => BigInt(Math.round(r * 100));
const bank = { kind: "ACCOUNT", accountCode: "1010" };
const dims = { divisionId: 7, branchId: null };
const sums = (d) => ({ dr: d.lines.reduce((t, l) => t + l.debit, 0n), cr: d.lines.reduce((t, l) => t + l.credit, 0n) });
const line = (d, code) => d.lines.filter((l) => l.accountCode === code);

test("the fee percentage: 0 to 100, two decimals at most", () => {
  assert.equal(parsePercent("1"), 100);
  assert.equal(parsePercent("1.5"), 150);
  assert.equal(parsePercent(" 2.25 % "), 225);
  assert.equal(parsePercent("0"), 0);
  assert.equal(parsePercent("100"), 10000);
  for (const bad of ["", "-1", "100.01", "1.234", "abc", "1,5"]) assert.equal(parsePercent(bad), null, bad);
});

test("the fee is the chit value times the percentage, to the paisa", () => {
  assert.equal(feeFor(R(500000), 100), R(5000));
  assert.equal(feeFor(R(500000), 150), R(7500));
  assert.equal(feeFor(R(500000), 0), 0n);
  assert.equal(feeFor(R(333.33), 1), 3n, "0.01% of 333.33 = 3.3333 paise, rounds to 3");
});

test("the split: fee to us, the rest held for the chit holder; a fee above the leftover is refused", () => {
  assert.deepEqual(holderSplit(R(100000), R(5000)), { fee: R(5000), holder: R(95000) });
  assert.deepEqual(holderSplit(R(100000), R(100000)), { fee: R(100000), holder: 0n });
  assert.match(holderSplit(R(100000), R(100000.01)), /more than this month's leftover/);
  assert.deepEqual(holderSplit(-R(2000), 0n), { fee: 0n, holder: -R(2000) }, "a loss is the holder's");
  assert.match(holderSplit(-R(2000), R(1)), /more than/);
  assert.match(holderSplit(R(10), -1n), /below zero/);
});

test("held, transferred, still to transfer: cancelled ones never count; never more than held", () => {
  const b = holderBalance([{ holder: R(95000), status: "RECORDED" }, { holder: R(70000), status: "CANCELLED" }, { holder: null, status: "RECORDED" }],
    [{ amount: R(40000), status: "RECORDED" }, { amount: R(99999), status: "CANCELLED" }]);
  assert.deepEqual(b, { held: R(95000), charged: 0n, transferred: R(40000), left: R(55000) });
  assert.equal(holderTransferProblem(R(55000), b.left), null);
  assert.match(holderTransferProblem(R(55000.01), b.left), /more than is held/);
  assert.match(holderTransferProblem(null, b.left), /Type the amount/);
  assert.match(holderTransferProblem(R(1), 0n), /Nothing is held/);
});

test("a lift run for the chit holder: only the fee is income; the rest is a liability; balanced", () => {
  const d = chitLiftEntry({ id: 1, liftNo: "CHIT-001-M01", groupName: "G", memberName: "M", date: "2026-12-10", payout: "500000.00", setOff: "50000.00", dues: "600000.00", dims, settlement: bank, holderFee: "5000.00" });
  assert.deepEqual(sums(d).dr, sums(d).cr);
  assert.equal(line(d, "4410")[0].credit, R(5000));
  assert.equal(line(d, "2150")[0].credit, R(95000));
  assert.equal(line(d, "4400").length, 0, "no foreman income");
  // A month with a loss: the holder bears it (a debit), no fee.
  const loss = chitLiftEntry({ id: 2, liftNo: "X", groupName: "G", memberName: "M", date: "2026-12-10", payout: "500000.00", setOff: "40000.00", dues: "498000.00", dims, settlement: bank, holderFee: "0.00" });
  assert.deepEqual(sums(loss).dr, sums(loss).cr);
  assert.equal(line(loss, "2150")[0].debit, R(2000));
  assert.equal(line(loss, "4410").length, 0);
});

test("our own division's ticket: paid in and received inside the books, in that division; no bank line", () => {
  const r = chitReceiptEntry({ id: 3, receiptNo: "CHR-0001", groupName: "G", memberName: "Textiles", monthNo: 1, date: "2026-12-05", amount: "50000.00", dims, settlement: null, ownDivisionId: 9 });
  assert.deepEqual(sums(r).dr, sums(r).cr);
  assert.deepEqual(line(r, "1145").map((l) => [l.debit, l.divisionId]), [[R(50000), 9]]);
  assert.equal(line(r, "1010").length, 0);
  assert.equal(line(r, "1140")[0].divisionId, 7, "the dues stay in the chit division");
  const l = chitLiftEntry({ id: 4, liftNo: "Y", groupName: "G", memberName: "Textiles", date: "2026-12-10", payout: "500000.00", setOff: "47500.00", dues: "572500.00", dims, settlement: null, ownDivisionId: 9 });
  assert.deepEqual(sums(l).dr, sums(l).cr);
  assert.deepEqual(line(l, "1145").map((x) => [x.credit, x.divisionId]), [[R(452500), 9]]);
  assert.equal(line(l, "1010").length, 0);
  assert.throws(() => chitReceiptEntry({ id: 5, receiptNo: "Z", groupName: "G", memberName: "M", monthNo: 1, date: "2026-12-05", amount: "1.00", dims, settlement: null }), /bank or cash only/);
});

test("a transfer to the chit holder: the liability down, the bank down", () => {
  const d = chitHolderPaymentEntry({ id: 6, paymentNo: "CHH-0001", groupName: "G", date: "2026-12-12", amount: "40000.00", dims, settlement: bank });
  assert.equal(line(d, "2150")[0].debit, R(40000));
  assert.equal(line(d, "1010")[0].credit, R(40000));
  assert.throws(() => chitHolderPaymentEntry({ id: 7, paymentNo: "X", groupName: "G", date: "2026-12-12", amount: "1.00", dims, settlement: { kind: "OWNER" } }), /bank or cash only/);
});

test("each bank account by division: the parts add up to the balance; no division is shown, never dropped", () => {
  const names = new Map([[1, "Abhiram Textiles"], [2, "Abhiram Chits"]]);
  const out = splitByDivision([
    { accountId: 10, accountName: "Canara …7882", divisionId: 1, debit: R(300000), credit: R(50000) },
    { accountId: 10, accountName: "Canara …7882", divisionId: 2, debit: R(50000), credit: R(450000) },
    { accountId: 10, accountName: "Canara …7882", divisionId: null, debit: R(1000), credit: 0n },
    { accountId: 10, accountName: "Canara …7882", divisionId: 3, debit: R(5), credit: R(5) },
    { accountId: 11, accountName: "Cash: Shop", divisionId: 1, debit: R(2000), credit: 0n },
  ], names);
  assert.equal(out.length, 2);
  const canara = out.find((a) => a.accountId === 10);
  assert.deepEqual(canara.parts.map((p) => [p.name, p.held]), [["Abhiram Chits", -R(400000)], ["Abhiram Textiles", R(250000)], ["No division", R(1000)]]);
  assert.equal(canara.total, -R(149000));
  assert.deepEqual(splitByDivision([], names), []);
});

// 2 Jan 2027 (owner 19:33 "all the expenses from chit holder").
import { expenseEntry } from "../src/lib/ledger/posting-rules.ts";
test("a chit holder's expense: off what is still to transfer, booked to 2150, never a set-up cost", () => {
  const b = holderBalance([{ holder: R(95000), status: "RECORDED" }], [{ amount: R(40000), status: "RECORDED" }],
    [{ amount: R(700), status: "CONFIRMED" }, { amount: R(300), status: "CANCELLED" }, { amount: R(50), status: "PENDING_APPROVAL" }]);
  assert.deepEqual(b, { held: R(95000), charged: R(700), transferred: R(40000), left: R(54300) });
  assert.equal(holderBalance([], [], [{ amount: R(500), status: "CONFIRMED" }]).left, -R(500), "an expense before any lift: the holder owes it");
  const e = expenseEntry({ id: 1, expenseNo: "EXP-1", date: "2026-12-20", category: "TRANSPORT", description: "x", amount: "700.00", dims: { divisionId: 7, branchId: null }, chargedToChitHolder: true });
  assert.deepEqual(e.lines.filter((l) => l.debit > 0n).map((l) => [l.accountCode, l.debit]), [["2150", R(700)]]);
  assert.throws(() => expenseEntry({ id: 2, expenseNo: "EXP-2", date: "2026-12-20", category: "TRANSPORT", description: "x", amount: "1.00", dims: { divisionId: 7, branchId: null }, chargedToChitHolder: true, isSetupCost: true }), /set-up cost/);
});
