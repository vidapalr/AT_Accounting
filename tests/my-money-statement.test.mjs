// Author: Ravi Shanker Vidapalapati
// Created (2 Jan 2027, owner 2 Jan 14:29): My money's one statement of every account and the spending analysis.
import test from "node:test";
import assert from "node:assert/strict";
import { byKind, byMonth, combinedStatement } from "../src/lib/my-money-statement.ts";

const R = (r) => BigInt(Math.round(r * 100));
// Statement lines newest first, each with the running balance, as loadPersonalMoney gives them.
const lines = (opening, list) => {
  let bal = opening;
  return list.map((l) => { bal += l.amount; return { ...l, balance: bal }; }).reverse();
};
const accounts = [{ id: 1, name: "HDFC", openingBalance: R(10000) }, { id: 2, name: "ICICI card", openingBalance: 0n }];
const entries = [
  { id: 1, date: "2026-12-20", kind: "EXPENSE", amount: R(500), interest: 0n, category: "Groceries" },
  { id: 2, date: "2027-01-03", kind: "INCOME", amount: R(50000), interest: 0n, category: "Salary from business" },
  { id: 3, date: "2027-01-05", kind: "EXPENSE", amount: R(2000), interest: 0n, category: "Fuel and transport" },
  { id: 4, date: "2027-01-06", kind: "EXPENSE", amount: R(1200), interest: 0n, category: "Groceries" },
  { id: 5, date: "2027-01-10", kind: "TRANSFER", amount: R(1200), interest: 0n, category: null },
  { id: 6, date: "2027-01-12", kind: "LOAN_PAID", amount: R(17663), interest: R(9000), category: null },
  { id: 7, date: "2027-01-15", kind: "EXPENSE", amount: R(300), interest: 0n, category: null },
];
const statements = new Map([
  [1, lines(R(10000), [
    { date: "2026-12-20", label: "Groceries", amount: -R(500), entryId: 1, fromBusiness: false },
    { date: "2027-01-03", label: "Salary", amount: R(50000), entryId: 2, fromBusiness: false },
    { date: "2027-01-05", label: "Fuel", amount: -R(2000), entryId: 3, fromBusiness: false },
    { date: "2027-01-10", label: "Card bill", amount: -R(1200), entryId: 5, fromBusiness: false },
    { date: "2027-01-12", label: "EMI", amount: -R(17663), entryId: 6, fromBusiness: false },
    { date: "2027-01-14", label: "Put into the business", amount: -R(5000), entryId: null, fromBusiness: true },
  ])],
  [2, lines(0n, [
    { date: "2027-01-06", label: "Groceries", amount: -R(1200), entryId: 4, fromBusiness: false },
    { date: "2027-01-10", label: "Card bill", amount: R(1200), entryId: 5, fromBusiness: false },
    { date: "2027-01-15", label: "Other", amount: -R(300), entryId: 7, fromBusiness: false },
  ])],
]);

test("one statement: every account between the dates; start + in - out = end; kinds", () => {
  const st = combinedStatement(accounts, statements, entries, "2027-01-01", "2027-01-31");
  assert.equal(st.start, R(9500), "HDFC 9,500 on 31 Dec, the card nothing");
  assert.equal(st.end, R(9500 + 50000 - 2000 - 1200 - 17663 - 5000) + (-R(1200) + R(1200) - R(300)));
  assert.equal(st.gap, 0n);
  assert.equal(st.lines.length, 8);
  assert.deepEqual(st.lines.map((l) => l.date), [...st.lines.map((l) => l.date)].sort(), "oldest first");
  const k = Object.fromEntries(st.byKind.map((x) => [x.kind, [x.moneyIn, x.moneyOut]]));
  assert.deepEqual(k.BETWEEN_MINE, [R(1200), R(1200)], "a card bill shows on both sides");
  assert.deepEqual(k.BUSINESS, [0n, R(5000)]);
  assert.deepEqual(k.LOAN, [0n, R(17663)]);
  assert.deepEqual(k.SPENT, [0n, R(3500)]);
  assert.deepEqual(k.INCOME, [R(50000), 0n]);
  // An empty period keeps the balances and lists nothing.
  const none = combinedStatement(accounts, statements, entries, "2026-11-01", "2026-11-30");
  assert.deepEqual([none.start, none.end, none.lines.length, none.gap], [R(10000), R(10000), 0, 0n]);
});

test("spending analysis: by kind (EMI interest is Loan interest; card bills and transfers are not spending), by month", () => {
  const k = byKind(entries, "2027-01-01", "2027-01-31");
  assert.deepEqual(k.spent.map((x) => [x.label, x.amount]), [["Loan interest", R(9000)], ["Fuel and transport", R(2000)], ["Groceries", R(1200)], ["Other", R(300)]]);
  assert.equal(k.spentTotal, R(12500));
  assert.deepEqual(k.income.map((x) => [x.label, x.amount]), [["Salary from business", R(50000)]]);
  const months = byMonth(entries, "2027-01", 3);
  assert.deepEqual(months.map((m) => [m.month, m.spent, m.income]), [["2026-11", 0n, 0n], ["2026-12", R(500), 0n], ["2027-01", R(12500), R(50000)]]);
  assert.deepEqual(byKind([], "2027-01-01", "2027-01-31"), { spent: [], income: [], spentTotal: 0n, incomeTotal: 0n });
});
