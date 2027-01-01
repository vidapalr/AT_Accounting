// Author: Ravi Shanker Vidapalapati
// Created (1 Jan 2027, owner 1 Jan 18:59 and 19:06 "Abhiram Chits"): the chit rules on the owner's own sheet
// (₹5,00,000, 12 members, 12 months), and the two posting rules.
import test from "node:test";
import assert from "node:assert/strict";
import { groupProblem, liftMoney, monthDues, monthOf, monthSheet, monthStart, nextLiftMonth, receiptProblem, scheduleProblem, ticketDue, ticketTotal } from "../src/lib/chit.ts";
import { chitLiftEntry, chitReceiptEntry } from "../src/lib/ledger/posting-rules.ts";

const R = (r) => BigInt(Math.round(r * 100));
const NL = [50000, 47500, 46000, 44000, 42000, 40000, 37000, 32500, 27500, 22500, 20000, 17500];
const SHEET = NL.map((n, i) => ({ month: i + 1, notLifted: R(n), lifted: R(50000), payout: R(500000) }));
const tickets = (liftedBy) => Array.from({ length: 12 }, (_, i) => ({ id: i + 1, ticketNo: i + 1, name: `M${i + 1}`, liftedMonth: liftedBy[i + 1] ?? null }));

test("the owner's sheet: each month the not-lifted pay Non Lift (the lifter too), the lifted pay 50,000", () => {
  assert.equal(ticketDue(SHEET[1], null), R(47500));
  assert.equal(ticketDue(SHEET[1], 2), R(47500), "the month's lifter pays Non Lift (by set-off)");
  assert.equal(ticketDue(SHEET[1], 1), R(50000), "lifted in month 1: Lift from month 2");
  // Month 2: ticket 1 lifted in month 1.
  assert.equal(monthDues(SHEET[1], tickets({ 1: 1 })), R(50000 + 11 * 47500));
  const m2 = liftMoney(SHEET[1], tickets({ 1: 1 }));
  assert.deepEqual(m2, { payout: R(500000), setOff: R(47500), paid: R(452500), dues: R(572500), income: R(72500) }, "the lifter takes home 4,52,500");
  // The whole chit, one lift a month in ticket order.
  let lifted = {}, income = 0n, paidOut = 0n;
  for (const m of SHEET) {
    const x = liftMoney(m, tickets(lifted));
    income += x.income; paidOut += x.paid;
    lifted = { ...lifted, [m.month]: m.month };
  }
  assert.equal(income, R(514000), "the foreman keeps 5,14,000 over the year");
  assert.equal(paidOut, R(12 * 500000 - 426500), "paid out: 12 chit values less each lifter's own Non Lift");
  assert.equal(liftMoney(SHEET[11], tickets(Object.fromEntries(Array.from({ length: 11 }, (_, i) => [i + 1, i + 1])))).income, R(67500));
});

test("each ticket gets 5,00,000 and pays by its lift month", () => {
  assert.deepEqual(ticketTotal(SHEET, 1), { pays: R(600000), gets: R(500000) }, "lifting first pays 50,000 every month");
  assert.deepEqual(ticketTotal(SHEET, 12), { pays: R(426500), gets: R(500000) }, "lifting last pays every Non Lift (4,26,500)");
  assert.equal(ticketTotal(SHEET, 2).pays, R(50000 + 47500 + 10 * 50000));
});

test("months lift in order; month dates; a month's sheet shows paid, set-off and balance", () => {
  assert.equal(nextLiftMonth([], 12), 1);
  assert.equal(nextLiftMonth([1, 2], 12), 3);
  assert.equal(nextLiftMonth([1, 3], 12), 2, "a cancelled month comes first");
  assert.equal(nextLiftMonth(Array.from({ length: 12 }, (_, i) => i + 1), 12), null);
  assert.equal(monthStart("2027-01-01", 12), "2027-12-01");
  assert.equal(monthStart("2026-11-01", 3), "2027-01-01", "across the year end");
  assert.equal(monthOf("2026-11-01", "2027-01-15"), 3);
  assert.equal(monthOf("2026-11-01", "2026-10-31"), 0);
  const t = tickets({ 1: 1, 2: 2 });
  const sheet = monthSheet(SHEET[1], t, new Map([[1, R(50000)], [3, R(20000)]]), 2);
  const row = (id) => sheet.rows.find((r) => r.ticket.id === id);
  assert.equal(row(1).balance, 0n, "lifted earlier, paid 50,000");
  assert.equal(row(2).setOff, R(47500));
  assert.equal(row(2).balance, 0n, "the lifter's month is paid by the set-off");
  assert.equal(row(3).balance, R(27500), "part paid");
  assert.equal(sheet.dues, R(572500));
  assert.equal(sheet.balance, R(572500 - 50000 - 20000 - 47500));
});

test("checks: group basics, schedule, and no overpaying a month", () => {
  const g = { name: "Abhiram 5L", value: R(500000), members: 12, months: 12, startMonth: "2027-01-01", dueDay: 10 };
  assert.equal(groupProblem(g), null);
  assert.match(groupProblem({ ...g, months: 10 }), /same number/);
  assert.match(groupProblem({ ...g, value: null }), /chit value/);
  assert.match(groupProblem({ ...g, startMonth: "2027-01-05" }), /first month/);
  assert.match(groupProblem({ ...g, dueDay: 31 }), /1 to 28/);
  assert.equal(scheduleProblem(SHEET, 12), null);
  assert.match(scheduleProblem(SHEET.slice(0, 11), 12), /all 12/);
  assert.match(scheduleProblem([{ ...SHEET[0], notLifted: R(60000) }, ...SHEET.slice(1)], 12), /more than "Lift"/);
  assert.match(scheduleProblem([{ ...SHEET[0], lifted: null }, ...SHEET.slice(1)], 12), /as numbers/);
  assert.equal(receiptProblem(R(20000), R(47500), 0n), null);
  assert.match(receiptProblem(R(30000), R(47500), R(20000)), /more than still due/);
  assert.match(receiptProblem(R(1), R(47500), R(47500)), /in full/);
  assert.match(receiptProblem(0n, R(47500), 0n), /amount/);
});

test("books: a lift and a receipt balance, and a month's dues clear to zero when all have paid", () => {
  const settlement = { kind: "ACCOUNT", accountCode: "1010" };
  const dims = { divisionId: 7, branchId: null };
  const lift = chitLiftEntry({ id: 1, liftNo: "CHIT-001-M02", groupName: "5L", memberName: "M2", date: "2027-02-10", payout: "500000.00", setOff: "47500.00", dues: "572500.00", dims, settlement });
  const sum = (d, k) => d.lines.reduce((t, l) => t + l[k], 0n);
  assert.equal(sum(lift, "debit"), sum(lift, "credit"));
  assert.deepEqual(lift.lines.map((l) => [l.accountCode, l.debit, l.credit]), [["1140", R(525000), 0n], ["1010", 0n, R(452500)], ["4400", 0n, R(72500)]]);
  const rec = chitReceiptEntry({ id: 9, receiptNo: "CHR-0001", groupName: "5L", memberName: "M3", monthNo: 2, date: "2027-02-05", amount: "47500.00", dims, settlement });
  assert.deepEqual(rec.lines.map((l) => [l.accountCode, l.debit, l.credit]), [["1010", R(47500), 0n], ["1140", 0n, R(47500)]]);
  // 11 other tickets pay (1 at 50,000 and 10 at 47,500): the dues account is back to zero.
  assert.equal(R(525000) - R(50000) - 10n * R(47500), 0n);
  const loss = chitLiftEntry({ id: 2, liftNo: "X", groupName: "5L", memberName: "M", date: "2027-02-10", payout: "500000.00", setOff: "40000.00", dues: "480000.00", dims, settlement });
  assert.deepEqual(loss.lines.find((l) => l.accountCode === "4400"), { ...loss.lines.find((l) => l.accountCode === "4400"), debit: R(20000), credit: 0n }, "a month short of the chit value is a loss");
  assert.throws(() => chitLiftEntry({ id: 3, liftNo: "X", groupName: "5L", memberName: "M", date: "2027-02-10", payout: "1", setOff: "0", dues: "1", dims, settlement: { kind: "OWNER" } }), /business bank or cash/);
});
